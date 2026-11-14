const path = require('path');
const { exec, spawnShell, spawnScript } = require('./platform');

/* Dictation backend bridge. Chromium's webkitSpeechRecognition is dead in
 * Electron (its cloud backend needs Google API keys Electron doesn't ship;
 * every session ends in error:network), so the renderer captures mic audio
 * itself and streams base64 lines of 16 kHz 16-bit mono PCM here. We pipe
 * them into a Whisper (faster-whisper) recognizer — provisioned by
 * scripts/setup-stt.sh into ~/.local/share/swarmeye/stt, inside WSL on
 * Windows — and forward its partial/final text back. Fully offline; audio
 * never leaves the machine. One recognizer process at a time, matching the
 * renderer's one-dictation-app-wide invariant. */

const STT_CMD =
  'S="$HOME/.local/share/swarmeye/stt"; exec "$S/venv/bin/python" "$S/stt-stream.py" "$S/model" 16000';
const STT_CHECK =
  'test -x "$HOME/.local/share/swarmeye/stt/venv/bin/python" && test -f "$HOME/.local/share/swarmeye/stt/model/model.bin"';

/* The other direction: spoken notifications. Piper (provisioned by
 * scripts/setup-tts.sh into ~/.local/share/swarmeye/tts, inside WSL on
 * Windows) reads the line to say on stdin and writes raw 16-bit mono PCM on
 * stdout. It is base64'd here rather than by a `| base64` in the shell: a
 * pipeline makes the shell fork, and then _killTts's signal lands on the
 * shell while piper keeps the 61 MB voice model resident. `exec` — the same
 * reason STT_CMD uses it — makes the spawned process *be* piper, so it can
 * actually be killed. The renderer turns the base64 back into an AudioBuffer,
 * so no audio device is needed on the shell's side of the boundary. */
const TTS_CMD =
  'T="$HOME/.local/share/swarmeye/tts"; exec "$T/venv/bin/piper" --model "$T/voice.onnx"'
  + ' --output-raw 2>/dev/null';
const TTS_CHECK =
  'test -x "$HOME/.local/share/swarmeye/tts/venv/bin/piper" && test -f "$HOME/.local/share/swarmeye/tts/voice.onnx"';
const TTS_RATE = 22050; // every "medium" voice is 22.05 kHz, and the installer pins the voice
const TTS_MAX_CHARS = 300; // an announcement, not an audiobook

/* Backstop for the one-install-at-a-time lock: the setup scripts' own curls
 * carry --max-time, but anything else that wedges (a hung pip, a dead mirror)
 * would otherwise leave both Install buttons dead until the app restarts.
 * Generous — a slow link downloading the 465 MB whisper model is legitimate. */
const INSTALL_TIMEOUT_MS = 30 * 60 * 1000;

class SpeechBridge {
  constructor({ send, debugLog }) {
    this.send = send; // (channel, payload) => void, no-op if window is gone
    this.debugLog = debugLog;
    this.proc = null;
    this.ready = false; // recognizer model loaded
    this.pending = []; // audio lines received before ready
    this.stopRequested = false;
    this.checked = null; // cached install check (promise)
    this.ttsChecked = null;
    this.installing = false;
    this.tts = null; // the synthesizer currently running, if any
  }

  available() {
    if (!this.checked) {
      this.checked = exec(STT_CHECK, 10000).then((out) => out !== null);
    }
    return this.checked;
  }

  ttsAvailable() {
    if (!this.ttsChecked) {
      this.ttsChecked = exec(TTS_CHECK, 10000).then((out) => out !== null);
    }
    return this.ttsChecked;
  }

  /* Runs setup-stt.sh from the ⌨ Options panel, streaming its output back so a
   * multi-minute model download isn't a frozen button. Same script the
   * `npm run setup:stt` path uses, so both routes behave identically —
   * including the prereq checks, which have to live in the script rather than
   * here (on Windows this process is on the wrong side of the WSL boundary
   * to see whether python3 exists). */
  _scriptPath(name) {
    // asar can't be executed from, and electron-builder unpacks scripts/ next
    // to it — see asarUnpack in package.json
    return path.join(__dirname, '..', 'scripts', name).replace('app.asar', 'app.asar.unpacked');
  }

  install() { return this._runSetup('setup-stt.sh', 'speech:install-progress', 'checked'); }

  installTts() { return this._runSetup('setup-tts.sh', 'tts:install-progress', 'ttsChecked'); }

  // one install at a time, whichever engine: both are long downloads, and the
  // Options panel only shows one running log box anyway
  _runSetup(script, channel, cacheKey) {
    if (this.installing) return Promise.resolve({ ok: false, reason: 'busy' });
    this.installing = true;
    return new Promise((resolve) => {
      // Windows-only: a script path that can't be expressed as a WSL path.
      // Clear the flag before bailing or the Install button stays dead until
      // the app restarts.
      const proc = spawnScript(this._scriptPath(script));
      if (!proc) {
        this.installing = false;
        return resolve({ ok: false, reason: 'path' });
      }
      let watchdog = null;
      const done = (res) => {
        if (!this.installing) return;
        this.installing = false;
        clearTimeout(watchdog);
        // a fresh install must be visible without an app restart, and a failed
        // one must not leave a cached false behind
        this[cacheKey] = res.ok ? Promise.resolve(true) : null;
        resolve(res);
      };
      watchdog = setTimeout(() => {
        this.send(channel, { line: 'setup is not making progress — giving up' });
        try { proc.kill(); } catch { /* already gone */ }
        done({ ok: false, reason: 'timeout' });
      }, INSTALL_TIMEOUT_MS);
      // stderr carries the prereq "fix:" lines — the most useful output there
      // is — so both streams go to the same log
      for (const stream of [proc.stdout, proc.stderr]) {
        let buf = '';
        stream.on('data', (d) => {
          buf += d.toString();
          let nl;
          while ((nl = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, nl);
            buf = buf.slice(nl + 1);
            this.send(channel, { line });
          }
        });
      }
      proc.on('error', (err) => {
        this.debugLog('[speech] install spawn error: ' + err.message);
        this.send(channel, { line: 'could not run the setup script: ' + err.message });
        done({ ok: false, reason: 'spawn' });
      });
      proc.on('close', (code) => done(code === 0 ? { ok: true } : { ok: false, reason: 'failed', code }));
    });
  }

  // id: opaque renderer-chosen session tag, echoed in every event so a late
  // event from a superseded recognizer can't be mistaken for the current one
  async start(id) {
    if (!(await this.available())) return { ok: false, reason: 'not-installed' };
    this._kill(); // a stale recognizer must not answer for the new session
    this.ready = false;
    this.pending = [];
    this.stopRequested = false;

    const sid = id;
    const proc = spawnShell(STT_CMD);
    this.proc = proc;
    // a recognizer dying mid-stream turns the next stdin write into an EPIPE
    // 'error' event, which unhandled is an uncaught exception; the close
    // handler below already reports the crash itself
    proc.stdin.on('error', () => {});

    let buf = '';
    proc.stdout.on('data', (d) => {
      if (this.proc !== proc) return;
      buf += d.toString();
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg.ready) {
          this.ready = true;
          for (const b64 of this.pending) proc.stdin.write(b64 + '\n');
          this.pending = [];
          if (this.stopRequested) proc.stdin.end();
        } else if (msg.text) {
          this.send('speech:result', { id: sid, text: msg.text, isFinal: true });
        } else if (msg.partial) {
          this.send('speech:result', { id: sid, text: msg.partial, isFinal: false });
        }
      }
    });
    // drain stderr so a chatty backend can never fill the pipe and stall
    proc.stderr.on('data', (d) => this.debugLog('[speech] ' + d));
    proc.on('error', (err) => {
      if (this.proc !== proc) return;
      this.debugLog('[speech] spawn error: ' + err.message);
      this.proc = null;
      this.send('speech:error', { id: sid, code: 'backend' });
      this.send('speech:end', { id: sid });
    });
    proc.on('close', (code) => {
      if (this.proc !== proc) return;
      this.proc = null;
      // non-zero exit without a stop is a backend crash, not a finished phrase
      if (code !== 0 && !this.stopRequested) this.send('speech:error', { id: sid, code: 'backend' });
      this.send('speech:end', { id: sid });
    });
    return { ok: true };
  }

  feed(b64) {
    if (!this.proc || typeof b64 !== 'string') return;
    if (!this.ready) { this.pending.push(b64); return; }
    this.proc.stdin.write(b64 + '\n');
  }

  // graceful stop: EOF makes the recognizer flush the final phrase, then exit
  stop() {
    if (!this.proc || this.stopRequested) return;
    this.stopRequested = true;
    if (this.ready) this.proc.stdin.end();
  }

  /* Say one line. The text comes from the renderer, so it is squeezed to a
   * single control-character-free line here as well — it is written to the
   * synthesizer's stdin, never onto a command line, but the length cap and the
   * newline strip are what keep one announcement one announcement. */
  async speak(text) {
    const line = String(text || '').replace(/\p{C}/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, TTS_MAX_CHARS);
    if (!line) return { ok: false, reason: 'empty' };
    if (!(await this.ttsAvailable())) return { ok: false, reason: 'not-installed' };
    // The renderer queues announcements and asks for one line at a time, so
    // this normally has nothing to kill. It is the backstop for the case that
    // outlives that queue — a renderer reload mid-synthesis — where the
    // orphaned synthesizer would otherwise keep the 61 MB voice model resident.
    this._killTts();
    return new Promise((resolve) => {
      const proc = spawnShell(TTS_CMD);
      this.tts = proc;
      proc.stdin.on('error', () => {}); // same EPIPE guard as the recognizer above
      const out = []; // raw PCM chunks — must stay Buffers, not strings
      proc.stdout.on('data', (d) => { out.push(d); });
      proc.stderr.on('data', (d) => this.debugLog('[tts] ' + d));
      proc.on('error', (err) => {
        if (this.tts !== proc) return;
        this.tts = null;
        this.debugLog('[tts] spawn error: ' + err.message);
        resolve({ ok: false, reason: 'spawn' });
      });
      proc.on('close', () => {
        if (this.tts !== proc) return resolve({ ok: false, reason: 'superseded' });
        this.tts = null;
        const pcm = Buffer.concat(out);
        resolve(pcm.length ? { ok: true, pcm: pcm.toString('base64'), rate: TTS_RATE } : { ok: false, reason: 'no-audio' });
      });
      proc.stdin.end(line + '\n');
    });
  }

  _killTts() {
    const proc = this.tts;
    if (!proc) return;
    this.tts = null;
    try { proc.kill(); } catch { /* already gone */ }
  }

  _kill() {
    const proc = this.proc;
    if (!proc) return;
    this.proc = null; // detach first so its close handler stays silent
    try { proc.kill(); } catch { /* already gone */ }
  }
}

module.exports = { SpeechBridge };

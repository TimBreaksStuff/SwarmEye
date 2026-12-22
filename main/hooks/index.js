const { app } = require('electron');
const fs = require('fs');
const path = require('path');
const { HOOK_EVENTS, settingsMethods } = require('./settings');
const { usageMethods } = require('./usage');
const { toolTarget, toolFailed } = require('./transcript');

/* Precise agent state via Claude Code hooks instead of output-timing guesses.
 * Every spawned claude gets `--settings <hook-settings.json>` whose hooks
 * pipe their stdin JSON into <userData>/hook-state/$SWARMEYE_SESSION.json (an
 * id plus that launch's token — see TOKEN_BYTES in settings.js), which
 * the main process watches. On Windows that dir lives on the Windows side
 * and is reachable from WSL as /mnt/..., so fs.watch still works natively. Last event wins: UserPromptSubmit / PreToolUse =
 * working, Notification = waiting on the user, Stop = turn finished.
 *
 * The model in use is NOT part of the common hook payload (verified against
 * a real session — SessionStart's schema has a `model` field but it comes
 * through empty in practice). The reliable source is each session's own
 * transcript JSONL, whose assistant entries carry `message.model` — every
 * hook event already includes `transcript_path`, so on every Stop (turn
 * boundary) we read that file and pull the latest one.
 *
 * Those same entries carry `message.usage`, which is where the pane's cost
 * and context panel comes from: tokens, the cache read/write split, and the
 * size of the prompt the newest turn actually sent (= the live context). The
 * read is incremental — only the bytes appended since the previous turn — so
 * the per-turn cost of all of this is one small read. */

class HookMonitor {
  constructor({ onEvent, debugLog }) {
    this.onEvent = onEvent;
    this.debugLog = debugLog;
    this.stateDir = path.join(app.getPath('userData'), 'hook-state');
    this.settingsFile = path.join(app.getPath('userData'), 'hook-settings.json');
    this.usageFile = path.join(app.getPath('userData'), 'usage.json');
    this.tokensFile = path.join(app.getPath('userData'), 'hook-tokens.json');
    this.seen = new Map(); // filename -> mtimeMs already processed
    this.tokens = new Map(); // sessionId -> the token its launch was given (see claudeCmd)
    this.models = new Map(); // sessionId -> last known model id (from the transcript)
    this.usage = new Map(); // sessionId -> accumulated transcript usage (see usageState)
    this.settleTimers = new Map(); // sessionId -> its pending summary re-reads (see settleSummary)
    this.watcher = null;
    this.sweepTimer = null;
    this.persistTimer = null; // coalesces the usage writes (see persistUsage)
  }

  init() {
    try {
      fs.mkdirSync(this.stateDir, { recursive: true });
      // stale state from the previous run must not replay as fresh events
      for (const f of fs.readdirSync(this.stateDir)) {
        try { fs.unlinkSync(path.join(this.stateDir, f)); } catch { /* ignore */ }
      }
      const command =
        'cat > "$SWARMEYE_STATE_DIR/$SWARMEYE_SESSION.json.tmp" && ' +
        'mv -f "$SWARMEYE_STATE_DIR/$SWARMEYE_SESSION.json.tmp" "$SWARMEYE_STATE_DIR/$SWARMEYE_SESSION.json"';
      const hooks = {};
      for (const ev of HOOK_EVENTS) hooks[ev] = [{ hooks: [{ type: 'command', command }] }];
      this.hookSpec = hooks; // a scoped agent's own settings file carries these too
      fs.writeFileSync(this.settingsFile, JSON.stringify({ hooks }, null, 2), 'utf8');
      this.sweepScopedSettings();
      this.restoreTokens();
      this.restoreUsage();
    } catch (err) {
      this.debugLog('[hooks] init FAILED — falling back to heuristics: ' + err.message);
      return;
    }

    // fs.watch for instant reaction, plus a slow sweep in case events get lost
    try {
      this.watcher = fs.watch(this.stateDir, (_type, filename) => this.sweep(filename));
      // an EventEmitter 'error' with no listener is thrown, and this one would
      // land outside the try above (it is emitted later, not at setup) and take
      // the whole main process down — the sweep below carries on regardless
      this.watcher.on('error', () => { /* sweep alone still works */ });
    } catch { /* sweep alone still works */ }
    this.sweepTimer = setInterval(() => this.sweep(), 3000);
    this.debugLog('[hooks] watching ' + this.stateDir);
  }

  /* Just the file fs.watch named, or the whole directory when it named none.
   * A busy swarm fires the watcher several times a second, and re-statting
   * every agent's state file for one file's worth of news is O(agents) per
   * event — the `.tmp` half of each atomic write included, which then matches
   * nothing. The 3s timer passes no name and still does the full pass, so an
   * event that arrived unnamed or not at all is late rather than lost. */
  sweep(only) {
    let files;
    if (only) files = [only];
    else {
      // gone (cleaned temp dir, manual delete): recreate it, or every running
      // agent's hook writes keep failing for the rest of the session
      try { files = fs.readdirSync(this.stateDir); } catch {
        try { fs.mkdirSync(this.stateDir, { recursive: true }); } catch { /* ignore */ }
        return;
      }
    }
    for (const f of files) {
      if (!f.endsWith('.json')) continue; // skip .tmp mid-write files
      // before the file is even statted: an unowned name is another agent's
      // forgery (or a leftover), and it costs nothing to say so early
      const sessionId = this.ownerOf(f);
      if (!sessionId) continue;
      const full = path.join(this.stateDir, f);
      let st;
      try { st = fs.statSync(full); } catch { continue; }
      // mtimeMs alone is too coarse on some filesystems (e.g. WSL's 9p mount
      // for /mnt/c) — two writes landing in the same tick would otherwise
      // look identical and the second event gets dropped forever. Size is a
      // cheap second signal that catches most of those same-tick cases.
      const stamp = st.mtimeMs + ':' + st.size;
      if (this.seen.get(f) === stamp) continue;
      let payload;
      // only mark the stamp as seen once the file actually parsed — a read
      // that races the hook's write would otherwise drop that event forever
      // instead of retrying on the next sweep
      try { payload = JSON.parse(fs.readFileSync(full, 'utf8')); } catch { continue; }
      this.seen.set(f, stamp);
      const event = payload.hook_event_name;
      if (!HOOK_EVENTS.includes(event)) continue;
      // the one field in the payload this process acts on rather than merely
      // displays: checked once here, so every consumer below is covered by
      // that single call. A path that doesn't clear it is never opened — and
      // the event carrying it is dropped rather than half-handled.
      const tpath = payload.transcript_path ? this.safeTranscript(sessionId, payload.transcript_path) : null;
      if (payload.transcript_path && !tpath) continue;
      // /clear rotates the agent onto a fresh transcript file, and that is the
      // one thing that ends a session's tally: the totals belong to the
      // conversation, not to the pane. A restart or resume reports the same
      // path and keeps counting.
      if (event === 'SessionStart' && tpath) {
        const prev = this.usage.get(sessionId);
        if (prev && prev.path !== tpath) {
          this.usage.delete(sessionId);
          this.persistUsage();
          this.onEvent(sessionId, { event: 'UsageUpdate', tool: null, message: null, model: null, usage: null });
        }
      }
      if (event === 'Stop' && tpath) {
        this.usageState(sessionId, tpath).turns++;
        this.refreshFromTranscript(sessionId, tpath);
        this.settleSummary(sessionId, tpath);
      }
      const isTool = event === 'PreToolUse' || event === 'PostToolUse';
      this.onEvent(sessionId, {
        event,
        tool: typeof payload.tool_name === 'string' ? payload.tool_name.slice(0, 40) : null,
        message: typeof payload.message === 'string' ? payload.message.slice(0, 200) : null,
        model: this.models.get(sessionId) || null,
        // what the call is on, and — once it has finished — whether it worked
        target: isTool ? toolTarget(payload) : null,
        failed: event === 'PostToolUse' ? toolFailed(payload) : false,
      });
    }
  }

  /* A killed/exited session must not leave a state file behind. */
  cleanup(sessionId) {
    // before the name check below: those fire on a timer of their own and
    // would otherwise re-read a dead session's transcript seconds from now
    const timers = this.settleTimers.get(sessionId);
    if (timers) {
      for (const t of timers) clearTimeout(t);
      this.settleTimers.delete(sessionId);
    }
    if (!/^[A-Za-z0-9_]+$/.test(sessionId)) return;
    const token = this.tokens.get(sessionId);
    this.tokens.delete(sessionId);
    this.persistTokens();
    this.models.delete(sessionId);
    this.usage.delete(sessionId);
    this.persistUsage();
    if (!token) return;
    const file = `${sessionId}-${token}.json`;
    this.seen.delete(file);
    try { fs.unlinkSync(path.join(this.stateDir, file)); } catch { /* ignore */ }
  }

  stop() {
    if (this.watcher) { try { this.watcher.close(); } catch { /* ignore */ } }
    clearInterval(this.sweepTimer);
    if (this.persistTimer) this.flushUsage(); // the last turns must not be lost on quit
  }
}

/* The launch side (settings.js) and the usage accounting (usage.js) live in
 * files of their own; both are methods of this class. */
Object.assign(HookMonitor.prototype, settingsMethods, usageMethods);

module.exports = { HookMonitor };

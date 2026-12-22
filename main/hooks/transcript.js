/* Pure readers over what an agent reported: a hook payload's tool target and
 * failure, and a transcript's bytes, closing text, speed and context fields.
 * No state — the usage accounting and the sweep call these. */

const fs = require('fs');
const { IS_WIN, exec, shQuote } = require('../platform');

/* What a tool call is *about*, for the pane's status line: the path for
 * anything that names one, the command for Bash, the URL for a fetch.
 * Display only. */
const TARGET_FIELDS = ['file_path', 'notebook_path', 'path', 'pattern', 'command', 'url', 'description'];

function toolTarget(payload) {
  const input = payload.tool_input;
  if (!input || typeof input !== 'object') return null;
  for (const field of TARGET_FIELDS) {
    const v = input[field];
    if (typeof v === 'string' && v) return v.slice(0, 200);
  }
  return null;
}

/* Whether a finished call failed. There is no one agreed error field across
 * tools, so this reads the three shapes Claude Code actually emits and treats
 * anything else as a pass — a status that wrongly reads red is worse than
 * one that misses a failure the terminal shows anyway. */
function toolFailed(payload) {
  const res = payload.tool_response;
  if (!res || typeof res !== 'object') return false;
  return res.success === false || res.is_error === true || !!(typeof res.error === 'string' && res.error);
}

/* The newest thing the agent itself said in a slice of transcript. Same rules
 * as the usage read's own scan: assistant entries only, no sub-agent
 * (sidechain) turns, no synthetic local messages. */
function closingText(text) {
  let out = '';
  for (const line of text.split('\n')) {
    if (!line || line.charCodeAt(0) !== 123 /* { */) continue;
    let entry;
    try { entry = JSON.parse(line); } catch { continue; } // a partial first/last line
    const msg = entry && entry.message;
    if (!msg || entry.type !== 'assistant' || entry.isSidechain === true) continue;
    if (msg.model === '<synthetic>' || !Array.isArray(msg.content)) continue;
    const said = msg.content
      .filter((c) => c && c.type === 'text' && typeof c.text === 'string')
      .map((c) => c.text.trim())
      .filter(Boolean)
      .join('\n\n');
    if (said) out = said;
  }
  return out;
}

/* Generation speed for one transcript entry, as the three SwarmEye harnesses
 * record it: `swarmeye_tps` beside the token counts, `swarmeye_tps_wall`
 * saying which of the two measurements it is. A Claude Code agent writes
 * neither and has no reading at all — Anthropic reports no timing.
 *
 * false = the server's own decode rate (llama.cpp's `timings`, which the clean
 * agent reads straight off the stream — prompt processing excluded). true =
 * wall-clock across the whole response, which every other case falls back to
 * (opencode and pi own their HTTP call, so a local server's timings never
 * reach the adapter) and which reads lower for including prompt processing.
 * Null when the entry carries no usable number. */
function swarmeyeTps(u) {
  const tps = Number(u && u.swarmeye_tps);
  return tps > 0 ? { tps, wall: !!u.swarmeye_tps_wall } : null;
}

/* How full the context window is, when the harness measured it itself.
 *
 * The sum below — input + cache read + cache write of the newest main-chain
 * turn — is the live context for a harness whose turn is one model call, which
 * Claude Code's is. Grok's is not: one turn there is several calls and the sum
 * counts each prompt again, so a 31k conversation reads as 200k. Its wrapper
 * writes `swarmeye_context` instead, straight out of what the CLI itself
 * recorded, and that figure wins where it exists. 0 for every other harness. */
function swarmeyeContext(u) {
  const n = Number(u && u.swarmeye_context);
  return n > 0 ? Math.round(n) : 0;
}

/* The transcript bytes appended since `offset`, plus the file's current size.
 *
 * Windows reads it through the shell: the transcript belongs to the copy of
 * Claude Code running inside WSL, so its path is a WSL path that the Windows
 * fs APIs cannot open. Size and payload come back from a single round trip —
 * first line is the size, everything after it is the data.
 *
 * A file that grew by more than `maxBytes` yields only its tail, and says so
 * with `truncated` — the caller's running totals are a lower bound from then
 * on rather than silently wrong. */
function readNew(filePath, offset, maxBytes) {
  if (IS_WIN) {
    const q = shQuote(filePath);
    const cmd = `sz=$(wc -c < ${q} 2>/dev/null || echo 0); echo "$sz"; ` +
      `if [ "$sz" -gt "$((${offset} + ${maxBytes}))" ]; then tail -c ${maxBytes} ${q}; ` +
      `else tail -c "+$((${offset} + 1))" ${q}; fi`;
    return exec(cmd, 30000, { maxBuffer: maxBytes + 1024 * 1024 }).then((out) => {
      if (out == null) return null;
      const nl = out.indexOf('\n');
      if (nl < 0) return null;
      const size = Number(out.slice(0, nl).trim());
      if (!Number.isFinite(size)) return null;
      return { text: out.slice(nl + 1), size, truncated: size > offset + maxBytes };
    });
  }
  return new Promise((resolve) => {
    fs.stat(filePath, (err, stats) => {
      if (err) return resolve(null);
      const size = stats.size;
      const truncated = size > offset + maxBytes;
      const start = truncated ? size - maxBytes : Math.min(offset, size);
      const length = Math.max(0, size - start);
      if (length === 0) return resolve({ text: '', size, truncated: false });
      fs.open(filePath, 'r', (err2, fd) => {
        if (err2) return resolve(null);
        const buf = Buffer.alloc(length);
        fs.read(fd, buf, 0, length, start, (err3) => {
          fs.close(fd, () => {});
          resolve(err3 ? null : { text: buf.toString('utf8'), size, truncated });
        });
      });
    });
  });
}

module.exports = { toolTarget, toolFailed, closingText, swarmeyeTps, swarmeyeContext, readNew };

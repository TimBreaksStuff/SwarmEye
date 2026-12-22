/* Reading one of SwarmEye's own JSON state files (config, side blobs,
 * hook tokens, usage totals, runstate).
 *
 * Two failures that used to look the same, and must not:
 *   - the file is missing: first run, the fallback is the honest answer;
 *   - the file is there and unreadable (a partial write, a disk error, a bad
 *     hand edit): the next save would overwrite it with the fallback and the
 *     data would be gone for good. So it is copied to `<file>.corrupt` and
 *     the log says so before the fallback is handed back. */

const fs = require('fs');
const { appendLog } = require('./log');

function readJsonState(file, fallback) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return fallback;
    appendLog(`[state] cannot read ${file} (${err.code || err.message}) — starting from defaults`);
    return fallback;
  }
  try {
    return JSON.parse(raw);
  } catch (err) {
    let kept = ' — could not keep a copy';
    try { fs.copyFileSync(file, file + '.corrupt'); kept = ' — kept as ' + file + '.corrupt'; } catch { /* reported in the line below */ }
    appendLog(`[state] ${file} is not valid JSON (${err.message})${kept}; starting from defaults`);
    return fallback;
  }
}

module.exports = { readJsonState };

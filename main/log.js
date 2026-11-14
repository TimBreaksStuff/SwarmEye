const fs = require('fs');
const path = require('path');

/* The one place main writes `<userData>/swarmeye.log`. Ungated on purpose —
 * callers are crash/hang handlers and failures worth a trace (rare, and always
 * worth one), or main.js's debugLog, which does the SWARMEYE_DEBUG check
 * itself. Its own module so config.js, lanproxy.js and friends can report a
 * failure without reaching back into main.js. Electron is required lazily:
 * the test runner loads modules that use this without an app. */
function appendLog(line) {
  try {
    const { app } = require('electron');
    fs.appendFileSync(
      path.join(app.getPath('userData'), 'swarmeye.log'),
      new Date().toISOString() + ' ' + line + '\n'
    );
  } catch { /* the log is the last resort — there is nowhere left to report to */ }
}

module.exports = { appendLog };

/* IPC: the Codex CLI harness — whether it is installed, whether a ChatGPT
 * session is signed in, and the model catalog that login can see.
 *
 * There is no credential on this boundary in either direction: `codex login`
 * owns the session and SwarmEye never reads it. The catalog goes out over
 * `config:get` with the other three. */

const { ipcMain } = require('electron');
const codex = require('../codex');

module.exports = function register(deps) {
  ipcMain.handle('codex:status', () => codex.status());

  // "Connect" is only a catalog fetch: the login already exists or it does
  // not, and asking codex for its models is what proves which
  ipcMain.handle('codex:refresh', async () => {
    try {
      await codex.fetchCatalog();
    } catch (err) {
      return { ...(await codex.status()), error: String((err && err.message) || err) };
    }
    return codex.status();
  });

  ipcMain.handle('codex:clear', async () => {
    codex.clearCatalog();
    return codex.status();
  });
};

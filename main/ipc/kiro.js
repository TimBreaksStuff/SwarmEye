/* IPC: the Kiro CLI harness — installed, signed in, and the model catalog
 * that login can see. No credential crosses here: `kiro-cli login` owns it.
 * The catalog goes out over `config:get` with the others. */

const { ipcMain } = require('electron');
const kiro = require('../kiro');

module.exports = function register() {
  ipcMain.handle('kiro:status', () => kiro.status());

  // "Connect" is only a catalog fetch, as for codex
  ipcMain.handle('kiro:refresh', async () => {
    try {
      await kiro.fetchCatalog();
    } catch (err) {
      return { ...(await kiro.status()), error: String((err && err.message) || err) };
    }
    return kiro.status();
  });

  ipcMain.handle('kiro:clear', async () => {
    kiro.clearCatalog();
    return kiro.status();
  });
};

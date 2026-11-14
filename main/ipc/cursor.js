/* IPC: the Cursor CLI harness — installed, signed in, and the model catalog
 * that login can see. No credential crosses here: `cursor-agent login` owns it.
 * The catalog goes out over `config:get` with the others. */

const { ipcMain } = require('electron');
const cursor = require('../cursor');

module.exports = function register() {
  ipcMain.handle('cursor:status', () => cursor.status());

  // "Connect" is only a catalog fetch, as for codex
  ipcMain.handle('cursor:refresh', async () => {
    try {
      await cursor.fetchCatalog();
    } catch (err) {
      return { ...(await cursor.status()), error: String((err && err.message) || err) };
    }
    return cursor.status();
  });

  ipcMain.handle('cursor:clear', async () => {
    cursor.clearCatalog();
    return cursor.status();
  });
};

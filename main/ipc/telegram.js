/* IPC: the Telegram bridge's controls, and the renderer's answer to a /new.
 *
 * The bot token crosses this boundary once, inbound, and never comes back —
 * `telegram:status` reports that one is saved, the bot's @name and which chat
 * has been adopted, never the token itself (main/telegram/telegram.js). */

const { ipcMain } = require('electron');

module.exports = function register(deps) {
  const { telegram } = deps;

  ipcMain.handle('telegram:status', () => telegram.status());

  ipcMain.handle('telegram:set-token', async (e, token) => {
    try {
      return await telegram.setToken(token);
    } catch (err) {
      return { ...telegram.status(), error: String((err && err.message) || err) };
    }
  });

  ipcMain.handle('telegram:set-enabled', (e, on) => telegram.setEnabled(on));

  ipcMain.handle('telegram:clear', () => telegram.clear());

  // what the renderer's launch for a /new came to (features/telegram/remote.js)
  ipcMain.on('telegram:spawned', (e, res) => telegram.onSpawned(res));

  ipcMain.handle('telegram:test', async () => {
    try {
      return await telegram.test();
    } catch (err) {
      return { ...telegram.status(), error: String((err && err.message) || err) };
    }
  });
};

/* IPC: the OpenRouter key, its catalog and its spend.
 *
 * The key itself never crosses this boundary — `openrouter:status` reports
 * counts, and every slug is charset-checked in main/upstreams/openrouter.js because it
 * lands in a single-quoted tmux command. */

const { ipcMain } = require('electron');
const openrouter = require('../upstreams/openrouter');

module.exports = function register(deps) {
  ipcMain.handle('openrouter:status', () => openrouter.status());

  ipcMain.handle('openrouter:set-key', async (e, key) => {
    try {
      openrouter.setKey(String(key || '').trim());
      await openrouter.fetchCatalog();
    } catch (err) {
      return { ...openrouter.status(), error: String((err && err.message) || err) };
    }
    return openrouter.status();
  });

  ipcMain.handle('openrouter:clear-key', () => {
    openrouter.clearKey();
    return openrouter.status();
  });

  ipcMain.handle('openrouter:spend', async () => {
    try {
      return await openrouter.fetchSpend();
    } catch {
      return null; // the chip just stays as it was; the next poll retries
    }
  });

  ipcMain.handle('openrouter:refresh', async () => {
    try {
      await openrouter.fetchCatalog();
    } catch (err) {
      return { ...openrouter.status(), error: String((err && err.message) || err) };
    }
    return openrouter.status();
  });
};

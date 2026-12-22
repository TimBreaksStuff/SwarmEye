/* IPC: the OpenAI API key and its catalog.
 *
 * The key never crosses this boundary — `openai:status` reports whether one
 * is saved and how many models it can see, never its value. The catalog goes
 * out over `config:get` with the other two, and every id is charset-checked
 * in main/upstreams/openai.js because it lands in a single-quoted tmux command. */

const { ipcMain } = require('electron');
const openai = require('../upstreams/openai');

module.exports = function register(deps) {
  ipcMain.handle('openai:status', () => openai.status());

  // saving the key fetches the catalog in the same round trip: a key OpenAI
  // rejects is a mistake the user should see now, not at the first launch
  ipcMain.handle('openai:set-key', async (e, key) => {
    try {
      openai.setKey(key);
      await openai.fetchCatalog();
    } catch (err) {
      return { ...openai.status(), error: String((err && err.message) || err) };
    }
    return openai.status();
  });

  ipcMain.handle('openai:clear-key', () => {
    openai.clearKey();
    return openai.status();
  });

  ipcMain.handle('openai:refresh', async () => {
    try {
      await openai.fetchCatalog();
    } catch (err) {
      return { ...openai.status(), error: String((err && err.message) || err) };
    }
    return openai.status();
  });
};

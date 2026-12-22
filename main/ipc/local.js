/* IPC: the local OpenAI-compatible endpoint and its catalog.
 *
 * The base URL crosses this boundary (Options shows it back); the key does
 * not — `local:status` reports whether one is saved, never its value. Every
 * id is charset-checked in main/upstreams/local.js because it lands in a single-quoted
 * tmux command. */

const { ipcMain } = require('electron');
const local = require('../upstreams/local');

module.exports = function register(deps) {
  ipcMain.handle('local:status', () => local.status());

  // saving the endpoint fetches its catalog in the same round trip: an
  // endpoint whose /models cannot be read is a mistake the user should see
  // now, not at the first launch
  ipcMain.handle('local:set-endpoint', async (e, url, key, ctx) => {
    try {
      local.setEndpoint(url, key, ctx);
      await local.fetchCatalog();
    } catch (err) {
      return { ...local.status(), error: String((err && err.message) || err) };
    }
    return local.status();
  });

  ipcMain.handle('local:clear', () => {
    local.clearEndpoint();
    return local.status();
  });

  ipcMain.handle('local:refresh', async () => {
    try {
      await local.fetchCatalog();
    } catch (err) {
      return { ...local.status(), error: String((err && err.message) || err) };
    }
    return local.status();
  });
};

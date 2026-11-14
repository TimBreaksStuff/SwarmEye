/* IPC: the Grok Build CLI harness — whether it is installed, whether an
 * x.ai subscription session is signed in, and the model catalog that login can
 * see.
 *
 * There is no credential on this boundary in either direction: `grok login`
 * owns the session and SwarmEye never reads it. The catalog goes out over
 * `config:get` with the other four. */

const { ipcMain } = require('electron');
const grok = require('../grok');

module.exports = function register(deps) {
  ipcMain.handle('grok:status', () => grok.status());

  // "Connect" is only a catalog fetch: the login already exists or it does
  // not, and asking grok for its models is what proves which
  ipcMain.handle('grok:refresh', async () => {
    try {
      await grok.fetchCatalog();
    } catch (err) {
      return { ...(await grok.status()), error: String((err && err.message) || err) };
    }
    return grok.status();
  });

  /* The rail's Grok section: the account's usage period as x.ai reports it,
   * plus what this machine's grok sessions spent inside it. No credential
   * crosses here either — see grok.usage(). */
  ipcMain.handle('grok:usage', () => grok.usage());

  ipcMain.handle('grok:clear', async () => {
    grok.clearCatalog();
    return grok.status();
  });
};

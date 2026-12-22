/* IPC: the CLIs that own their own login (main/upstreams/cliharness.js) — whether one is
 * installed, whether it is signed in, and the model catalog that login can
 * see. One set of channels for all of them, keyed by the harness id.
 *
 * No credential crosses here in either direction: `<cli> login` owns the
 * session and SwarmEye never reads it. The catalogs go out over `config:get`
 * with the others. */

const { ipcMain } = require('electron');
const { CLI } = require('../upstreams/harnesses');

// an id the renderer names is looked up, never trusted
const cli = (id) => {
  if (!Object.prototype.hasOwnProperty.call(CLI, id)) throw new Error('no such harness: ' + String(id));
  return CLI[id];
};

module.exports = function register() {
  ipcMain.handle('harness:status', (e, id) => cli(id).status());

  // "Connect" is only a catalog fetch: the login already exists or it does
  // not, and asking the CLI for its models is what proves which
  ipcMain.handle('harness:refresh', async (e, id) => {
    const h = cli(id);
    try {
      await h.fetchCatalog();
    } catch (err) {
      return { ...(await h.status()), error: String((err && err.message) || err) };
    }
    return h.status();
  });

  ipcMain.handle('harness:clear', async (e, id) => {
    const h = cli(id);
    h.clearCatalog();
    return h.status();
  });

  /* The rail's Grok section: the account's usage period as x.ai reports it,
   * plus what this machine's grok sessions spent inside it (grok.usage()). */
  ipcMain.handle('grok:usage', () => CLI.grok.usage());
};

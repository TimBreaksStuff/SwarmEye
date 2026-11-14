/* renderer/features/codex/codex.js — the Codex CLI row in ⌨ Options → Setup.
 *
 * The odd one out among the four provider rows: there is no credential to
 * type. `codex login` puts a ChatGPT session in the CLI's own config, and this
 * row only reports what it finds — is the CLI installed, is a session signed
 * in — and offers **Connect**, which asks Codex for the model catalog that
 * login can see.
 *
 * Self-contained like the three rows above it: it wires its own controls on
 * load and talks only to the window.swarm.codex* IPC wrappers. The models it
 * gets reach every picker through OpenRouterUI.installCodex. */

import { OpenRouterUI } from '../openrouter/openrouter.js';
import { Confirm } from '../../lib/confirm.js';

(() => {
  const $ = (id) => document.getElementById(id);

  function render(st) {
    const s = $('codex-status');
    const err = $('codex-error');
    if (!st) { s.textContent = ''; err.hidden = true; return; }
    // the two ways this row can be unusable are not errors the user made, so
    // they read as instructions rather than as warnings
    const why = !st.installed
      ? 'codex is not installed — `npm i -g @openai/codex`, then restart SwarmEye'
      : !st.loggedIn ? 'not signed in — run `codex login` in a terminal, then Connect'
        : '';
    err.textContent = st.error ? '⚠ ' + st.error : why;
    err.hidden = !(st.error || why);
    err.classList.toggle('opt-note', !st.error);
    s.textContent = st.models ? st.models + ' models' : st.loggedIn ? 'signed in' : '';
    // Connect is offered whenever there is a signed-in CLI and no catalog yet;
    // once there is one it becomes refresh/forget, like the other three rows
    const ready = st.installed && st.loggedIn;
    $('codex-connect').hidden = !ready || st.models > 0;
    $('codex-refresh').hidden = !(ready && st.models > 0);
    $('codex-clear').hidden = !st.models;
    if (!st.error) {
      window.swarm.getConfig().then((cfg) => OpenRouterUI.installCodex(cfg.codexModels || []));
    }
  }

  async function connect() {
    $('codex-status').textContent = 'asking codex…';
    render(await window.swarm.codexRefresh());
  }

  function init() {
    window.swarm.codexStatus().then(render);
    $('codex-connect').addEventListener('click', connect);
    $('codex-refresh').addEventListener('click', connect);
    $('codex-clear').addEventListener('click', () => {
      Confirm.armOrFire($('codex-clear'), 'codex-clear', async () => {
        render(await window.swarm.codexClear());
      });
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

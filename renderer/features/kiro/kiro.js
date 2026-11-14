/* renderer/features/kiro/kiro.js — the Kiro CLI row in ⌨ Options → Setup.
 *
 * features/codex/codex.js again for AWS's Kiro CLI: nothing to type —
 * `kiro-cli login` owns the session — so the row reports installed / signed
 * in and offers **Connect**, which asks kiro-cli for its model list. Talks only
 * to window.swarm.kiro*; the models reach every picker via
 * OpenRouterUI.installKiro. */

import { OpenRouterUI } from '../openrouter/openrouter.js';
import { Confirm } from '../../lib/confirm.js';

(() => {
  const $ = (id) => document.getElementById(id);

  function render(st) {
    const s = $('kiro-status');
    const err = $('kiro-error');
    if (!st) { s.textContent = ''; err.hidden = true; return; }
    const why = !st.installed
      ? 'kiro-cli is not installed — see kiro.dev/docs/cli, then restart SwarmEye'
      : !st.loggedIn ? 'not signed in — run `kiro-cli login` in a terminal, then Connect'
        : '';
    err.textContent = st.error ? '⚠ ' + st.error : why;
    err.hidden = !(st.error || why);
    err.classList.toggle('opt-note', !st.error);
    s.textContent = st.models ? st.models + ' models' : st.loggedIn ? 'signed in' : '';
    const ready = st.installed && st.loggedIn;
    $('kiro-connect').hidden = !ready || st.models > 0;
    $('kiro-refresh').hidden = !(ready && st.models > 0);
    $('kiro-clear').hidden = !st.models;
    if (!st.error) {
      window.swarm.getConfig().then((cfg) => OpenRouterUI.installKiro(cfg.kiroModels || []));
    }
  }

  async function connect() {
    $('kiro-status').textContent = 'asking kiro-cli…';
    render(await window.swarm.kiroRefresh());
  }

  function init() {
    window.swarm.kiroStatus().then(render);
    $('kiro-connect').addEventListener('click', connect);
    $('kiro-refresh').addEventListener('click', connect);
    $('kiro-clear').addEventListener('click', () => {
      Confirm.armOrFire($('kiro-clear'), 'kiro-clear', async () => {
        render(await window.swarm.kiroClear());
      });
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

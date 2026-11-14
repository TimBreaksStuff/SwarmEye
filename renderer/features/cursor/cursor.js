/* renderer/features/cursor/cursor.js — the Cursor CLI row in ⌨ Options → Setup.
 *
 * features/codex/codex.js again for the Cursor CLI: nothing to type —
 * `cursor-agent login` owns the session — so the row reports installed / signed
 * in and offers **Connect**, which asks cursor-agent for its model list. Talks only
 * to window.swarm.cursor*; the models reach every picker via
 * OpenRouterUI.installCursor. */

import { OpenRouterUI } from '../openrouter/openrouter.js';
import { Confirm } from '../../lib/confirm.js';

(() => {
  const $ = (id) => document.getElementById(id);

  function render(st) {
    const s = $('cursor-status');
    const err = $('cursor-error');
    if (!st) { s.textContent = ''; err.hidden = true; return; }
    const why = !st.installed
      ? 'cursor-agent is not installed — run `curl https://cursor.com/install -fsS | bash` in the agent shell, then restart SwarmEye'
      : !st.loggedIn ? 'not signed in — run `cursor-agent login` in a terminal, then Connect'
        : '';
    err.textContent = st.error ? '⚠ ' + st.error : why;
    err.hidden = !(st.error || why);
    err.classList.toggle('opt-note', !st.error);
    s.textContent = st.models ? st.models + ' models' : st.loggedIn ? 'signed in' : '';
    const ready = st.installed && st.loggedIn;
    $('cursor-connect').hidden = !ready || st.models > 0;
    $('cursor-refresh').hidden = !(ready && st.models > 0);
    $('cursor-clear').hidden = !st.models;
    if (!st.error) {
      window.swarm.getConfig().then((cfg) => OpenRouterUI.installCursor(cfg.cursorModels || []));
    }
  }

  async function connect() {
    $('cursor-status').textContent = 'asking cursor-agent…';
    render(await window.swarm.cursorRefresh());
  }

  function init() {
    window.swarm.cursorStatus().then(render);
    $('cursor-connect').addEventListener('click', connect);
    $('cursor-refresh').addEventListener('click', connect);
    $('cursor-clear').addEventListener('click', () => {
      Confirm.armOrFire($('cursor-clear'), 'cursor-clear', async () => {
        render(await window.swarm.cursorClear());
      });
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

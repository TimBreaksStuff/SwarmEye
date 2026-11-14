/* renderer/features/grok/grok.js — the Grok CLI row in ⌨ Options → Setup.
 *
 * The second row with no credential to type: `grok login` puts an x.ai
 * subscription session in the CLI's own config, and this row only reports what
 * it finds — is the CLI installed, is a session signed in — and offers
 * **Connect**, which asks Grok for the model catalog that login can see.
 *
 * Self-contained like the rows above it: it wires its own controls on load and
 * talks only to the window.swarm.grok* IPC wrappers. The models it gets reach
 * every picker through OpenRouterUI.installGrok. */

import { OpenRouterUI } from '../openrouter/openrouter.js';
import { Confirm } from '../../lib/confirm.js';

(() => {
  const $ = (id) => document.getElementById(id);

  function render(st) {
    const s = $('grok-status');
    const err = $('grok-error');
    if (!st) { s.textContent = ''; err.hidden = true; return; }
    // neither unusable state is a mistake the user made here, so both read as
    // instructions rather than as warnings
    const why = !st.installed
      ? 'grok is not installed — `curl -fsSL https://x.ai/cli/install.sh | bash`, then restart SwarmEye'
      : !st.loggedIn ? 'not signed in — run `grok login` in a terminal, then Connect'
        : '';
    err.textContent = st.error ? '⚠ ' + st.error : why;
    err.hidden = !(st.error || why);
    err.classList.toggle('opt-note', !st.error);
    s.textContent = st.models ? st.models + ' models' : st.loggedIn ? 'signed in' : '';
    const ready = st.installed && st.loggedIn;
    $('grok-connect').hidden = !ready || st.models > 0;
    $('grok-refresh').hidden = !(ready && st.models > 0);
    $('grok-clear').hidden = !st.models;
    if (!st.error) {
      window.swarm.getConfig().then((cfg) => OpenRouterUI.installGrok(cfg.grokModels || []));
      // the rail's Grok section belongs to a connected catalog: connecting or
      // forgetting one here is what makes it appear or go, without its poll's wait
      window.dispatchEvent(new CustomEvent('grok:changed', { detail: st }));
    }
  }

  async function connect() {
    $('grok-status').textContent = 'asking grok…';
    render(await window.swarm.grokRefresh());
  }

  function init() {
    window.swarm.grokStatus().then(render);
    $('grok-connect').addEventListener('click', connect);
    $('grok-refresh').addEventListener('click', connect);
    $('grok-clear').addEventListener('click', () => {
      Confirm.armOrFire($('grok-clear'), 'grok-clear', async () => {
        render(await window.swarm.grokClear());
      });
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

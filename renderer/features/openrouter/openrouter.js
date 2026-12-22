/* renderer/features/openrouter/openrouter.js — the OpenRouter key row in ⌨ Options → Setup.
 * Self-contained like tooltip.js: wires its own controls on load and talks
 * only to the window.swarm.openrouter* IPC wrappers, so app.js is untouched.
 * The key goes up once and never comes back down — status() reports counts.
 * A saved key or refreshed catalog reaches every picker without a restart
 * (features/models/catalog.js). It also wires the Options "new agent
 * provider" select to features/models/provider-menu.js. */

import { Confirm } from '../../lib/confirm.js';
import * as Catalog from '../models/catalog.js';
import { applyNewAgentProvider } from '../models/provider-menu.js';

(() => {
  const $ = (id) => document.getElementById(id);

  function render(st) {
    const s = $('or-status');
    const err = $('or-error');
    if (!st) { s.textContent = ''; err.hidden = true; return; }
    // errors get a full-width line under the row — squeezed next to the input
    // they ellipsized into "⚠ that d…"; the inline span keeps only the short
    // happy-path status ("312 models" — the placeholder already says "no key")
    err.textContent = st.error ? '⚠ ' + st.error : '';
    err.hidden = !st.error;
    s.textContent = st.configured ? st.models + ' models' : '';
    // one control set at a time: the input to enter a key, or refresh/forget
    $('or-key-input').hidden = st.configured;
    $('or-key-save').hidden = st.configured;
    $('or-key-refresh').hidden = !st.configured;
    $('or-key-clear').hidden = !st.configured;
    if (!st.error) window.dispatchEvent(new CustomEvent('openrouter:changed', { detail: st }));
  }

  async function save() {
    const key = $('or-key-input').value.trim();
    if (!key) return;
    $('or-status').textContent = 'fetching catalog…';
    const st = await window.swarm.openrouterSetKey(key);
    if (!st.error) $('or-key-input').value = '';
    render(st);
  }

  function init() {
    window.swarm.openrouterStatus().then(render);
    // a key saved *or a catalog refreshed* this session reaches the pickers
    // without a restart: the catalog just landed in config, re-read it and
    // install over whatever was there
    window.addEventListener('openrouter:changed', (e) => {
      if (e.detail && e.detail.configured && e.detail.models) {
        window.swarm.getConfig().then((cfg) => Catalog.install('openrouter', cfg.openrouterModels || []));
      }
    });
    $('or-key-save').addEventListener('click', save);
    $('or-key-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
    $('or-key-refresh').addEventListener('click', async () => {
      $('or-status').textContent = 'fetching catalog…';
      render(await window.swarm.openrouterRefresh());
    });
    $('or-key-clear').addEventListener('click', () => {
      Confirm.armOrFire($('or-key-clear'), 'or-key-clear', async () => {
        render(await window.swarm.openrouterClearKey());
      });
    });
    // the Ctrl+N provider setting — options are static in index.html
    const provSel = $('newagent-provider-sel');
    provSel.value = localStorage.getItem('swarmeye.newAgentProvider') || 'ask';
    provSel.addEventListener('change', () => applyNewAgentProvider(provSel.value));
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

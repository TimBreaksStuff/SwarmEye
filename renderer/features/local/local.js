/* renderer/features/local/local.js — the local endpoint row in ⌨ Options → Setup.
 *
 * Self-contained like features/openrouter/openrouter.js, whose row this one
 * sits under and whose shape it copies: it wires its own controls on load and
 * talks only to the window.swarm.local* IPC wrappers. The URL comes back down
 * (it is shown), the key never does — status() reports whether one is saved.
 *
 * The models it fetches reach every picker through features/models/catalog.js,
 * which owns the app's model table; this file only decides when to call it. */

import * as Catalog from '../models/catalog.js';
import { Confirm } from '../../lib/confirm.js';

(() => {
  const $ = (id) => document.getElementById(id);

  function render(st) {
    const s = $('local-status');
    const err = $('local-error');
    if (!st) { s.textContent = ''; err.hidden = true; return; }
    // errors get a full-width line under the row, for the same reason the
    // OpenRouter one does: squeezed beside three inputs they ellipsize to
    // nothing. The inline status keeps the short happy path.
    err.textContent = st.error ? '⚠ ' + st.error : '';
    err.hidden = !st.error;
    s.textContent = st.configured
      // one loaded model is the normal case on a homelab box, so the plural
      // has to be earned
      ? st.models + (st.models === 1 ? ' model · ' : ' models · ') + st.baseUrl.replace(/^https?:\/\//, '')
      : '';
    // one control set at a time: the three inputs to save an endpoint, or
    // refresh/forget once there is one
    for (const id of ['local-url-input', 'local-key-input', 'local-ctx-input', 'local-save']) $(id).hidden = st.configured;
    $('local-refresh').hidden = !st.configured;
    $('local-clear').hidden = !st.configured;
    // the pickers follow without a restart: the catalog is in config now
    if (!st.error) {
      window.swarm.getConfig().then((cfg) => { Catalog.setLocalHost(cfg.localBaseUrl); Catalog.install('local', cfg.localModels || []); });
    }
  }

  async function save() {
    const url = $('local-url-input').value.trim();
    if (!url) return;
    $('local-status').textContent = 'fetching models…';
    const st = await window.swarm.localSetEndpoint(url, $('local-key-input').value.trim(), $('local-ctx-input').value.trim());
    if (!st.error) { $('local-url-input').value = ''; $('local-key-input').value = ''; $('local-ctx-input').value = ''; }
    render(st);
  }

  function init() {
    window.swarm.localStatus().then(render);
    $('local-save').addEventListener('click', save);
    for (const id of ['local-url-input', 'local-key-input', 'local-ctx-input']) {
      $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
    }
    $('local-refresh').addEventListener('click', async () => {
      $('local-status').textContent = 'fetching models…';
      render(await window.swarm.localRefresh());
    });
    $('local-clear').addEventListener('click', () => {
      Confirm.armOrFire($('local-clear'), 'local-clear', async () => {
        render(await window.swarm.localClear());
      });
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

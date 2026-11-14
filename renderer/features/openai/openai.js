/* renderer/features/openai/openai.js — the OpenAI API key row in ⌨ Options → Setup.
 *
 * Self-contained like features/openrouter/openrouter.js and features/local/,
 * whose shape it copies: it wires its own controls on load and talks only to
 * the window.swarm.openai* IPC wrappers. The key never crosses IPC in either
 * direction — status() reports whether one is saved and how many models it
 * can see, and the input is cleared the moment it is accepted.
 *
 * The models it fetches reach every picker through OpenRouterUI.installOpenai,
 * which owns the app's model table; this file only decides when to call it. */

import { OpenRouterUI } from '../openrouter/openrouter.js';
import { Confirm } from '../../lib/confirm.js';

(() => {
  const $ = (id) => document.getElementById(id);

  function render(st) {
    const s = $('oai-status');
    const err = $('oai-error');
    if (!st) { s.textContent = ''; err.hidden = true; return; }
    // errors get a full-width line under the row, as the two rows above do:
    // squeezed beside the input they ellipsize to nothing
    err.textContent = st.error ? '⚠ ' + st.error : '';
    err.hidden = !st.error;
    s.textContent = st.configured ? st.models + ' models' : '';
    // one control set at a time: the input to enter a key, or refresh/forget
    $('oai-key-input').hidden = st.configured;
    $('oai-key-save').hidden = st.configured;
    $('oai-key-refresh').hidden = !st.configured;
    $('oai-key-clear').hidden = !st.configured;
    // the pickers follow without a restart: the catalog is in config now
    if (!st.error) {
      window.swarm.getConfig().then((cfg) => OpenRouterUI.installOpenai(cfg.openaiModels || []));
    }
  }

  async function save() {
    const key = $('oai-key-input').value.trim();
    if (!key) return;
    $('oai-status').textContent = 'fetching models…';
    const st = await window.swarm.openaiSetKey(key);
    if (!st.error) $('oai-key-input').value = '';
    render(st);
  }

  function init() {
    window.swarm.openaiStatus().then(render);
    $('oai-key-save').addEventListener('click', save);
    $('oai-key-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
    $('oai-key-refresh').addEventListener('click', async () => {
      $('oai-status').textContent = 'fetching models…';
      render(await window.swarm.openaiRefresh());
    });
    $('oai-key-clear').addEventListener('click', () => {
      Confirm.armOrFire($('oai-key-clear'), 'oai-key-clear', async () => {
        render(await window.swarm.openaiClearKey());
      });
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

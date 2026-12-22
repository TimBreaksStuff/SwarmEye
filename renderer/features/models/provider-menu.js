/* renderer/features/models/provider-menu.js — Ctrl+N's provider question. */

import { dismissPop, elt, placePop } from '../../lib/dom.js';
import { closeModelMenu } from './model-menu.js';

/* Ctrl+N's provider question — Claude or OpenRouter — with a "remember for
 * future agents" checkbox that persists the answer (the Options select can
 * change it back). app.js only asks while a catalog is installed. onPick
 * gets 'claude' | 'openrouter'; remembering is handled here. */
let provEl = null;
let provUndismiss = null; // dismissPop's teardown, live while the menu is up
export function closeProviderMenu() {
  if (!provEl) return;
  provEl.remove();
  provEl = null;
  provUndismiss();
  provUndismiss = null;
}
export function openProviderMenu(anchorEl, onPick) {
  closeProviderMenu();
  closeModelMenu();
  const menu = document.createElement('div');
  menu.className = 'branch-menu or-provider-menu';
  const remember = document.createElement('input');
  remember.type = 'checkbox';
  const entries = [
    ['claude', 'Anthropic Subscription', 'Your Options default model'],
    // the value stays 'openrouter' — it is a persisted setting — but the
    // menu it opens lists every non-Claude model, OpenAI and the user's own
    // endpoint included
    ['openrouter', 'Other providers…', 'Pick any OpenRouter, OpenAI or local model'],
  ];
  for (const [provider, label, tip] of entries) {
    const row = elt('button', 'branch-item', label);
    row.dataset.tip = tip;
    row.addEventListener('click', () => {
      if (remember.checked) applyNewAgentProvider(provider);
      closeProviderMenu();
      onPick(provider);
    });
    menu.appendChild(row);
  }
  const rememberRow = elt('label', 'or-provider-remember');
  rememberRow.appendChild(remember);
  rememberRow.appendChild(document.createTextNode('remember for future agents'));
  menu.appendChild(rememberRow);
  document.body.appendChild(menu);
  placePop(menu, anchorEl);
  menu.querySelector('.branch-item').focus(); // Enter = Claude, the pre-feature behaviour
  provEl = menu;
  provUndismiss = dismissPop(menu, () => closeProviderMenu(), { esc: true });
}

/* the persisted answer behind the menu above: 'ask' | 'claude' |
 * 'openrouter', read by app.js's Ctrl+N handler. Kept in sync with the
 * Options select, which features/openrouter/openrouter.js wires. */
export function applyNewAgentProvider(v) {
  localStorage.setItem('swarmeye.newAgentProvider', v);
  const sel = document.getElementById('newagent-provider-sel');
  if (sel) sel.value = v;
}

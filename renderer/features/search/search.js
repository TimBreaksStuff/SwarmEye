/* renderer/features/search/search.js — the sidebar's search field.
 *
 * Filters what the rail already drew, in place: a workspace row stays when its
 * name matches or one of its agents does, an agent row when its summary or
 * its name matches (or its workspace's name does). Nothing is re-rendered and
 * nothing is asked of main — a miss is a `data-search-miss` attribute, which
 * search.css hides.
 *
 * An attribute rather than a class on purpose: topbar.js rebuilds the
 * workspace tiles and wsagents.js rewrites an agent row's className on every
 * status flip, so a class would be wiped under the filter. Neither touches an
 * attribute it does not own. A rebuild does create fresh, unmarked nodes,
 * which is what the MutationObserver is for — it re-runs the filter after
 * the rail changes, and only while there is a query. */

import { IS_MAC } from '../../lib/keys.js';

const inputEl = document.getElementById('search-input');
const listEl = document.getElementById('workspaces');
const leftbarEl = document.getElementById('leftbar');
const MISS = 'data-search-miss';

document.getElementById('search-kbd').textContent = IS_MAC ? '⌘ K' : 'Ctrl K';

const has = (text, q) => (text || '').toLowerCase().includes(q);

function apply() {
  const q = inputEl.value.trim().toLowerCase();
  if (!q && !listEl.querySelector(`[${MISS}]`)) return;
  for (const tile of listEl.querySelectorAll('.ws-tile')) {
    const wsHit = !q || has(tile.querySelector('.rail-tile-name')?.textContent, q);
    const list = tile.nextElementSibling;
    let agentHit = false;
    if (list && list.classList.contains('ws-agents')) {
      for (const row of list.children) {
        const hit = wsHit || has(row.textContent, q) || has(row.dataset.tip, q);
        row.toggleAttribute(MISS, !hit);
        agentHit = agentHit || hit;
      }
    }
    tile.toggleAttribute(MISS, !wsHit && !agentHit);
  }
}

// attributes are not observed: apply() writes one, and would trigger itself
new MutationObserver(apply).observe(listEl, { childList: true, subtree: true, characterData: true });
inputEl.addEventListener('input', apply);

function clear() {
  inputEl.value = '';
  apply();
}

inputEl.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    e.stopPropagation(); // the app-wide Escape chain has nothing to close here
    clear();
    inputEl.blur();
    return;
  }
  // Enter opens the first agent still showing, else selects the first workspace
  if (e.key === 'Enter') {
    const hit = listEl.querySelector(`.ws-agents:not(.collapsed):not([hidden]) .ws-agent:not([${MISS}])`)
      || listEl.querySelector(`.ws-tile:not([${MISS}])`);
    if (hit) hit.click();
  }
});

/* The collapsed (57px) left menu has no room for the field, so MOD+K opens it
 * the way a hover does — settings.js owns `hover-expanded`, and its own
 * mouseleave takes it away again; a blur with the pointer elsewhere does here. */
inputEl.addEventListener('blur', () => {
  if (!leftbarEl.classList.contains('expanded') && !leftbarEl.matches(':hover')) {
    leftbarEl.classList.remove('hover-expanded');
  }
});

/* MOD+K (features/shortcuts) */
export function focusSearch() {
  if (!leftbarEl.classList.contains('expanded')) leftbarEl.classList.add('hover-expanded');
  inputEl.focus();
  inputEl.select();
}

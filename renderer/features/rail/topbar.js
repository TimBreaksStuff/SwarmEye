/* renderer/features/rail/topbar.js — the left menu's workspace tiles (drag to
 * reorder, right-click menu to start agents there / open the folder / rename /
 * remove), the breadcrumb over the main area, and the + Agent button's cap
 * state. The rail's notification and usage sections are
 * drawn by features/notifications and features/usage. */

import { elt } from '../../lib/dom.js';
import { toast } from '../../lib/toast.js';
import { WsAgents } from './wsagents.js';

const workspacesEl = document.getElementById('workspaces');
const addAgentBtn = document.getElementById('add-agent');
const ctxEl = document.getElementById('crumbs-path');
const WS_DRAG = 'text/swarmeye-ws';

/* the 57px rail only shows initials, so a tile's own controls have nowhere
 * to live — right-clicking one opens this menu instead */
const ADD_CHIPS = 5; // how many agents the menu offers to start at once
const menu = document.createElement('div');
menu.id = 'rail-menu';
menu.hidden = true;
document.body.appendChild(menu);
let menuWsId = null;
// what the rail last drew — see the guard in renderWorkspaces
let railSig = null;

/* the one character a collapsed tile can show for an idle workspace. Folder
 * names are numbered here ("00 - SwarmEye", "01 - VoiceKey"), so a plain
 * first character would draw the same "0" on every tile — skip the leading
 * digits and separators and take the first letter of the name proper. */
function wsGlyph(name) {
  const trimmed = (name || '').trim();
  const letters = trimmed.replace(/^[\d\s._+#\-–—()[\]]+/, '');
  // by code point, or an emoji name would draw half a surrogate pair
  return ([...(letters || trimmed)][0] || '?').toUpperCase();
}
// the last updateAgentCap figures: how many chips the menu may still offer
let capLive = 0;
let capMax = 0;

function hideMenu() {
  menu.hidden = true;
  menuWsId = null;
}

/* a context menu closes the way one does: a click anywhere outside it,
 * Escape, or a right-click on another tile (which re-opens it there) */
document.addEventListener('mousedown', (e) => {
  if (menu.hidden || menu.contains(e.target)) return;
  hideMenu();
}, true);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !menu.hidden) hideMenu();
});

function showMenu(tile, ws, handlers) {
  menuWsId = ws.id;
  menu.innerHTML = '';

  /* start agents in the workspace under the cursor rather than the selected
   * one — onAddAgents switches to it first, because a launch always lands in
   * the selected workspace. Chips past the free slots are disabled; the row
   * carries the reason, since a disabled button fires no hover event of its
   * own and the tooltip falls through to it. */
  const free = Math.max(0, capMax - capLive);
  menu.appendChild(elt('div', 'rail-menu-label', 'Add agents'));
  const chips = elt('div', 'rail-menu-chips');
  if (free < ADD_CHIPS) chips.dataset.tip = free
    ? `Only ${free} slot${free === 1 ? '' : 's'} left under the agent cap`
    : 'Agent cap reached';
  for (let n = 1; n <= ADD_CHIPS; n++) {
    const chip = elt('button', 'rail-menu-chip', String(n));
    chip.disabled = n > free;
    if (!chip.disabled) chip.dataset.tip = `Start ${n} agent${n === 1 ? '' : 's'} in ${ws.name}`;
    chip.addEventListener('click', () => {
      hideMenu();
      handlers.onAddAgents(ws.id, n);
    });
    chips.appendChild(chip);
  }
  menu.append(chips, elt('div', 'rail-menu-sep'));

  // the identity colour the overview paints this workspace's panes in
  menu.appendChild(elt('div', 'rail-menu-label', 'Colour'));
  const swatches = elt('div', 'rail-menu-swatches');
  for (const color of handlers.colors) {
    const sw = elt('button', 'rail-menu-swatch' + (color === ws.color ? ' on' : ''));
    sw.style.setProperty('--ws', color);
    sw.setAttribute('aria-label', 'Colour ' + color);
    sw.addEventListener('click', () => {
      hideMenu();
      handlers.onSetColor(ws.id, color);
    });
    swatches.appendChild(sw);
  }
  menu.append(swatches, elt('div', 'rail-menu-sep'));

  const open = elt('button', 'rail-menu-item', 'Open folder');
  open.dataset.tip = ws.path;
  open.addEventListener('click', async () => {
    hideMenu();
    const res = await window.swarm.openWorkspaceFolder(ws.id);
    if (res.error) toast(`Could not open folder: ${res.error}`, { error: true });
  });

  const dev = elt('button', 'rail-menu-item', 'Start dev server');
  dev.dataset.tip = 'Show this workspace’s dev server beside the grid, starting it if nothing answers';
  dev.addEventListener('click', () => {
    hideMenu();
    handlers.onPreview(ws.id);
  });

  const rename = elt('button', 'rail-menu-item', 'Rename');
  rename.addEventListener('click', () => {
    hideMenu();
    startRenameWorkspace(tile, ws, handlers);
  });

  // removal is armed through the app-wide Confirm, so the menu stays open
  // for the second click (app.js removeWorkspace arms on this button)
  const remove = elt('button', 'rail-menu-item rail-menu-danger', 'Remove');
  remove.addEventListener('click', () => handlers.onRemove(ws.id, remove));

  menu.append(open, dev, rename, remove);
  menu.hidden = false;
  const r = tile.getBoundingClientRect();
  menu.style.left = Math.round(r.right + 10) + 'px';
  menu.style.top = Math.round(Math.min(r.top, window.innerHeight - menu.offsetHeight - 8)) + 'px';
}

/* counts: wsId -> {n, attn} for tile badges */
export function renderWorkspaces(workspaces, selectedId, counts, handlers) {
  if (menuWsId && !workspaces.some((w) => w.id === menuWsId)) hideMenu();
  /* The rail is rebuilt from scratch here — a tile, its badges and eight
   * listeners per workspace — and app.js re-syncs the chrome on every agent
   * status flip, which with a busy swarm is several times a second, while
   * the rail itself changes almost never. Redraw only when something it
   * actually paints has moved. */
  const sig = JSON.stringify([selectedId, workspaces.map((w) => {
    const c = counts[w.id] || { n: 0, attn: false };
    return [w.id, w.name, w.color, c.n, !!c.attn];
  })]);
  if (sig !== railSig) {
    railSig = sig;
    buildRail(workspaces, selectedId, counts, handlers);
  }
  // the nested agent rows move on every status flip, so they are reconciled
  // on every beat — outside the signature guard above (features/rail/wsagents)
  workspaces.forEach((ws) => {
    WsAgents.sync(ws.id, (counts[ws.id] || {}).panes || [], handlers.onOpenAgent);
  });
}

function buildRail(workspaces, selectedId, counts, handlers) {
  renderContext(workspaces.find((w) => w.id === selectedId));
  WsAgents.reset();
  workspacesEl.innerHTML = '';
  workspaces.forEach((ws) => {
    const info = counts[ws.id] || { n: 0, attn: false };
    const tile = document.createElement('button');
    tile.className = 'rail-tile ws-tile'
      + (ws.id === selectedId ? ' selected' : '')
      + (info.attn ? ' attn' : '');
    tile.setAttribute('aria-label', `${ws.name} · ${info.n} agent${info.n === 1 ? '' : 's'}`);

    // collapsed rail shows just the glyph; expanded shows the full name
    // instead (see .rail-tile-glyph / .rail-tile-name in app.css). The
    // collapsed rail has no room for the count badge (it is hidden there),
    // so a workspace with agents running spends its one character on the
    // live count and falls back to its initial when it is idle.
    const glyph = document.createElement('span');
    glyph.className = 'rail-tile-glyph' + (info.n > 0 ? ' rail-tile-glyph-n' : '');
    glyph.textContent = info.n > 0 ? String(info.n) : wsGlyph(ws.name);
    const name = document.createElement('span');
    name.className = 'rail-tile-name';
    name.textContent = ws.name;
    // the identity colour: a dot before the name, a bar on the collapsed tile
    tile.style.setProperty('--ws', ws.color);
    tile.append(glyph, elt('span', 'ws-dot'), name);

    // drag up/down to rearrange; dropping on a tile inserts before or
    // after it depending on which half the pointer is over
    tile.draggable = true;
    tile.addEventListener('dragstart', (e) => {
      hideMenu();
      e.dataTransfer.setData(WS_DRAG, ws.id);
      e.dataTransfer.effectAllowed = 'move';
      requestAnimationFrame(() => tile.classList.add('dragging'));
    });
    tile.addEventListener('dragend', () => tile.classList.remove('dragging'));
    const inTopHalf = (e) => {
      const r = tile.getBoundingClientRect();
      return e.clientY < r.top + r.height / 2;
    };
    tile.addEventListener('dragover', (e) => {
      if (![...e.dataTransfer.types].includes(WS_DRAG)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const before = inTopHalf(e);
      tile.classList.toggle('drop-before', before);
      tile.classList.toggle('drop-after', !before);
    });
    tile.addEventListener('dragleave', () => tile.classList.remove('drop-before', 'drop-after'));
    tile.addEventListener('drop', (e) => {
      tile.classList.remove('drop-before', 'drop-after');
      const dragId = e.dataTransfer.getData(WS_DRAG);
      if (!dragId || dragId === ws.id) return;
      e.preventDefault();
      handlers.onReorder(dragId, ws.id, inTopHalf(e));
    });

    if (info.attn) {
      const attn = document.createElement('span');
      attn.className = 'ws-attn';
      attn.dataset.tip = 'An agent here needs attention';
      tile.appendChild(attn);
    }

    // the expanded rail keeps the count column aligned by showing an em dash
    // for an empty workspace; the collapsed rail hides that placeholder
    const badge = elt('span', info.n > 0 ? 'rail-n' : 'rail-n rail-n-zero', info.n > 0 ? info.n : '–');
    if (info.n > 0) badge.dataset.tip = `${info.n} agent${info.n > 1 ? 's' : ''} in this workspace`;
    tile.appendChild(badge);

    tile.addEventListener('click', () => handlers.onSelect(ws.id));
    // right-click a workspace for its menu (rename, remove) — hovering must
    // stay quiet, the rail folds agents open
    tile.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      showMenu(tile, ws, handlers);
    });
    workspacesEl.appendChild(tile);
    // the fold-out list of this workspace's agents, filled by WsAgents.sync
    workspacesEl.appendChild(WsAgents.attach(tile, ws.id));
  });
}

/* the breadcrumb: which workspace a + Agent lands in. Runs off the same
 * signature guard as the rail, so it repaints on a selection, rename or
 * colour change and never on a plain status flip. */
function renderContext(ws) {
  ctxEl.hidden = !ws;
  if (!ws) return;
  ctxEl.querySelector('.crumb-current').textContent = ws.name;
  ctxEl.dataset.tip = ws.path;
}

/* Rename edits the workspace in place: an input laid over its rail tile.
 * An overlay rather than the tile's own <span> — the tile is a <button>,
 * where contentEditable is unreliable, and the collapsed rail hides the name
 * altogether. Enter or a click away commits, Escape cancels. */
function startRenameWorkspace(tile, ws, handlers) {
  const input = document.createElement('input');
  input.className = 'ws-rename';
  input.value = ws.name;
  input.maxLength = 40;
  document.body.appendChild(input);
  /* re-anchored every frame rather than placed once: clicking Rename takes
   * the pointer off the rail, so a collapsed rail slides shut underneath the
   * input while it is open, and the tile it belongs to moves with it */
  let raf = 0;
  const anchor = () => {
    // a rail rebuild swaps the tile out; the input keeps its last position
    if (!tile.isConnected) { raf = requestAnimationFrame(anchor); return; }
    const r = tile.getBoundingClientRect();
    input.style.left = Math.round(r.left) + 'px';
    input.style.top = Math.round(r.top) + 'px';
    input.style.height = Math.round(r.height) + 'px';
    input.style.width = Math.round(Math.max(r.width, 200)) + 'px';
    raf = requestAnimationFrame(anchor);
  };
  anchor();
  input.focus();
  input.select();

  let done = false;
  const close = (keep) => {
    if (done) return;
    done = true;
    cancelAnimationFrame(raf);
    const name = input.value.trim().slice(0, 40);
    input.remove();
    if (keep && name && name !== ws.name) handlers.onRename(ws.id, name);
  };
  // the rail's own shortcuts must not fire while a name is being typed
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') close(true);
    if (e.key === 'Escape') close(false);
  });
  input.addEventListener('blur', () => close(true));
}

// the count itself reads in the rail (per-workspace badges); all the top bar
// still needs from it is whether the cap is reached
export function updateAgentCap(total, max) {
  capLive = total;
  capMax = max;
  const capped = total >= max;
  if (addAgentBtn.disabled !== capped) addAgentBtn.disabled = capped;
  const tip = capped
    ? `Agent cap reached — ${total}/${max} running`
    : `Start a plain agent or a role preset in the selected workspace — ${total}/${max} running`;
  if (addAgentBtn.dataset.tip !== tip) addAgentBtn.dataset.tip = tip;
}

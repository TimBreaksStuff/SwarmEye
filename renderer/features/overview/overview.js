/* renderer/features/overview/ — "All agents": every workspace's panes in one
 * grid, each tagged with its workspace in that workspace's colour.
 *
 * It is a mode of the grid, not a view of its own: the same live panes, laid
 * out under their own layout key, so each workspace keeps its own arrangement
 * for when it is selected again. Selecting a workspace is the way out.
 *
 * While it is on there is no selected workspace to lean on, so three things
 * that normally follow the selection follow something else:
 *   - the preview and explorer docks follow the focused pane's workspace;
 *   - a launch asks which workspace (pickWorkspace), unless its caller already
 *     knows — a split, a copy of an agent, the launch card's Workspace field;
 *   - the rail highlights this row instead of a workspace.
 *
 * state.selectedWorkspaceId is left alone throughout: Ctrl+Tab and the scope
 * pickers both read it, and leaving the overview returns to it. */

import { dismissPop, elt, placePop } from '../../lib/dom.js';
import { toast } from '../../lib/toast.js';
import { Preview } from '../preview/preview.js';
import { Explorer } from '../explorer/explorer.js';

// the grid's layout memo key for this pane set — no workspace id looks like it
export const LAYOUT_KEY = '__overview__';

const btnEl = document.getElementById('overview-btn');
const countEl = btnEl.querySelector('.rail-n');
const attnEl = btnEl.querySelector('.ws-attn');
const gridWrapEl = document.getElementById('grid-wrap');
const plusBtnEl = document.getElementById('add-agent');

/* { state, syncGrid, syncChrome, showGrid } — app.js owns the state, the two
 * repaints, and the Skills view that showGrid closes */
let ctx = null;
let on = false;
let closePicker = null; // the open picker's settle function

export function init(next) {
  ctx = next;
  btnEl.addEventListener('click', () => toggle());
}

export function isOn() {
  return on;
}

/* Bare, it flips — except that with Skills covering the grid it
 * always shows the overview, since that is what pressing it asks to see. */
export function toggle(show = !on || gridWrapEl.hidden) {
  if (show) ctx.showGrid();
  if (show === on) return;
  on = show;
  // a pane keeps .focused when it leaves the grid with its workspace (pane.js
  // sweeps only what is in the DOM) — harmless one workspace at a time, but
  // here they would all show up together wearing the focus ring
  if (on) {
    for (const p of ctx.state.panes.values()) {
      if (p !== ctx.state.lastFocused) p.el.classList.remove('focused');
    }
  }
  ctx.syncGrid();
  ctx.syncChrome();
  followDocks(on ? targetWorkspace() : ctx.state.selectedWorkspaceId);
}

/* workspaces.js, on a selection: the overview ends without a repaint of its
 * own, because the selection repaints next. True if it was on. */
export function leave() {
  const was = on;
  on = false;
  return was;
}

/* Every pane, grouped by workspace in the rail's order. The grid's layout memo
 * reorders this the moment the user drags a pane; until then — and for every
 * agent started after — the grouping holds. */
export function panesInOrder() {
  const rank = new Map(ctx.state.workspaces.map((w, i) => [w.id, i]));
  const at = (p) => rank.get(p.session.workspaceId) ?? rank.size;
  return [...ctx.state.panes.values()].sort((a, b) => at(a) - at(b));
}

// the workspace a launch defaults to, and the docks show: the focused pane's
function targetWorkspace() {
  const p = ctx.state.lastFocused;
  return (p && p.session.workspaceId) || ctx.state.selectedWorkspaceId;
}

function followDocks(id) {
  Preview.setWorkspace(id);
  Explorer.setWorkspace(id);
}

// app.js, from every pane's onFocus
export function onFocus(pane) {
  if (on) followDocks(pane.session.workspaceId);
}

/* On every chrome beat: the rail row, and the tag on every pane — on while the
 * overview is, off otherwise. Both only touch the DOM when something moved. */
export function paint() {
  btnEl.classList.toggle('selected', on);
  const n = ctx.state.panes.size;
  let attn = false;
  for (const p of ctx.state.panes.values()) if (p.status === 'attention') { attn = true; break; }
  const text = n ? String(n) : '–';
  if (countEl.textContent !== text) {
    countEl.textContent = text;
    countEl.classList.toggle('rail-n-zero', !n);
  }
  if (attnEl.hidden === attn) attnEl.hidden = !attn;

  const byId = new Map(ctx.state.workspaces.map((w) => [w.id, w]));
  for (const p of ctx.state.panes.values()) {
    p.setWorkspaceTag(on ? byId.get(p.session.workspaceId) || null : null);
  }
}

/* What the launch card shows while the overview is on: its Workspace field,
 * opening on the focused pane's workspace. */
export function launchTarget() {
  return on ? { workspace: targetWorkspace() || (ctx.state.workspaces[0] || {}).id, workspaces: ctx.state.workspaces } : null;
}

/* "Start in which workspace?" — a menu under + Agent, one coloured row per
 * workspace, the focused pane's first in focus. Resolves to the id, or null
 * when dismissed. One workspace needs no asking. */
export function pickWorkspace() {
  if (closePicker) closePicker(null);
  const list = ctx.state.workspaces;
  if (!list.length) {
    toast('add a workspace first');
    return Promise.resolve(null);
  }
  if (list.length === 1) return Promise.resolve(list[0].id);
  return new Promise((resolve) => {
    const menu = elt('div', 'branch-menu overview-pick');
    menu.appendChild(elt('div', 'branch-menu-label', 'Start in which workspace?'));
    const preferred = targetWorkspace();
    let undismiss = null;
    const settle = (id) => {
      menu.remove();
      undismiss();
      closePicker = null;
      resolve(id);
    };
    let first = null;
    for (const ws of list) {
      const row = elt('button', 'branch-item');
      row.style.setProperty('--ws', ws.color);
      row.append(elt('span', 'overview-dot'), elt('span', null, ws.name));
      row.addEventListener('click', () => settle(ws.id));
      if (!first || ws.id === preferred) first = row;
      menu.appendChild(row);
    }
    document.body.appendChild(menu);
    placePop(menu, plusBtnEl);
    undismiss = dismissPop(menu, () => settle(null), { esc: true });
    closePicker = settle;
    first.focus();
  });
}

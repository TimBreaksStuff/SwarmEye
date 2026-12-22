/* renderer/features/notifications/notif-view.js — drawing the notification
 * center: the bell's unread badge, and the docked panel with its kind filter.
 * notifications.js owns the list and the handlers; this only draws them. */

import { elt } from '../../lib/dom.js';
import { fmtDur } from '../../lib/duration.js';

const notifBtn = document.getElementById('notif-btn');
const notifBadge = document.getElementById('notif-n');

// "now" under a minute, then 5m / 2h / 3d, with the full timestamp in the
// tooltip and on the details line
function fmtAgo(t) {
  const m = Math.floor((Date.now() - t) / 60000);
  if (m < 1) return 'now';
  if (m < 60) return `${m}m`;
  if (m < 1440) return `${Math.floor(m / 60)}h`;
  return `${Math.floor(m / 1440)}d`;
}

function fmtFull(t) {
  return new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'medium' });
}

/* Which day a row belongs under. The list is newest-first, so these come out
 * in order; a bucket is titled by how far back it is, not by its date, until
 * a week out where a weekday name stops being unambiguous. */
function notifDay(t) {
  const midnight = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((midnight(new Date()) - midnight(new Date(t))) / 86400000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return new Date(t).toLocaleDateString([], { weekday: 'long' });
  return new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

/* Newest day first, and inside a day the order it was handed (answerable
 * prompts float up there — see renderNotifs). Bucketing by day rather than
 * by first appearance keeps a three-day-old permission prompt from dragging
 * its whole date above Today. */
function notifGroups(notifs) {
  const by = new Map();
  for (const n of notifs) {
    const label = notifDay(n.time);
    if (!by.has(label)) by.set(label, { label, newest: n.time, rows: [] });
    const g = by.get(label);
    g.rows.push(n);
    if (n.time > g.newest) g.newest = n.time;
  }
  return [...by.values()].sort((a, b) => b.newest - a.newest);
}

const svg = (body, w = 2) => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" '
  + `stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

/* the status tile's glyph per kind: finished = check, waiting on you = alert,
 * the pane gone (exited / detached) = power */
const TILE = {
  done: svg('<path d="M20 6 9 17l-5-5"/>'),
  wait: svg('<path d="M12 8v5M12 16.5v.01"/><path d="M10.3 3.9 2.6 17.5A2 2 0 0 0 4.3 20.5h15.4a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/>'),
  exit: svg('<path d="M12 3v8"/><path d="M6.4 7.2a7 7 0 1 0 11.2 0"/>'),
};
TILE.detach = TILE.exit;
const ARROW = svg('<path d="M5 12h14M13 6l6 6-6 6"/>');
const BELL = svg('<path d="M6 9a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8"/><path d="M10.3 21a2 2 0 0 0 3.4 0"/>', 1.8);

function button(cls, label, tip, onClick) {
  const b = elt('button', cls);
  b.innerHTML = label;
  if (tip) b.dataset.tip = tip;
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    onClick(e);
  });
  return b;
}

// approve/deny buttons for a 'wait'-kind row — same quick-respond action and
// the same check and cross as the pane header's pair, so a permission prompt
// can be cleared straight from the panel without switching workspace or
// opening the pane
function notifRespondButtons(n, handlers) {
  const wrap = elt('span', 'notif-respond');
  wrap.append(
    button('pane-btn approve', svg('<path d="M5 12.5l5 5L19 7"/>', 1.6), 'Approve (shift-click: always allow)',
      (e) => handlers.onApprove(n.paneId, e.shiftKey)),
    button('pane-btn deny', svg('<path d="M6 6l12 12M18 6L6 18"/>', 1.6), 'Deny', () => handlers.onDeny(n.paneId)),
  );
  return wrap;
}

/* One card: the kind's status tile, then who did what (with its ×N and
 * time), the workspace under its colour dot, the details line (model,
 * permission mode, how long it had been running, the absolute time), the
 * prompt it was given, and its actions. The whole card opens the agent. */
function notifRow(n, handlers) {
  const row = elt('article', 'notif-item');
  row.dataset.tip = 'Jump to this agent';
  row.addEventListener('click', () => handlers.onOpen(n.paneId));

  const tile = elt('div', 'notif-tile ' + n.kind); // done | wait | exit | detach
  tile.innerHTML = TILE[n.kind] || TILE.exit;

  const body = elt('div', 'notif-item-body');

  const head = elt('div', 'notif-line');
  const title = elt('p', 'notif-title');
  title.append(elt('strong', 'notif-agent', n.agent), ' ' + n.text);
  head.appendChild(title);
  if (n.count > 1) head.appendChild(elt('span', 'notif-count', `×${n.count}`));
  const time = elt('span', 'notif-time', fmtAgo(n.time));
  time.dataset.tip = fmtFull(n.time);
  head.appendChild(time);
  body.appendChild(head);

  const ws = elt('div', 'notif-ws');
  const dot = elt('span', 'notif-ws-dot');
  if (n.wsColor) dot.style.setProperty('--ws', n.wsColor);
  ws.append(dot, n.ws || '');
  body.appendChild(ws);

  // "no start time recorded" is not the same as "0m"
  const ran = n.createdAt && n.time >= n.createdAt ? n.time - n.createdAt : null;
  const meta = [n.model || 'default model', n.mode ? `${n.mode} mode` : null,
    ran == null ? null : `running ${fmtDur(ran)}`, fmtFull(n.time)].filter(Boolean);
  body.appendChild(elt('div', 'notif-meta', meta.join(' · ')));

  if (n.cmd) {
    // the clamp sits on an inner span: on the padded box itself, the fourth
    // line would show through the bottom padding
    const prompt = elt('div', 'notif-prompt');
    prompt.appendChild(elt('span', 'notif-prompt-text', n.cmd));
    prompt.dataset.tip = n.cmd;
    body.appendChild(prompt);
  }

  const acts = elt('div', 'notif-acts');
  if (n.kind === 'wait' && n.canRespond) acts.appendChild(notifRespondButtons(n, handlers));
  acts.append(
    button('notif-btn primary', 'Open agent' + ARROW, 'Jump to this agent', () => handlers.onOpen(n.paneId)),
    button('notif-btn', 'Dismiss', 'Dismiss this notification', () => handlers.onDismiss(n)),
  );
  body.appendChild(acts);

  row.append(tile, body);
  return row;
}

function notifEmpty(title, line) {
  const box = elt('div', 'notif-empty');
  const tile = elt('div', 'notif-empty-tile');
  tile.innerHTML = BELL;
  box.append(tile, elt('p', 'notif-empty-title', title), elt('p', 'notif-empty-line', line));
  return box;
}

/* the bell: accent while something is unread, with the count on it */
export function renderNotifBell(unread) {
  notifBtn.classList.toggle('unread', unread > 0);
  notifBadge.hidden = unread === 0;
  notifBadge.textContent = unread > 99 ? '99+' : unread;
}

/* notification panel: right-side docked column beside Files and Preview —
 * full detail for every event, no cap. */
const notifPanel = document.getElementById('notif-panel');
const notifPanelList = document.getElementById('notif-panel-list');
const notifFresh = document.getElementById('notif-fresh');
const notifSub = document.getElementById('notif-sub');
const notifClear = document.getElementById('notif-panel-clear');

// which kinds the panel shows — a chip click re-renders off the captured
// list, so the filter flips without waiting for the next agent event
let notifFilter = 'all';
let panelNotifs = [], panelFresh = 0, panelHandlers = null;

/* `fresh` is how many were unread when the panel opened — the header's
 * badge, so what arrived while you weren't looking still reads as new. */
export function renderNotifPanel(notifs, fresh, handlers) {
  // the list is rows with their own listeners, rebuilt on every agent event —
  // only worth building while it is on screen (opening it renders it).
  if (notifPanel.hidden) return;
  panelNotifs = notifs;
  panelFresh = fresh;
  panelHandlers = handlers;

  notifFresh.hidden = fresh === 0;
  notifFresh.textContent = fresh > 99 ? '99+' : fresh;
  notifFresh.dataset.tip = `${fresh} new since you last looked`;
  const waiting = notifs.filter((n) => n.canRespond).length;
  notifSub.textContent = notifs.length
    ? `${notifs.length} event${notifs.length === 1 ? '' : 's'}`
      + (waiting ? ` · ${waiting} waiting on you` : '')
    : 'no events';
  notifClear.hidden = notifs.length === 0;

  notifPanelList.innerHTML = '';
  if (!notifs.length) {
    notifPanelList.appendChild(notifEmpty("You're all caught up",
      'Agents that finish or need input will show up here.'));
    return;
  }

  // Exited folds 'detach' in — both mean the pane is gone
  const FILTERS = [['all', 'All'], ['wait', 'Needs input'], ['done', 'Done'], ['exit', 'Exited']];
  const chips = elt('div', 'notif-filter');
  chips.setAttribute('role', 'group');
  chips.setAttribute('aria-label', 'Show');
  for (const [key, label] of FILTERS) {
    const chip = button('notif-chip' + (notifFilter === key ? ' on' : ''), label, null, () => {
      notifFilter = key;
      renderNotifPanel(panelNotifs, panelFresh, panelHandlers);
    });
    chip.setAttribute('aria-pressed', String(notifFilter === key));
    chips.appendChild(chip);
  }
  notifPanelList.appendChild(chips);

  const shown = notifs.filter((n) => notifFilter === 'all'
    || (notifFilter === 'exit' ? n.kind === 'exit' || n.kind === 'detach' : n.kind === notifFilter));
  if (!shown.length) {
    notifPanelList.appendChild(notifEmpty('Nothing here', 'No events of this kind.'));
    return;
  }

  for (const g of notifGroups(shown)) {
    const group = elt('section', 'notif-group');
    group.appendChild(elt('div', 'notif-group-label', g.label));
    for (const n of g.rows) group.appendChild(notifRow(n, handlers));
    notifPanelList.appendChild(group);
  }
}

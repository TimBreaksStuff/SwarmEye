/* ---- Notifications: the bell, the docked panel it opens, and the three
 * ways an agent event reaches you when you aren't looking at it (taskbar
 * flash, OS toast, spoken announcement) ----
 *
 * Split out of app.js. The *options* behind these — "Desktop notifications",
 * "Spoken notifications", the sound picker — belong to the Options popover and
 * are imported from features/settings; this module owns only what happens when
 * an event actually arrives. That is the one import between two features, and
 * it goes one way: settings never reaches back here (app.js hands it the two
 * things it needs through its own ctx), so there is no cycle to trip over.
 */

import { dragWidth } from '../../lib/dom.js';
import { Icons } from '../../lib/icons.js';
import { renderNotifBell, renderNotifPanel } from './notif-view.js';
import { Sounds } from '../sounds/sounds.js';
import { registerEscapable } from '../../lib/escape.js';

import { desktopNotifs, notifSpeech } from '../settings/settings.js';

export const notifPanelEl = document.getElementById('notif-panel');
const notifBtnEl = document.getElementById('notif-btn');
registerEscapable({ rank: 20, el: () => notifPanelEl, close: () => toggleNotifPanel(false) });

/* newest first: {paneId, agent, ws, kind, text, time, count} — restored from
 * the last run (agents outlive the app in tmux, so "what happened while it was
 * closed" is exactly when the history matters). Restored rows count as read. */
const notifs = (() => {
  try { return JSON.parse(localStorage.getItem('swarmeye.notifs')) || []; }
  catch { return []; }
})();
let notifUnread = 0;
// how many were unread when the panel last opened — its header badge
let notifFresh = 0;
const NOTIF_MAX = 50;

function persistNotifs() {
  try { localStorage.setItem('swarmeye.notifs', JSON.stringify(notifs)); } catch { /* full/blocked — history only */ }
}

/* Double-click the bell to mute — kills the OS toasts, the chime and the
 * spoken announcements without touching either option in the ⌨ popover, so the
 * settings you chose are still there when you unmute. The bell itself, the
 * panel and the taskbar flash stay: this silences what interrupts you, not
 * the history of what happened. */
export let notifMuted = localStorage.getItem('swarmeye.notifMuted') === '1';

/* set once by init() — what the row handlers need from app.js */
let ctx = null;

export const notifHandlers = {
  onClear() {
    notifs.length = 0;
    notifUnread = 0;
    notifFresh = 0;
    persistNotifs();
    renderNotifs();
  },
  onDismiss(n) {
    const i = notifs.indexOf(n);
    if (i >= 0) notifs.splice(i, 1);
    persistNotifs();
    renderNotifs();
  },
  async onOpen(paneId) {
    const pane = ctx.state.panes.get(paneId);
    if (!pane) { ctx.toast('this agent is gone', { error: true }); return; }
    ctx.showGrid();
    // not on screen: another workspace's — the overview has every one on screen
    if (!pane.el.isConnected) await ctx.selectWorkspace(pane.session.workspaceId);
    pane.focus();
  },
  onApprove(paneId, always) {
    const pane = ctx.state.panes.get(paneId);
    if (!pane) { ctx.toast('this agent is gone', { error: true }); return; }
    if (!pane.respondToPrompt('yes', always)) ctx.toast("couldn't read the prompt — open the pane", { error: true });
  },
  onDeny(paneId) {
    const pane = ctx.state.panes.get(paneId);
    if (!pane) { ctx.toast('this agent is gone', { error: true }); return; }
    if (!pane.respondToPrompt('no', false)) ctx.toast("couldn't read the prompt — open the pane", { error: true });
  },
};

/* The bell opens and closes the panel, a column beside the grid like Files
 * and Preview (all three can be open side by side). Opening it is looking:
 * the unread count moves from the bell to the panel's header and the bell
 * goes back to grey; while it stays open, new events are not unread. */
export function toggleNotifPanel(show) {
  notifPanelEl.hidden = !show;
  notifBtnEl.classList.toggle('active', show);
  notifBtnEl.setAttribute('aria-pressed', String(show));
  if (show) {
    notifFresh = notifUnread;
    notifUnread = 0;
  } else {
    notifFresh = 0;
  }
  renderNotifs(); // the list is only built while it is visible
}

/* dock badge: mirror of the bell's unread count, sent only when it changes.
 * Rides the existing 'notify' channel — a badge-only payload never flashes. */
let lastBadge = -1;

export function renderNotifs() {
  // a 'wait' row only earns its ✓/✕ while its agent still has a yes/no menu
  // up — the row itself is history and outlives the prompt behind it
  for (const n of notifs) {
    const pane = n.kind === 'wait' ? ctx.state.panes.get(n.paneId) : null;
    n.canRespond = !!(pane && pane.awaitingPrompt && pane.promptAnswerable);
    // the dot beside the workspace name, in the sidebar's colour for it
    n.wsColor = ctx.state.workspaces.find((w) => w.id === n.wsId)?.color || null;
  }
  if (notifUnread !== lastBadge) {
    lastBadge = notifUnread;
    window.swarm.notify({ badge: notifUnread });
  }
  // answerable prompts float to the top — the rows you can still act on;
  // stable sort keeps time order within each half, notifs itself stays put
  const ordered = [...notifs].sort((a, b) => (b.canRespond === true) - (a.canRespond === true));
  renderNotifBell(notifUnread);
  renderNotifPanel(ordered, notifFresh, notifHandlers);
}

export function pushNotif(pane, kind, text) {
  // the same event again on the same agent bumps a ×N on the newest row
  // instead of flooding the 50-row cap — a busy loop can 'finish its turn'
  // dozens of times an hour
  const top = notifs[0];
  if (top && top.paneId === pane.session.id && top.kind === kind && top.text === text) {
    top.count = (top.count || 1) + 1;
    top.time = Date.now();
  } else {
    notifs.unshift({
      paneId: pane.session.id,
      agent: pane.session.agentName,
      ws: pane.session.workspaceName,
      wsId: pane.session.workspaceId,
      kind,
      text,
      cmd: pane.initialCommandText,
      model: pane.modelLabel || null,
      mode: pane.modeSel.selectedOptions[0].textContent,
      createdAt: pane.session.createdAt || null,
      time: Date.now(),
      count: 1,
    });
    if (notifs.length > NOTIF_MAX) notifs.length = NOTIF_MAX;
  }
  if (notifPanelEl.hidden) notifUnread += 1; // a coalesced repeat is still news
  persistNotifs();
  renderNotifs();
}

/* Flash the taskbar/dock and — when the option is on — raise an OS
 * notification naming the agent and what it did. */
export function notifyOS(pane, text) {
  window.swarm.notify({
    title: `${pane.session.agentName} · ${pane.session.workspaceName}`,
    body: text,
    desktop: desktopNotifs && !notifMuted,
  });
}

/* A workspace name is a folder name, not a phrase, and it is the only free
 * text left in the announcement — so the two shapes that actually turn up get
 * fixed before it is read out: a sort prefix ("03 - SwarmEye" is said as "zero
 * three dash SwarmEye") and a camelCase run ("DisruptiveNegotiations" comes
 * out as one mangled word). Deliberately not a second speechClean: everything
 * else a folder can be called reads well enough as-is. */
function sayableName(name) {
  return String(name || '')
    .replace(/^\W*\d+\W+/, '') // leading "03 - ", "1. ", "04 -  "
    .replace(/([a-z\d])([A-Z])/g, '$1 $2') // DisruptiveNegotiations
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/* One fixed sentence: who finished, and where. Nothing waits for the agent's
 * closing message, so a finished turn is announced on the Stop that ended it
 * rather than a beat later. Kept short on purpose — "Agent … in workspace … is
 * finished" was 4.7 seconds of audio, five words of it carrying nothing, and a
 * busy swarm cuts one announcement off with the next. A session with no
 * workspace name says the agent alone. */
export function speakDone(pane) {
  if (!notifSpeech || notifMuted) return;
  const where = sayableName(pane.session.workspaceName);
  Sounds.speak(where
    ? `${pane.session.agentName} finished in ${where}`
    : `${pane.session.agentName} finished`);
}

function syncMuted() {
  notifBtnEl.classList.toggle('muted', notifMuted);
  notifBtnEl.dataset.tip = notifMuted
    ? 'Notifications muted — double-click to unmute'
    : 'Notifications — what your agents did (double-click to mute)';
}

export function init(context) {
  ctx = context;

  const closeBtn = document.getElementById('notif-panel-close');
  Icons.set(closeBtn, 'close');
  closeBtn.addEventListener('click', () => toggleNotifPanel(false));
  document.getElementById('notif-panel-clear').addEventListener('click', () => notifHandlers.onClear());

  /* drag the panel's left edge to resize it — same handle as the preview dock,
   * width remembered across restarts */
  dragWidth(document.getElementById('notif-panel-resizer'), notifPanelEl,
    { key: 'swarmeye.notifPanelWidth', min: 300 });

  notifBtnEl.addEventListener('click', () => toggleNotifPanel(notifPanelEl.hidden));

  notifBtnEl.addEventListener('dblclick', (e) => {
    e.stopPropagation();
    notifMuted = !notifMuted;
    localStorage.setItem('swarmeye.notifMuted', notifMuted ? '1' : '0');
    syncMuted(); // the two clicks that got us here toggled the panel twice — back where it was
  });

  syncMuted();
  renderNotifs();
}

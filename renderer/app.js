/* App state + wiring. The grid shows only the selected workspace's agents;
 * agents in other workspaces keep running hidden.
 *
 * This file owns `state`, the grid and the two repaint verbs (syncGrid,
 * syncChrome), and hands them to each area's init(). Everything an area does
 * lives in its own folder under features/; boot.js is the entry. */

import { GridController } from './features/grid/grid.js';
import { renderWorkspaces, updateAgentCap } from './features/rail/topbar.js';
import { Launcher } from './features/launcher/launcher.js';
import { Preview } from './features/preview/preview.js';
import { Explorer } from './features/explorer/explorer.js';
import * as Catalog from './features/models/catalog.js';
import './features/local/local.js'; // the local-endpoint row wires itself on load
import './features/openai/openai.js'; // and the OpenAI key row beside it
import './features/harness/harness.js'; // and the Codex/Grok/Kiro/Cursor CLI rows under that
import './features/telegram/telegram.js'; // the Telegram bridge row, likewise
import { toast } from './lib/toast.js';

import {
  init as initWorkspaces,
  selectWorkspace,
  removeWorkspace,
  renameWorkspace,
  setWorkspaceColor,
  reorderWorkspaces,
  cycleWorkspace,
} from './features/workspaces/workspaces.js';
import { init as initShortcuts } from './features/shortcuts/shortcuts.js';

/* Wired by being loaded: the hover tooltip's delegated listeners. Exports
 * nothing. */
import './lib/tooltip.js';

import {
  init as initSettings,
  applyConfig as applySettingsConfig,
  kbdHelpBtn,
  // live bindings: settings owns these values and reassigns them, and every
  // read below sees the current one
  maxAgents,
} from './features/settings/settings.js';

import {
  init as initNotifications,
  notifHandlers,
} from './features/notifications/notifications.js';

import {
  init as initOrchestrator,
  restore as restoreLeads,
  hiddenIds as crewHidden,
  paintCrew,
} from './features/orchestrator/orchestrator.js';

import {
  init as initOverview,
  isOn as isOverview,
  toggle as toggleOverview,
  panesInOrder as overviewPanes,
  paint as paintOverview,
  launchTarget as overviewLaunchTarget,
  pickWorkspace,
  LAYOUT_KEY as OVERVIEW_LAYOUT,
} from './features/overview/overview.js';

import { init as initUpdate } from './features/update/update.js';
import { init as initViews, showGrid } from './features/views/views.js';
import { init as initReclaim, syncRendererReclaim } from './features/grid/reclaim.js';
import { init as initLifecycle, mountPane } from './features/pane/lifecycle.js';
import {
  init as initLaunch, addAgent, spawnAgents, newAgentShortcut, cloneActiveAgent,
} from './features/addagent/launch.js';
import { init as initHealth, syncReattachButton } from './features/health/health.js';
import { init as initAddAgentMenu } from './features/addagent/addagent.js';
import { init as initUsage } from './features/usage/usage-live.js';

const grid = new GridController(document.getElementById('grid'));
const gridWrapEl = document.getElementById('grid-wrap');
const emptyState = document.getElementById('empty-state');
const addAgentBtn = document.getElementById('add-agent'); // Ctrl+N's menus hang off it
Launcher.init(emptyState, emptyState.querySelector('.big'), emptyState.querySelector('.empty-hint'),
  (n, settings) => spawnAgents(n, settings), () => kbdHelpBtn.click());
const state = {
  workspaces: [],
  workspaceColors: [], // the palette, main's (main/wscolors.js) — over config:get
  selectedWorkspaceId: null,
  panes: new Map(), // sessionId -> Pane (all workspaces)
  lastFocused: null,
  git: {}, // workspaceId -> {branch, dirty}
};

initViews({ grid, gridWrapEl });
initReclaim({ state, grid });
initLaunch({ state, liveAgentCount });

/* main.js's SWARMEYE_TEST dump used to read `state` and `grid` off the global
 * scope; both are module-locals. It asks through this instead. */
window.__swarmTestState = () => ({
  total: state.panes.size,
  visible: grid.panes.length,
  selectedWs: state.selectedWorkspaceId,
  overview: isOverview(),
  names: [...state.panes.values()].map((p) => p.session.agentName),
  status: [...state.panes.values()].map((p) => p.status),
});

function panesForWs(wsId) {
  return [...state.panes.values()].filter((p) => p.session.workspaceId === wsId);
}

/* state.panes keeps exited panes around (closed only by an explicit ✕ click,
 * so their output stays reviewable) — main's own session cap forgets them the
 * instant the pty exits (sessions.js _handleExit), so counting raw pane size
 * here drifts high and can wedge the cap forever. Mirror main: don't count
 * exited panes as occupying a slot. */
function liveAgentCount() {
  let n = 0;
  for (const p of state.panes.values()) if (!p.exited) n += 1;
  return n;
}

/* status flips arrive per pane per hook event — with many busy agents that
 * is several calls a second, each rebuilding the pills/counter DOM. Coalesce
 * to at most one real rebuild per animation frame. */
let chromeQueued = false;
function syncChrome() {
  if (chromeQueued) return;
  chromeQueued = true;
  requestAnimationFrame(() => {
    chromeQueued = false;
    syncChromeNow();
  });
}

function syncChromeNow() {
  // a worker mounts through mountPane, which knows nothing about crews and puts
  // it straight in the grid — and its lead only records it a beat later. This
  // is the first beat after that, so it is where the slot is reclaimed.
  const hiddenCrew = crewHidden();
  if (grid.panes.some((p) => hiddenCrew.has(p.session.id))) syncGrid();
  else paintCrew(); // statuses in the crew select stay live on this beat too
  const counts = {};
  for (const pane of state.panes.values()) {
    const id = pane.session.workspaceId;
    counts[id] = counts[id] || { n: 0, attn: false, panes: [] };
    counts[id].n += 1;
    counts[id].panes.push(pane); // the rail's fold-out agent rows
    if (pane.status === 'attention') counts[id].attn = true;
  }
  // the overview highlights its own rail row instead of a workspace
  renderWorkspaces(state.workspaces, isOverview() ? null : state.selectedWorkspaceId, counts, {
    onSelect: (id) => { showGrid(); selectWorkspace(id); }, // a pill always means "show me the grid"
    onOpenAgent: notifHandlers.onOpen, // a fold-out agent row focuses its pane

    onRemove: removeWorkspace,
    onReorder: reorderWorkspaces,
    onRename: renameWorkspace,
    onSetColor: setWorkspaceColor,
    colors: state.workspaceColors,
    // the rail menu's count chips. Outside the overview a launch lands in the
    // selected workspace, so switch to the right-clicked one first and await
    // it; the overview already shows every workspace, so it stays up.
    onAddAgents: async (id, n) => {
      showGrid();
      if (!isOverview()) await selectWorkspace(id);
      spawnAgents(n, undefined, id);
    },
    // same switch-first rule: the dock shows the selected workspace's server
    onPreview: async (id) => {
      showGrid();
      await selectWorkspace(id);
      Preview.open();
    },
  });
  paintOverview();
  updateAgentCap(liveAgentCount(), maxAgents);
  emptyState.style.display = grid.panes.length ? 'none' : '';
  Launcher.sync({
    // the id, not a boolean: the card's Scope field offers this workspace's
    // own folders (renderer/features/scope/scope.js). The overview hands the
    // whole list too, for the card's Workspace field.
    workspace: state.selectedWorkspaceId,
    ...overviewLaunchTarget(),
    free: Math.max(0, maxAgents - liveAgentCount()),
  });
  syncReattachButton();
}

function syncGrid() {
  // a lead agent and its workers share one cell (features/orchestrator): the
  // members that aren't showing keep running unmounted, like the panes of an
  // unselected workspace. Filtered here rather than in panesForWs, which every
  // "all the agents in this workspace" caller — killing a workspace, above all
  // — must keep seeing whole.
  // The overview shows every workspace's, under a layout key of its own.
  const hidden = crewHidden();
  const shown = isOverview() ? overviewPanes() : panesForWs(state.selectedWorkspaceId);
  grid.setPanes(shown.filter((p) => !hidden.has(p.session.id)),
    isOverview() ? OVERVIEW_LAYOUT : state.selectedWorkspaceId);
  paintCrew();
  if (state.lastFocused && !grid.panes.includes(state.lastFocused)) state.lastFocused = null;
  syncRendererReclaim();
  requestAnimationFrame(() => grid.panes.forEach((p) => p.refit()));
}




initNotifications({
  state,
  toast,
  showGrid,
  selectWorkspace,
});

initSettings({
  state,
  grid,
  gridWrapEl,
  toast,
  syncChrome,
});

// the lead agent's plan file, its workers, and the reports that go back to it
initOrchestrator({ state, toast, syncGrid });

// the panes' callbacks and main's session events (data, exit, hook state, git)
initLifecycle({ state, grid, syncChrome });

initUsage();

initWorkspaces({
  state,
  grid,
  syncGrid,
  syncChrome,
  panesForWs,
});

initShortcuts({
  state,
  grid,
  showGrid,
  toggleOverview: () => toggleOverview(),
  selectWorkspace,
  cycleWorkspace,
  newAgentShortcut,
  cloneActiveAgent,
});

initHealth({ state, syncChrome });

initUpdate({ toast, openOptions: () => kbdHelpBtn.click() });

initAddAgentMenu({
  toast,
  addAgent,
  // the workspace the orchestrator works in: asked for in the
  // overview, the selected one otherwise. Null = nothing to work in (toasted
  // here, or the picker was dismissed).
  async selectedWorkspace() {
    if (!isOverview() && !state.selectedWorkspaceId) toast('add and select a workspace first');
    const id = isOverview() ? await pickWorkspace() : state.selectedWorkspaceId;
    return state.workspaces.find((w) => w.id === id) || null;
  },
});

initOverview({
  state,
  syncGrid,
  syncChrome,
  showGrid,
});

(async function boot() {
  const cfg = await window.swarm.getConfig();
  Catalog.installFromConfig(cfg); // every non-Claude catalog into the model selects
  state.workspaces = cfg.workspaces || [];
  state.workspaceColors = cfg.workspaceColors || [];
  state.selectedWorkspaceId = cfg.selectedWorkspaceId || null;
  applySettingsConfig(cfg); // the options main owns: cap, skip-permissions, worktrees
  Preview.init({ getWorkspaceId: () => state.selectedWorkspaceId });
  Explorer.init({
    getWorkspaceId: () => state.selectedWorkspaceId,
    getWorkspaceName: (id) => state.workspaces.find((w) => w.id === id)?.name,
  });
  syncChrome();

  // reattach agents that survived the last app run (tmux)
  const { sessions, probeFailed } = await window.swarm.listSessions();
  for (const session of sessions) mountPane(session);
  if (sessions.length) toast(`reattached ${sessions.length} running agent${sessions.length > 1 ? 's' : ''}`);
  // lead agents whose panes came back keep watching their plan file; the rest
  // are dropped. After the mount loop, because that is what it checks against.
  restoreLeads();

  if (probeFailed) toast('could not reach tmux — surviving agents will reattach on the next launch', { error: true });
})().catch((err) => {
  // a rejected invoke mid-boot (one bad session, a slow main) must not leave
  // the app with no panes and no explanation
  console.error('[boot]', err);
  try { toast('startup hit an error — some agents may not have reattached', { error: true }); } catch { /* toast not ready */ }
});

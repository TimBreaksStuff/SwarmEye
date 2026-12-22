/* renderer/features/addagent/launch.js — starting agents: + Agent, Ctrl+N
 * (newAgentShortcut), Ctrl+M (cloneActiveAgent) and the empty workspace's
 * launch card (spawnAgents), which all end in addAgent; and startPrompted, for
 * an agent that starts on a prompt of its own (the orchestrator's lead and
 * workers, Telegram's /new). app.js hands over the state and the agent count
 * in init(). */

import { toast } from '../../lib/toast.js';
import * as Catalog from '../models/catalog.js';
import { isBare, launchRefusal } from '../models/grammar.js';
import { openModelMenu } from '../models/model-menu.js';
import { openProviderMenu } from '../models/provider-menu.js';
import { maxAgents } from '../settings/settings.js';
import {
  armPrompt, init as initInject, INJECT_FALLBACK_MS, noteManualLaunch, startManualSession,
} from './inject.js';
import { isOn as isOverview, pickWorkspace } from '../overview/overview.js';
import { focusedPane } from '../shortcuts/shortcuts.js';
import { mountPane } from '../pane/lifecycle.js';
import { showGrid } from '../views/views.js';

let ctx = null; // { state, liveAgentCount }
export function init(context) {
  ctx = context;
  initInject(context);
}

/* Resolves an effort pick to what the `--effort` launch flag can carry:
 * 'default' (or nothing) falls back to the Options "Default effort", and only
 * the five named levels qualify — ultracode/auto have no flag spelling and are
 * still typed as a `/effort` command after start (inject.js). */
const EFFORT_FLAG_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'];
function effortFlagValue(pick) {
  const effective = pick && pick !== 'default'
    ? pick
    : (localStorage.getItem('swarmeye.defaultEffort') || 'default');
  return EFFORT_FLAG_LEVELS.includes(effective) ? effective : undefined;
}

const addAgentBtn = () => document.getElementById('add-agent'); // Ctrl+N's menus hang off it

// refPane/direction (from a pane's → / ↓ button) position the new agent
// relative to an existing one — see GridController.insertSplit.
// keepView: the caller is showing a full view (the map) and wants to stay
// there, so leave the grid hidden and don't hand keyboard focus to a terminal
// nobody can see.
// launch: the empty-workspace card's picks for this one launch — model here,
// the rest handed to startManualSession (see manualLaunchOpts).
// workspaceId: where it starts, when the caller knows. Otherwise a split lands
// beside its parent, the overview asks (features/overview/), and everything
// else lands in the selected workspace.
export async function addAgent({ refPane, direction, role, keepView, launch, claudeOnly, scope, workspaceId } = {}) {
  let wsId = workspaceId || (refPane && refPane.session.workspaceId)
    || (!isOverview() && ctx.state.selectedWorkspaceId);
  if (!wsId && !isOverview()) {
    toast('add and select a workspace first');
    return;
  }
  if (ctx.liveAgentCount() >= maxAgents) {
    toast(`limit of ${maxAgents} sessions reached`, { error: true });
    return;
  }
  if (!wsId) wsId = await pickWorkspace();
  if (!wsId) return; // the picker was dismissed, or there is no workspace (it toasted)
  // the Options default, applied as a --model launch flag so it can't bleed
  // into Claude's own saved default (a typed `/model` would save as one).
  // A role brings its own model (main/sessions.js ROLES) — sending the default
  // as well would override it, so a picked role means "let the role decide".
  let defaultModel = launch ? launch.model : localStorage.getItem('swarmeye.defaultModel');
  // an explicit "Claude" provider pick must not inherit an OpenRouter
  // Options default — that menu's whole point is choosing the provider
  if (claudeOnly && isBare(defaultModel)) defaultModel = null;
  // ... unless the caller knows the exact model rather than a default: a copy
  // of a running agent (Ctrl+M) carries both its role and the model it was
  // really on, which is the role's only when the agent never moved off it
  const roleDecides = role && !(launch && launch.model);
  const modelArg = !roleDecides && defaultModel && defaultModel !== 'default' ? defaultModel : undefined;
  // effort costs no startup turn as a launch flag, so unlike the typed-command
  // era every agent — + Agent and Ctrl+N included — gets the Options default
  const effortArg = effortFlagValue(launch ? launch.effort : undefined);
  // the folder this agent may edit inside — from the launch card's Scope
  // field, or the + Agent menu's folder picker. Main refuses the launch
  // rather than dropping a boundary it cannot honour.
  const scopeArg = scope || (launch && launch.scope) || undefined;
  const res = await window.swarm.createSession(wsId, 100, 30, modelArg, role, effortArg, scopeArg);
  if (!res.ok) {
    toast(res.reason === 'cap' ? `limit of ${maxAgents} sessions reached`
      : launchRefusal(res.reason) || 'could not start session: ' + res.reason, { error: true });
    return;
  }
  if (launch) noteManualLaunch(res.session.id, launch);
  if (!keepView) showGrid();
  const pane = mountPane(res.session, { refPane, direction });
  // not for OpenRouter models: main drops --effort there, so the chip would lie
  if (effortArg && !isBare(modelArg)) pane.setEffort(effortArg); // launched via --effort, so no confirmation line for the buffer scan to catch
  if (!keepView) pane.focus();
  // once per launch, not per agent — keepView is false for the first one only
  if (scopeArg && !keepView) toast(`scoped to ${scopeArg.label} — edits outside it are denied`);
  setTimeout(() => startManualSession(res.session.id), INJECT_FALLBACK_MS);
  return pane;
}

/* An agent that starts on a prompt of its own: the orchestrator's lead and its
 * workers, Telegram's /new. Same launch flags as addAgent, then inject.js types
 * the prompt once the startup steps are done. No toast, no focus, no view
 * change — the caller reports the outcome its own way. There is no queue: at
 * the agent cap main refuses, and the caller is told why.
 *
 * Resolves to { pane } or { reason } — 'cap', or main's launch refusal. */
export async function startPrompted({ workspaceId, text, model, role, effort, focus = false,
  startMode = localStorage.getItem('swarmeye.defaultStartMode') || 'default' }) {
  // a role brings its own model tier, so an unset model lets the role decide
  const modelArg = model && model !== 'default' ? model : undefined;
  const effortArg = effortFlagValue(effort);
  const res = await window.swarm.createSession(workspaceId, 100, 30, modelArg, role || undefined, effortArg);
  if (!res.ok) return { reason: res.reason };
  const pane = mountPane(res.session);
  // not for OpenRouter models: main drops --effort there, so the chip would lie
  if (effortArg && !isBare(modelArg)) pane.setEffort(effortArg);
  armPrompt(res.session.id, { text, startMode, effort, focus, model: modelArg });
  pane.syncInitialCommandHeader(); // the prompt is known now
  return { pane };
}

/* Ctrl+N. With an OpenRouter catalog installed the shortcut asks which
 * provider first — unless Options → "New agent shortcut" (or the menu's own
 * remember checkbox, which writes the same setting) already answered. Without
 * a catalog, or without a workspace to spawn into, it stays a straight
 * addAgent — which owns the missing-workspace toast. */
export function newAgentShortcut() {
  const pick = (provider) => {
    // an OpenRouter pick goes on to the same catalog menu the + Agent entry
    // uses, riding the one-launch `launch` channel; Claude keeps the plain path
    if (provider === 'openrouter') openModelMenu(addAgentBtn(), (model) => addAgent({
      launch: { model, effort: 'default', focus: null, startMode: localStorage.getItem('swarmeye.defaultStartMode') || 'default' },
    }));
    else addAgent({ claudeOnly: true });
  };
  if (!Catalog.hasAny() || !ctx.state.selectedWorkspaceId) return addAgent();
  const pref = localStorage.getItem('swarmeye.newAgentProvider') || 'ask';
  if (pref === 'ask') openProviderMenu(addAgentBtn(), pick);
  else pick(pref);
}

/* Ctrl+M: a copy of the agent you are looking at rather than a new one
 * off the Options defaults — its model (harness prefix and all, so an opencode
 * agent begets an opencode agent), its effort, its role and the permission mode
 * its pane is currently showing. The source is the focused pane when that pane
 * belongs to the selected workspace, else the newest live agent there; with
 * nothing to copy it falls back to the plain new-agent shortcut.
 *
 * A bare harness (clean, opencode, pi) has no permission mode to carry —
 * startManualSession skips mode steering for those, as it does for every other
 * launch. */
export function cloneActiveAgent() {
  // in the overview every workspace is "here", and the copy starts beside its source
  const here = (p) => p && !p.exited && (isOverview() || p.session.workspaceId === ctx.state.selectedWorkspaceId);
  let src = focusedPane();
  if (!here(src)) {
    src = null;
    for (const p of ctx.state.panes.values()) {
      if (here(p) && (!src || (p.session.createdAt || 0) >= (src.session.createdAt || 0))) src = p;
    }
  }
  if (!src) return newAgentShortcut();
  addAgent({
    role: src.session.role,
    workspaceId: src.session.workspaceId,
    launch: {
      model: src.session.model, effort: src.effortLabel || 'default', focus: null,
      startMode: src.modeSel.value || 'default',
    },
  });
}

/* the empty workspace's launch card. Sequential, so main's session cap sees
 * each one and a refusal stops the run; only the first takes focus. The
 * workspace is the card's own pick (its Workspace field in the overview) or
 * the rail menu's tile. */
export async function spawnAgents(n, launch, workspaceId = launch && launch.workspaceId) {
  for (let i = 0; i < n; i++) {
    const pane = await addAgent({ keepView: i > 0, launch, workspaceId });
    if (!pane) return; // cap reached or spawn failed — addAgent has toasted
  }
}

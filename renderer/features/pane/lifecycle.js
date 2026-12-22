/* renderer/features/pane/lifecycle.js — what happens to an agent's pane
 * between its session being created and its ✕: mounting it into the grid,
 * the handlers every Pane calls back into, output that arrives before its
 * pane exists, reconnecting a detached one, and the session events main
 * sends (data, exit, hook state, git).
 *
 * app.js owns the state and the grid and hands them over in init(); the
 * verbs of the other areas (the launch sequence, notifications, orchestrator)
 * are imported directly. */

import { Pane } from './index.js';
import { Preview } from '../preview/preview.js';
import { Sounds } from '../sounds/sounds.js';
import { toast } from '../../lib/toast.js';
import { maxAgents, notifSound } from '../settings/settings.js';
import { notifMuted, notifyOS, pushNotif, renderNotifs, speakDone } from '../notifications/notifications.js';
import { forgetSession, isStartingUp, noteAgentTurn, noteSessionStarted, promptOf } from '../addagent/inject.js';
import { isCrewWorker, onWorkerDone } from '../orchestrator/orchestrator.js';
import { isOn as isOverview, onFocus as overviewFocus } from '../overview/overview.js';
import { isShortcut } from '../shortcuts/shortcuts.js';
import { killSessionChecked } from '../workspaces/workspaces.js';
import { syncRendererReclaim } from '../grid/reclaim.js';
import { addAgent } from '../addagent/launch.js';

let ctx = null; // { state, grid, syncChrome }

// pty output that arrives before its pane exists
const pendingOutput = new Map();

/* Every pane reads its workspace's git entry (main/git.js) — unless it has a
 * worktree of its own, which is polled under its session id and is the branch
 * the agent is actually on. */
function gitFor(session) {
  return ctx.state.git['wt:' + session.id] || ctx.state.git[session.workspaceId];
}

export const paneHandlers = {
  getPaneInitialPrompt: promptOf,
  onClose(pane) {
    /* A detached pane's agent is still running in tmux and closing the pane
     * has always left it there, so it is the one case that stays untouched.
     * Everything else goes through main: a live agent to kill, and — for a
     * pane that already exited — nothing to kill but a worktree to land
     * (main/worktree.js), which kill() does on the way out. */
    if (!pane.exited || !pane.detached) killSessionChecked(pane.session.id);
    if (ctx.state.lastFocused === pane) ctx.state.lastFocused = null;
    ctx.state.panes.delete(pane.session.id);
    ctx.grid.remove(pane);
    ctx.syncChrome();
  },
  onMaximize(pane) {
    ctx.grid.toggleMax(pane);
  },
  onResize(pane, cols, rows) {
    window.swarm.resizeSession(pane.session.id, cols, rows);
  },
  onRename(pane, name) {
    window.swarm.renameSession(pane.session.id, name);
    ctx.syncChrome();
  },
  setLastCommand(pane, cmd) {
    window.swarm.setLastCommand(pane.session.id, cmd);
  },
  onFocus(pane) {
    // also un-focus the previous holder here: panes in non-selected workspaces
    // are detached from the DOM, so pane.js's querySelectorAll('.pane.focused')
    // sweeps can't reach them — a stale .focused left there makes the
    // "user is watching this pane" checks swallow that pane's notifications
    if (ctx.state.lastFocused && ctx.state.lastFocused !== pane) {
      ctx.state.lastFocused.el.classList.remove('focused');
    }
    ctx.state.lastFocused = pane;
    overviewFocus(pane); // in the overview the docks follow the focused pane
  },
  onShortcut: isShortcut,
  onSplit(pane, direction) {
    // a role is inherited by the split, so splitting a reviewer gives you a
    // second one
    addAgent({ refPane: pane, direction, role: pane.session.role });
  },
  onStatusChange(pane, status) {
    if (status === 'done') {
      // whatever it just built is on screen in the dock — refresh it
      Preview.onAgentDone(pane.session.workspaceId);
      // fired on every Stop hook, watched or not — a worker's end must not
      // ride on the attention path, which flagAttention suppresses while the
      // user is looking at the pane (and skips when attention is already set)
      const watching = pane.el.isConnected && pane.el.classList.contains('focused') && document.hasFocus();
      if (!watching && !isCrewWorker(pane.session.id)) {
        notifyOS(pane, 'finished its turn'); // taskbar flash + OS toast; the bell below carries the detail
        pushNotif(pane, 'done', 'finished its turn');
        if (!notifMuted) Sounds.play(notifSound);
        speakDone(pane); // "Agent X in workspace Y is finished"
      }
      // a Stop that lands before the prompt is in (or before its turn has
      // started) belongs to a startup injection, not to the prompt. A lead's
      // worker is done with its job here and its pane goes; anything else
      // stays open.
      if (!isStartingUp(pane.session.id) && onWorkerDone(pane)) paneHandlers.onClose(pane);
    } else if (status === 'attention') {
      // the pane's status text says why (hook-driven): 'done' = turn finished
      // (already handled by the dedicated 'done' status above — a later bell
      // must not repeat it, and neither must a second OS toast), anything else
      // = blocked on the user; empty = bell/heuristic fallback
      const reason = pane.statusText;
      if (reason !== 'done' && !isCrewWorker(pane.session.id)) {
        notifyOS(pane, reason || 'needs attention');
        pushNotif(pane, 'wait', reason || 'needs attention');
        if (!notifMuted && notifSound !== 'none') Sounds.play('alert'); // distinct from the done chime
      } else if (reason === 'done') {
        window.swarm.notify({}); // flash only — 'done' announces itself above
      }
    } else if (status === 'prompt') {
      // a yes/no menu appeared or went away — the bell's ✓/✕ (and the swarm
      // view's, via renderNotifs) follow the pane's
      renderNotifs();
    }
    ctx.syncChrome(); // keep workspace pill badges current
  },
  async onRestart(pane, { resume, model, scope }) {
    // a detached pane's agent is still running — reconnect, don't respawn
    if (pane.detached) {
      if (await reattachPane(pane)) {
        pane.focus();
        toast('reconnected to ' + pane.session.agentName);
      } else {
        toast('agent is gone — ↻ now restarts it', { error: true });
      }
      ctx.syncChrome();
      return false;
    }
    const s = pane.session;
    const res = await window.swarm.restartSession({
      workspaceId: s.workspaceId,
      workspaceName: s.workspaceName,
      agentName: s.agentName,
      cwd: s.cwd,
      cols: pane.term.cols,
      rows: pane.term.rows,
      resume,
      role: s.role,
      // only set by the pane's right-sizing offer; a plain restart comes back
      // on whatever tier it was launched with — s.model, which main persists
      // for exactly that (and, for an OpenRouter pick, so its env prefix can
      // be rebuilt).
      model: model || s.model,
      // the folder it was confined to, handed back the way the role is: the
      // deny rules live in the launch, not in the conversation being resumed.
      // The pane's scope picker passes a different one instead (null lifts it)
      scope: scope === undefined ? s.scope : scope || undefined,
      // a clean agent's conversation is keyed by the session id it ran under —
      // this is what lets its restart-with-resume continue it (main verifies)
      oldId: s.id,
    });
    if (!res.ok) {
      toast(res.reason === 'cap' ? `limit of ${maxAgents} sessions reached` : 'could not restart: ' + res.reason, { error: true });
      return false;
    }
    if (resume && !res.resumed) toast('no previous conversation in this folder — started fresh');
    if (model) toast(`${s.agentName} restarted on ${model}`);
    if (scope !== undefined) {
      toast(scope ? `${s.agentName} scoped to ${scope.label} — edits outside it are denied`
        : `${s.agentName} unscoped — may edit the whole workspace`);
    }
    const fresh = new Pane(res.session, paneHandlers);
    ctx.state.panes.delete(s.id);
    ctx.state.panes.set(res.session.id, fresh);
    ctx.grid.replace(pane, fresh);
    if (ctx.state.lastFocused === pane) ctx.state.lastFocused = fresh;
    flushPending(fresh);
    ctx.syncChrome();
    requestAnimationFrame(() => {
      fresh.refit();
      fresh.focus();
    });
    return fresh;
  },
};

/* Reconnect the attach client of a detached pane (same session id, so data
 * keeps flowing into the same terminal). False = the agent is really gone. */
export async function reattachPane(pane) {
  const res = await window.swarm.reattachSession(pane.session.id, pane.term.cols, pane.term.rows);
  if (res.ok) {
    pane.markReattached();
    return true;
  }
  pane.markExited(pane.exitCode == null ? '?' : pane.exitCode, false);
  return false;
}

function flushPending(pane) {
  const buffered = pendingOutput.get(pane.session.id);
  if (buffered) {
    pane.write(buffered.data);
    clearTimeout(buffered.timer);
    pendingOutput.delete(pane.session.id);
  }
}

export function mountPane(session, { refPane, direction } = {}) {
  const pane = new Pane(session, paneHandlers);
  pane.setGit(gitFor(session));
  ctx.state.panes.set(session.id, pane);
  if (isOverview() || session.workspaceId === ctx.state.selectedWorkspaceId) {
    if (refPane) ctx.grid.insertSplit(pane, refPane, direction);
    else ctx.grid.add(pane);
    requestAnimationFrame(() => pane.refit());
  }
  flushPending(pane);
  syncRendererReclaim(); // an agent started in a workspace you're not watching
  ctx.syncChrome();
  return pane;
}

export function init(context) {
  ctx = context;
  window.swarm.onSessionData(({ id, data }) => {
    const pane = ctx.state.panes.get(id);
    if (pane) {
      pane.write(data);
    } else {
      // don't hoard output for sessions whose pane never materializes: keep
      // only the newest 200KB, and drop the entry 30s after the *last* chunk
      // (one timer per entry — a timer armed by an early chunk must not throw
      // away output that arrived just before it fired)
      const entry = pendingOutput.get(id) || { data: '', timer: null };
      entry.data = (entry.data + data).slice(-200000);
      clearTimeout(entry.timer);
      entry.timer = setTimeout(() => pendingOutput.delete(id), 30000);
      pendingOutput.set(id, entry);
    }
  });

  window.swarm.onSessionExit(({ id, exitCode, detached, close }) => {
    const pane = ctx.state.panes.get(id);
    if (pane) {
      pane.markExited(exitCode, detached);
      // a lead's worker is reported to its lead, not to the bell (isCrewWorker)
      if (isCrewWorker(id)) { /* silent: the lead speaks for its crew */ }
      else if (detached) pushNotif(pane, 'detach', 'detached — agent still running, ↻ reconnects');
      else pushNotif(pane, 'exit', `exited (${exitCode})`);
      // a /exit sent from Telegram: nobody is here to click ✕, so this is that
      // click — the exited pane's close, which lands its worktree
      if (close) paneHandlers.onClose(pane);
      else ctx.syncChrome();
    }
    pendingOutput.delete(id);
    forgetSession(id);
  });

  // precise agent state from Claude Code hooks (working / waiting / done)
  window.swarm.onSessionState((payload) => {
    const pane = ctx.state.panes.get(payload.id);
    if (pane) pane.applyHookEvent(payload);
    // the prompt's own turn has begun — from here a Stop is its end. Every
    // event but Stop (and SessionStart, which precedes the prompt) says the
    // agent is live on the prompt we just sent it.
    if (['UserPromptSubmit', 'PreToolUse', 'Notification'].includes(payload.event)) noteAgentTurn(payload.id);
    // SessionStart = claude's CLI is up — the readiness signal for injecting
    // active skills (every session) and a prompted agent's prompt (see
    // tryInjectPrompt's and tryInjectSkills's own fallback timers too, for
    // sessions whose hooks never fire)
    if (payload.event === 'SessionStart') noteSessionStarted(payload.id);
  });

  window.swarm.onGitUpdate((info) => {
    ctx.state.git = info || {};
    for (const pane of ctx.state.panes.values()) pane.setGit(gitFor(pane.session));
  });

  /* What became of a closed agent's worktree (main/worktree.js). A merge that
   * landed is worth one line; a branch that had to be kept is worth naming,
   * because nothing else will mention it again. */
  window.swarm.onWorktreeNotice((res) => {
    if (!res) return;
    if (res.state === 'merged') {
      toast(`merged ${res.branch} into ${res.base} (${res.commits} commit${res.commits === 1 ? '' : 's'})`);
    } else if (res.state === 'kept') {
      const why = res.reason === 'moved' ? `${res.base} is not checked out any more`
        : res.reason === 'unreachable' ? 'the shell could not be reached'
          : res.reason === 'commit' ? 'its last changes could not be committed and are still in its worktree'
            : res.reason === 'detached' ? 'its last commits are on no branch and are still in its worktree'
              : res.reason === 'base' ? `${res.base} does not exist any more`
                : res.reason === 'merging' ? 'you have an unfinished merge in this workspace'
                  : 'the merge did not apply cleanly';
      toast(`kept branch ${res.branch} — ${why}`, { error: true });
    }
  });

  /* a file dropped outside a terminal must not navigate the window away —
   * panes handle their own drops; everywhere else the drop is swallowed */
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => e.preventDefault());

  /* re-measure terminals once the custom mono font is ready — cell metrics
   * taken against the fallback font are slightly off, which can leave the
   * last row half-clipped under the pane border */
  document.fonts.ready.then(() => {
    for (const p of ctx.state.panes.values()) {
      const s = p.term.options.fontSize;
      p.term.options.fontSize = s + 1;
      p.term.options.fontSize = s;
      p.refit();
    }
  });
}

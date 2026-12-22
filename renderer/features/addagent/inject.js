/* renderer/features/addagent/inject.js — what a just-created agent is
 * typed before it works: active skills, the starting permission mode, the
 * typed-only effort levels, /focus, and — for an agent started on a prompt —
 * that prompt. In an order that keeps those startup turns' Stop hooks from
 * being read as the end of the prompt's own turn.
 *
 * The launch verbs (launch.js) start sequences here; the pane lifecycle
 * reports the session events that drive them (noteSessionStarted,
 * noteAgentTurn, forgetSession). */

import { isBare } from '../models/grammar.js';
import { Skills } from '../skills/skills.js';

let ctx = null; // { state }
export function init(context) { ctx = context; }

const pendingPrompts = new Map(); // sessionId -> {text, startMode, effort, focus, model, injected}
const prompts = new Map(); // sessionId -> the prompt it was started on, for the pane header
const skillInjectAttempted = new Set(); // sessionId — every new session gets one attempt, prompted or manual
// sessionId — its prompt has been submitted but its own turn hasn't started
// yet. Every startup injection (an active skill's /command, /effort, /focus)
// is a real turn of its own, so it fires a Stop hook; without this gate the
// first of those Stops reads as the prompt's turn ending — an orchestrator
// worker would be reported done and closed before its text was even typed.
const awaitingPromptTurn = new Set();
const manualStartRun = new Set(); // sessionId — manually-added agents run their startup sequence (skills, then default mode) once
const manualLaunchOpts = new Map(); // sessionId -> the empty-workspace card's picks for this launch, read once by startManualSession
const sessionStarted = new Set(); // sessionId — its SessionStart hook has arrived, i.e. claude's CLI is really up
const INJECT_SETTLE_MS = 500; // grace after SessionStart for the mode footer to draw
export const INJECT_FALLBACK_MS = 5000; // covers sessions whose hooks never fire
export const SUBMIT_DELAY_MS = 150; // gap before Enter so it lands as its own keystroke, not part of a pasted chunk
const COMMAND_SETTLE_MS = 600; // grace for the "/model"/"/effort"/"/focus" confirmation line to print before the prompt follows
const DEFAULT_MODE_TRIES = 3; // Shift+Tab laps allowed before giving up on the Options default mode
const DEFAULT_MODE_RETRY_MS = 1500; // gap between those laps — also the window autoAcceptDialogs needs to clear a blocking dialog
const CLAUDE_READY_TIMEOUT_MS = 90000; // how long the mode cycler waits for a SessionStart before cycling blind (hookless sessions)
// uninterrupted idle that counts as "the startup turns are over" — longer than
// hooks/'s 3s state sweep, which is what actually delivers those events when
// fs.watch misses a write (the state dir is written from the WSL side)
const INJECT_QUIET_MS = 4000;
const INJECT_QUIET_MAX_MS = 90000; // ... but a wedged startup turn must not hold a prompt forever
const INJECT_POLL_MS = 200;

/* Waits for the turns started by the startup injections to finish. Typing an
 * active skill's `/command` (or `/effort`, or `/focus`) is a real turn that
 * ends in a Stop hook — send the agent's actual prompt while one is still
 * running and that Stop lands *after* the prompt is in, where it reads as the
 * prompt's own turn ending and an orchestrator worker is closed mid-work.
 * Waiting the injections out is what keeps the two apart. */
async function waitForInjectionsToSettle(pane) {
  const deadline = Date.now() + INJECT_QUIET_MAX_MS;
  let quietSince = Date.now();
  while (Date.now() < deadline) {
    if (pane.exited) return;
    if (pane.working) quietSince = Date.now();
    else if (Date.now() - quietSince >= INJECT_QUIET_MS) return;
    await new Promise((r) => setTimeout(r, INJECT_POLL_MS));
  }
}

/* Types `/<id>` for every skill marked "active" in the Skills screen, right
 * when a brand-new agent starts — prompted or the plain + Agent button
 * alike — so it's invoked from turn one instead of waiting on the
 * model to notice it's relevant on its own. Idempotent per session: whichever
 * trigger (SessionStart hook or the fallback timer) fires first wins.
 *
 * Several skills go in as one `/a /b /c` message rather than one message
 * each: claude expands a leading skill plus up to five more stacked after it
 * (2.1.199+), so six active skills cost one turn instead of six. Expansion
 * stops at the first token that isn't an inline skill, and everything from
 * there on is read as argument text — so a `context: fork` skill ends the run
 * and is sent on a line of its own instead of silently swallowing whatever
 * followed it.
 *
 * Returns how many messages it typed — each is a turn the caller may have to
 * wait out before sending a prompt of its own. */
const SKILL_STACK_MAX = 6; // claude expands the first skill plus five more
async function tryInjectSkills(sessionId) {
  if (skillInjectAttempted.has(sessionId)) return 0;
  const pane = ctx.state.panes.get(sessionId);
  if (!pane || pane.exited) return 0;
  // a bare harness (clean, opencode, pi) has no SwarmEye skill system — a
  // typed /skill command would just be submitted to the model as a prompt
  if (isBare(pane.session.model)) return 0;
  skillInjectAttempted.add(sessionId);
  const active = typeof Skills !== 'undefined' ? await Skills.getActiveSkills() : [];
  // a workspace-local skill only exists for agents running in that folder
  const forHere = active.filter((s) => !s.workspaceId || s.workspaceId === pane.session.workspaceId);
  const runs = [];
  for (const skill of forHere) {
    const open = runs[runs.length - 1];
    const stackable = open && !open.fork && !skill.fork && open.commands.length < SKILL_STACK_MAX;
    if (stackable) open.commands.push('/' + skill.command);
    else runs.push({ fork: !!skill.fork, commands: ['/' + skill.command] });
  }
  for (const run of runs) {
    window.swarm.writeSession(sessionId, run.commands.join(' '));
    await new Promise((r) => setTimeout(r, SUBMIT_DELAY_MS));
    window.swarm.writeSession(sessionId, '\r');
    await new Promise((r) => setTimeout(r, COMMAND_SETTLE_MS));
  }
  return runs.length;
}

/* Set a starting permission mode and keep at it. One attempt is not enough:
 * setMode steers by reading claude's footer, which may not have drawn yet, and
 * the very first use of auto mode on a machine lands on the bypass-permissions
 * warning that swallows the keys — the gap between laps is when the pane's own
 * autoAcceptDialogs clears it. Both launch paths (manual and prompted agents) go
 * through here; the prompted path used to try once, which is why a worker in a
 * wave would now and then come up in manual mode while its siblings didn't. */
async function applyStartMode(pane, startMode) {
  for (let attempt = 0; attempt < DEFAULT_MODE_TRIES; attempt++) {
    if (pane.exited) return false;
    // only the final lap may complain — the earlier ones are expected to fail
    // on a CLI that is still drawing its first screen
    if (await pane.setMode(startMode, { quiet: attempt < DEFAULT_MODE_TRIES - 1 })) return true;
    await new Promise((r) => setTimeout(r, DEFAULT_MODE_RETRY_MS));
  }
  return false;
}

/* The startup sequence of a manually-added agent (+ Agent / Ctrl+N):
 * active skills first, then the "Default agent permissions" Options setting —
 * strictly in that order, and never twice. The two used to be scheduled as two
 * independent timers, which is why an Options default of "auto" so often
 * didn't take: Shift+Tab landing while a `/skill` command is half-typed is
 * eaten by claude's command autocomplete instead of cycling the mode. Prompted
 * sessions run the same two steps from tryInjectPrompt, so they are skipped
 * here rather than cycled twice.
 *
 * The mode step waits for the session's SessionStart hook before it starts
 * cycling: on a cold WSL a claude can take the better part of a minute to
 * come up, and Shift+Tab pressed into a terminal it isn't reading yet is
 * simply buffered — the whole 4-press lap arrives at once later and cycles
 * back to where it began. Typed text (the skills above) survives that wait
 * fine, so only the cycling is gated. Sessions whose hooks never fire cycle
 * blind after CLAUDE_READY_TIMEOUT_MS rather than never.
 *
 * setMode is then still retried: it steers by reading claude's footer, which
 * may not have drawn yet, and the very first use of auto mode on a machine
 * lands on the bypass-permissions warning that swallows the keys — the gap
 * between laps is when the pane's own autoAcceptDialogs clears it.
 *
 * An agent launched from the empty-workspace card also carries that card's
 * effort and focus picks (manualLaunchOpts), typed after the mode is settled
 * the same way tryInjectPrompt does it for a prompted one. + Agent and Ctrl+N are
 * deliberately unchanged: they still apply the model and the permission mode
 * only, so a plain agent costs no extra startup turns. */
export async function startManualSession(sessionId) {
  if (manualStartRun.has(sessionId) || pendingPrompts.has(sessionId)) return;
  const pane = ctx.state.panes.get(sessionId);
  if (!pane || pane.exited) return;
  // a clean agent takes no start steering at all: no permission footer to
  // set, no /effort or /focus commands — its y/n gate and --yolo (the
  // skip-permissions option) are the whole permission model
  if (isBare(pane.session.model)) return;
  manualStartRun.add(sessionId);
  await tryInjectSkills(sessionId);
  const launch = manualLaunchOpts.get(sessionId);
  const startMode = launch ? launch.startMode : (localStorage.getItem('swarmeye.defaultStartMode') || 'default');
  // named levels already went in as a --effort launch flag (addAgent) —
  // only ultracode/auto, which the flag can't express, are typed here
  const effort = launch && (launch.effort === 'ultracode' || launch.effort === 'auto')
    && !isBare(launch.model) ? launch.effort : null;
  const wantFocus = launch ? launch.focus : null;
  if (startMode === 'default' && !effort && wantFocus === null) return;
  for (let waited = 0; !sessionStarted.has(sessionId) && waited < CLAUDE_READY_TIMEOUT_MS; waited += 500) {
    if (pane.exited) return;
    await new Promise((r) => setTimeout(r, 500));
  }
  if (startMode !== 'default') await applyStartMode(pane, startMode);
  if (effort) {
    if (pane.exited) return;
    pane.setEffort(effort); // the buffer scan catches it too, but only while the confirmation is still on screen
    await typeCommand(sessionId, '/effort ' + effort);
  }
  // `/focus` is a toggle and claude doesn't always start with it off, so send
  // it only when the footer disagrees — that turns it on when wanted and off
  // when claude carried it over from a previous session
  if (wantFocus !== null && !pane.exited && wantFocus !== pane.detectFocus()) {
    await typeCommand(sessionId, '/focus');
  }
}

/* one slash command into a live session: the text, then Enter as its own
 * keystroke, then a beat for claude's confirmation line to print */
async function typeCommand(sessionId, text) {
  window.swarm.writeSession(sessionId, text);
  await new Promise((r) => setTimeout(r, SUBMIT_DELAY_MS));
  window.swarm.writeSession(sessionId, '\r');
  await new Promise((r) => setTimeout(r, COMMAND_SETTLE_MS));
}

/* delivers the prompt through the same safe channel as normal keyboard
 * input (ptys.write) — never the shell command line, which can't safely
 * embed arbitrary text. Fires once: SessionStart or the fallback timer,
 * whichever comes first (`injected` is claimed synchronously).
 * Text and Enter are written as separate, distinctly-timed writes: a single
 * write of `text + '\r'` lands as one chunk that Claude's input box can
 * treat as a paste with an embedded newline (text fills the box but never
 * submits) instead of a real Enter keystroke. */
export async function tryInjectPrompt(sessionId) {
  const entry = pendingPrompts.get(sessionId);
  if (!entry || entry.injected) return;
  const pane = ctx.state.panes.get(sessionId);
  if (!pane || pane.exited) { pendingPrompts.delete(sessionId); return; }
  entry.injected = true;
  // the 5s fallback can fire before claude's CLI is even up (cold WSL) —
  // typing skills and the prompt into a terminal it isn't reading yet lands
  // everything as one buffered chunk once it wakes. Wait for SessionStart the
  // same way startManualSession does; hookless sessions fall through after
  // the same timeout instead of never.
  for (let waited = 0; !sessionStarted.has(sessionId) && waited < CLAUDE_READY_TIMEOUT_MS; waited += 500) {
    if (pane.exited) { pendingPrompts.delete(sessionId); return; }
    await new Promise((r) => setTimeout(r, 500));
  }
  let typedCommands = await tryInjectSkills(sessionId); // active skills before anything prompt-specific
  // a bare harness (clean, opencode, pi) has no permission footer to steer
  // and no /focus — the clean agent's gate answers to the keyboard or --yolo,
  // and the other two own their permissions entirely
  const cleanAgent = isBare(entry.model);
  // set the starting permission mode before the prompt lands, so the first
  // tool call in e.g. bypass mode isn't blocked on a manual approval
  if (entry.startMode !== 'default' && !cleanAgent) await applyStartMode(pane, entry.startMode);
  // a clean agent's "auto" is its /yolo gate — without this a worker sits
  // blocked on the first y/n prompt with nobody at the keyboard
  else if (cleanAgent && entry.startMode === 'bypass') await pane.pickMode('bypass');
  // model is applied as a --model launch flag in startPrompted, not here — a
  // typed `/model` saves as the user's default for every later agent
  // the five named levels went in as a --effort launch flag (startPrompted) —
  // only ultracode/auto, which the flag can't express, are typed here
  // ...but not into an OpenRouter agent: the two typed levels drive
  // Anthropic thinking modes its upstream would reject with a 400
  if ((entry.effort === 'ultracode' || entry.effort === 'auto') && !isBare(entry.model)) {
    pane.setEffort(entry.effort); // the buffer scan catches it too, but only while the confirmation is still on screen
    await typeCommand(sessionId, '/effort ' + entry.effort);
    typedCommands++;
  }
  // `/focus` is a toggle, and claude doesn't always start with it off — so
  // send it only when the footer disagrees with what the launch asked for:
  // that both turns it on when wanted and off when claude carried it over
  // from a previous session
  if (!cleanAgent && !!entry.focus !== pane.detectFocus()) {
    await typeCommand(sessionId, '/focus');
    typedCommands++;
  }
  // let those turns finish before the prompt goes in, so their Stop hooks
  // can't be mistaken for the end of the prompt's own turn (nothing typed =
  // nothing to wait for, and the prompt goes in immediately)
  if (typedCommands) await waitForInjectionsToSettle(pane);
  if (pane.exited) { pendingPrompts.delete(sessionId); return; }
  // armed before the text goes in and cleared by the first hook event of the
  // prompt's own turn — until then every Stop belongs to a startup injection
  awaitingPromptTurn.add(sessionId);
  window.swarm.writeSession(sessionId, entry.text);
  await new Promise((r) => setTimeout(r, SUBMIT_DELAY_MS));
  window.swarm.writeSession(sessionId, '\r');
  pendingPrompts.delete(sessionId);
}

/* startPrompted's half: this session owes a prompt, typed after the same
 * startup steps a manual agent gets. SessionStart starts it; the fallback
 * timer covers a session whose hooks never fire. */
export function armPrompt(sessionId, { text, startMode, effort, focus, model }) {
  pendingPrompts.set(sessionId, { text, startMode, effort, focus, model, injected: false });
  prompts.set(sessionId, text);
  setTimeout(() => tryInjectPrompt(sessionId), INJECT_FALLBACK_MS);
}

/* the prompt this session was started on, for its header; null for a manual one */
export function promptOf(sessionId) {
  return prompts.get(sessionId) || null;
}

/* ---- the launch sequence, as verbs ----
 *
 * The sets and maps at the top are this module's bookkeeping for what a
 * just-created session still owes: skills to inject, a prompt to type, a mode
 * to settle, a turn to begin. None is exported — when another file reached
 * into them by hand, neither owned the sequence and either could leave it
 * half-torn-down. The pane lifecycle reports the session events, because it is
 * where they arrive; it says what happened, not which container to poke. */

/* An agent's session ended. Everything this module was still waiting on for it
 * goes at once — a partial forget leaves a dead session id in a set that gates
 * the *next* one. */
export function forgetSession(sessionId) {
  pendingPrompts.delete(sessionId);
  prompts.delete(sessionId);
  awaitingPromptTurn.delete(sessionId);
  skillInjectAttempted.delete(sessionId);
  manualStartRun.delete(sessionId);
  manualLaunchOpts.delete(sessionId);
  sessionStarted.delete(sessionId);
}

/* The empty-workspace card's picks for this one launch. Read once, by
 * startManualSession, after the mode has settled. */
export function noteManualLaunch(sessionId, launch) {
  manualLaunchOpts.set(sessionId, launch);
}

/* SessionStart: claude's CLI is up and reading keys. Whichever startup
 * sequence this session is owed begins here — the timers inside
 * tryInjectPrompt and tryInjectSkills are the fallback for sessions whose
 * hooks never fire at all. */
export function noteSessionStarted(sessionId) {
  sessionStarted.add(sessionId);
  if (pendingPrompts.has(sessionId)) {
    // tryInjectPrompt injects the skills itself first — scheduling both here
    // would type the prompt into the middle of a half-entered /command
    setTimeout(() => tryInjectPrompt(sessionId), INJECT_SETTLE_MS);
  } else {
    setTimeout(() => startManualSession(sessionId), INJECT_SETTLE_MS);
  }
}

/* Any hook event that is not Stop or SessionStart: the agent is live on the
 * prompt we sent it, so that prompt's own turn has begun and the next Stop is
 * its end rather than the end of an injection. */
export function noteAgentTurn(sessionId) {
  awaitingPromptTurn.delete(sessionId);
}

/* Is this session still being started up rather than working? A Stop that
 * lands while it is belongs to an injection, not to the prompt. */
export function isStartingUp(sessionId) {
  return pendingPrompts.has(sessionId) || awaitingPromptTurn.has(sessionId);
}

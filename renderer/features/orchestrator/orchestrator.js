/* The orchestrator: a lead agent that plans, workers that execute.
 *
 * A real agent in a pane that reads the repo, decides what the work is, and
 * hands each piece to a worker on whatever model workers are worth. The lead
 * stays live and is told how each worker went, so it can start a second wave
 * or call the job done.
 *
 * Nothing here is a new kind of agent. The lead and every worker start through
 * startPrompted (features/addagent/launch.js), so the agent cap, the launch
 * sequence and the OpenRouter billing rules all apply unchanged. A worker is
 * closed once its prompt's turn ends; the lead keeps its pane. The only new
 * mechanism is the plan file, which main/orchestrator.js watches and consumes
 * — see its header for why a file and not a socket.
 *
 * This file runs a job once its lead is up: the leads, their waves, the
 * reports back, and the crew shown in the lead's grid cell. The card that
 * launches a lead is card.js. */

/* The mode/model/effort tables come from pane-const.js, not from the Pane
 * class. One array for every picker, which is why an OpenRouter catalog
 * pushed into it shows up in all of them — and reading it off the class meant
 * importing the class, which imports openrouter.js, which imports this file. That cycle is what left `Pane` in
 * the temporal dead zone while this module built its selects. */
import { MODELS } from '../pane/pane-const.js';

import { elt } from '../../lib/dom.js';
import { isBare, launchRefusal, slugOf } from '../models/grammar.js';
import { openModelMenu } from '../models/model-menu.js';
import { pending } from '../update/update.js';

import { startPrompted } from '../addagent/launch.js';
import { SUBMIT_DELAY_MS } from '../addagent/inject.js';

export const PLAN = '.swarmeye/plan.json'; // what the brief tells the lead to write
// ...and however many waves it writes, one job gets this many workers in total
export const MAX_WORKERS = 12;
const LEADS_KEY = 'swarmeye.leads';

// how long a finished worker's closing summary is waited for before its report
// goes in without one — it is read from the transcript a beat after the Stop
const SUMMARY_WAIT_MS = 12000;
const SUMMARY_POLL_MS = 500;
// a report is never typed into a lead that is mid-turn; this is how often the
// queue re-checks, and how long it settles after sending one
const IDLE_POLL_MS = 500;
const AFTER_SEND_MS = 1200;
// worker text and summary are quoted back to the lead — enough to recognise
// the job and read the outcome, not the whole transcript (every agent pays
// for its own context on every turn)
const QUOTE_TEXT = 120;
const QUOTE_SUMMARY = 400;

let ctx = null;   // { state, toast, syncGrid } — from app.js

/* One entry per live lead. `workers` is the set of worker session ids still
 * on their prompt, `queue` the reports waiting for the lead to finish its
 * turn. The durable half (workspace, worker model, workers, crew) is mirrored
 * into localStorage so a renderer reload doesn't orphan a running swarm — a
 * renderer-only convenience that costs no IPC. */
const leads = new Map(); // leadSessionId -> { workspaceId, workerModel, workers:Set, crew:[], shown, queue:[], flushing }

// worker session id -> its settled closing summary, while a report waits for it
const summaries = new Map();

function save() {
  const out = {};
  for (const [id, lead] of leads) {
    out[id] = {
      workspaceId: lead.workspaceId,
      workerModel: lead.workerModel,
      workers: [...lead.workers],
      crew: lead.crew,
      shown: lead.shown,
    };
  }
  localStorage.setItem(LEADS_KEY, JSON.stringify(out));
}

/* What a model value is called in prose — the brief and the chip both say it.
 * 'default' is the account's own model, and naming it "default" in a sentence
 * the lead reads would be nonsense. */
export function modelLabel(model) {
  if (!model || model === 'default') return 'the account default model';
  return slugOf(model) || model;
}

/* ── leads ────────────────────────────────────────────────────────────── */

export async function register(sessionId, { workspaceId, workerModel, workers, crew, shown }) {
  // One plan file per workspace, so one lead at a time may own it — two of them
  // watching the same `.swarmeye/plan.json` is a race, and the wave lands in
  // whichever crew won it (seen for real: a leftover lead swallowed the wave a
  // new one had just written, which then waited forever for reports it never
  // got). The newest lead takes the file; the older one keeps its pane, its
  // crew and its dropdown, and simply stops delegating.
  for (const [otherId, other] of leads) {
    if (otherId === sessionId || other.workspaceId !== workspaceId) continue;
    window.swarm.unwatchPlan(otherId);
    ctx.toast(`${paneName(otherId)} has handed this workspace's plan file to the new lead`);
  }
  leads.set(sessionId, {
    workspaceId,
    workerModel,
    // a reload keeps only the workers whose panes came back (restore() runs
    // after the reattach loop)
    workers: new Set((workers || []).filter((id) => ctx.state.panes.has(id))),
    // every worker this lead ever started, in order, as {sessionId, text} —
    // `workers` drains as they finish, this doesn't, because a finished worker
    // that kept its pane stays in the dropdown so its output is reviewable
    crew: (crew || []).filter((c) => c && c.sessionId),
    shown: shown || sessionId, // which member owns the lead's one grid slot
    pending: 0, // finished workers whose report is still waiting for a summary
    queue: [],
    flushing: false,
  });
  save();
  const res = await window.swarm.watchPlan(sessionId, workspaceId);
  if (!res || !res.ok) {
    ctx.toast('could not watch the lead’s plan file — its workers won’t start', { error: true });
    leads.delete(sessionId);
    save();
    return;
  }
  attachChip(sessionId);
  ctx.syncGrid(); // this lead's crew shares one cell from here on
}

/* A dead lead writes no more waves — but its pane sticks around until someone
 * clicks ✕, and so must its crew dropdown, or ten workers would pop into the
 * grid as their own cells the moment the lead's agent quits. The entry itself
 * is dropped by hiddenIds() once the pane is really gone. */
function forget(sessionId) {
  if (!leads.has(sessionId)) return;
  window.swarm.unwatchPlan(sessionId);
  if (ctx.state.panes.has(sessionId)) return;
  leads.delete(sessionId);
  save();
}

/* A renderer reload leaves the agents running (they live in tmux) — so the
 * leads are picked back up from localStorage once the panes are mounted, and
 * any whose pane didn't come back is dropped. Called from app.js's boot, after
 * the reattach loop. */
export function restore() {
  let stored;
  try {
    stored = JSON.parse(localStorage.getItem(LEADS_KEY) || '{}');
  } catch {
    stored = {};
  }
  for (const [sessionId, lead] of Object.entries(stored)) {
    if (!ctx.state.panes.has(sessionId)) continue;
    register(sessionId, lead);
  }
  save(); // whatever didn't come back is now gone
}

/* ── the wave ─────────────────────────────────────────────────────────── */

/* One plan file, consumed by main. Every row starts a worker on the worker
 * model right away. There is no queue: once main refuses at the agent cap, the
 * rest of the wave is reported back unstarted and the lead can write it again
 * once workers have finished. */
async function onPlan({ sessionId, items, reason }) {
  const lead = leads.get(sessionId);
  if (!lead) return; // a wave from a lead we no longer track
  if (reason) {
    report(sessionId, `your plan file could not be read (${reason}) — write ${PLAN} again`);
    return;
  }
  // A lead can decide its workers achieved nothing and delegate the same job
  // again — on 2026-08-13 one did it three times over, because the reports it
  // was reading were the workers' skill preamble rather than their result. The
  // report is fixed (main/hooks/usage.js settleSummary); this is the backstop, and it
  // is a refusal the lead is told about rather than a silent drop.
  const left = Math.max(0, MAX_WORKERS - lead.crew.length);
  if (!left) {
    ctx.toast(`${paneName(sessionId)} has started ${lead.crew.length} workers — further waves refused`);
    report(sessionId, `that wave was refused: this job has already had ${lead.crew.length} workers, which is the limit`
      + ' — finish it with what they produced, or tell me what is still missing rather than starting more');
    return;
  }
  const rows = items.slice(0, left);
  let started = 0;
  let refusal = '';
  for (const row of rows) {
    const out = await startPrompted({ text: row.text, workspaceId: lead.workspaceId, model: lead.workerModel, role: row.role });
    if (!out.pane) { refusal = out.reason; break; } // the cap refuses every row after this one too
    lead.workers.add(out.pane.session.id);
    lead.crew.push({ sessionId: out.pane.session.id, text: row.text });
    started++;
  }
  save();
  ctx.syncGrid(); // the new workers share the lead's cell from the start
  const name = paneName(sessionId);
  ctx.toast(started
    ? `${name} started ${started} worker${started > 1 ? 's' : ''}`
    : `${name} wrote a plan nothing could be started from`, { error: !started });
  if (refusal) {
    const why = refusal === 'cap' ? 'the agent limit is reached' : launchRefusal(refusal) || refusal;
    report(sessionId, `${rows.length - started} of those ${rows.length} rows were not started — ${why};`
      + ' write the plan again with them once some workers have finished');
  } else if (items.length > left) {
    report(sessionId, `only the first ${left} of those ${items.length} rows were started`
      + ` — this job's limit is ${MAX_WORKERS} workers in total`);
  }
}

function paneName(sessionId) {
  const pane = ctx.state.panes.get(sessionId);
  return pane ? pane.session.agentName : 'the lead';
}

const quote = (text) => {
  const t = String(text || '');
  return t.slice(0, QUOTE_TEXT) + (t.length > QUOTE_TEXT ? '…' : '');
};

/* A pane's prompt turn ended (pane/lifecycle.js, on a Stop that is not a
 * startup injection's). Returns whether it was a worker — the caller then
 * closes it; anything else falls straight through. */
export function onWorkerDone(pane) {
  const id = pane.session.id;
  for (const [sessionId, lead] of leads) {
    if (!lead.workers.has(id)) continue;
    lead.workers.delete(id);
    // a worker whose summary is still being waited for has left `workers` but
    // has not been reported yet — without counting those, two workers ending
    // together are each told they were the last one
    lead.pending++;
    save();
    const member = lead.crew.find((m) => m.sessionId === id);
    const log = pane.getBufferText(); // read now: the caller closes the pane next
    waitForSummary(id).then((summary) => {
      lead.pending--;
      const outcome = summary || lastSaid(log) || 'finished, and said nothing at the end';
      report(sessionId, `worker finished — "${quote(member && member.text)}" — ${outcome.slice(0, QUOTE_SUMMARY)}`
        + (lead.workers.size || lead.pending ? '' : ' (that was the last one still running)'));
    });
    return true;
  }
  return false;
}

/* A worker's agent exited before its turn ended. Nothing restarts it, and the
 * lead is waiting for a report that would never come — so it is told. */
function onWorkerExit(id, exitCode) {
  for (const [sessionId, lead] of leads) {
    if (!lead.workers.has(id)) continue;
    lead.workers.delete(id);
    save();
    const member = lead.crew.find((m) => m.sessionId === id);
    report(sessionId, `worker exited (${exitCode}) before finishing — "${quote(member && member.text)}" — nothing was reported for it`
      + (lead.workers.size || lead.pending ? '' : ' (nothing of yours is running now)'));
    return;
  }
}

/* The closing summary is read out of the transcript, and a worker is closed
 * the moment it finishes, usually before that read lands — so the last thing
 * it printed stands in. Claude Code marks its own text with ●/⏺ and wraps the
 * rest of the block in two-space continuations, which is the same shape the
 * transcript colouring keys on. A bare harness prints no marker
 * and simply has no fallback. */
function lastSaid(log) {
  const lines = String(log || '').split('\n');
  let at = -1;
  for (let i = lines.length - 1; i >= 0; i--) if (/^[●⏺]\s/.test(lines[i])) { at = i; break; }
  if (at === -1) return '';
  const block = [lines[at].replace(/^[●⏺]\s+/, '')];
  for (let i = at + 1; i < lines.length && /^ {2}\S/.test(lines[i]); i++) block.push(lines[i].trim());
  return block.join(' ').trim();
}

/* The closing summary is read from the transcript a beat after the Stop that
 * ended the worker's turn, and arrives as a settled hook event (main/hooks/usage.js
 * settleSummary) — so the report waits a little for it rather than always
 * saying "no summary". */
function waitForSummary(id) {
  summaries.set(id, '');
  return new Promise((resolve) => {
    let waited = 0;
    const tick = () => {
      const summary = summaries.get(id);
      if (summary || waited >= SUMMARY_WAIT_MS) { summaries.delete(id); resolve(summary || ''); return; }
      waited += SUMMARY_POLL_MS;
      setTimeout(tick, SUMMARY_POLL_MS);
    };
    tick();
  });
}

/* Reports are typed into the lead the same way inject.js types a prompt —
 * through ptys.write, never a command line. Two rules matter: never
 * while the lead is mid-turn (the text would land in a box it is about to
 * clear), and never one message per worker when three finished together. */
function report(sessionId, line) {
  const lead = leads.get(sessionId);
  if (!lead) return;
  lead.queue.push(line);
  flush(sessionId);
}

async function flush(sessionId) {
  const lead = leads.get(sessionId);
  if (!lead || lead.flushing) return;
  lead.flushing = true;
  try {
    while (lead.queue.length) {
      const pane = ctx.state.panes.get(sessionId);
      if (!pane || pane.exited) { lead.queue = []; return; }
      if (pane.working) { await sleep(IDLE_POLL_MS); continue; }
      const text = '[SwarmEye] ' + lead.queue.splice(0).join(' [SwarmEye] ');
      window.swarm.writeSession(sessionId, text);
      await sleep(SUBMIT_DELAY_MS);
      window.swarm.writeSession(sessionId, '\r');
      await sleep(AFTER_SEND_MS);
    }
  } finally {
    lead.flushing = false;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ── the crew: one grid slot for a lead and its workers ───────────────── */

/* A lead and every worker it started share a single cell. The other members
 * are running the whole time — they are simply not mounted, exactly as the
 * panes of an unselected workspace aren't — and a select in the header of
 * whichever one is showing swaps between them. Nothing else changes: the agent
 * cap still sees every worker. A member lasts until its pane is gone. */
function crewOf(lead) {
  return lead.crew.map((m) => m.sessionId).filter((id) => ctx.state.panes.has(id));
}

function membersOf(leadId, lead) {
  const members = [leadId, ...crewOf(lead)];
  if (!members.includes(lead.shown)) lead.shown = leadId; // whatever was showing has been closed
  return members;
}

/* What the switcher lists: the lead, then every worker that still has a pane. */
function crewRows(leadId, lead) {
  return [{ id: leadId, label: memberLabel(leadId, true) },
    ...crewOf(lead).map((id) => ({ id, label: memberLabel(id, false) }))];
}

/* Is this pane one of a lead's workers? A worker's turns are the lead's
 * business, not the user's: it is started by an agent rather than by a person,
 * its result is typed into its lead as a report, and a swarm of eight of them
 * ringing the bell, speaking, and filling the notification list buries whatever
 * the user was actually watching. So every notification path asks this first —
 * the lead itself still notifies for the whole crew. */
export function isCrewWorker(sessionId) {
  if (!leads.size) return false; // the common case: no lead anywhere
  for (const [leadId, lead] of leads) {
    if (sessionId === leadId) return false; // a lead notifies like any agent
    if (lead.crew.some((m) => m.sessionId === sessionId)) return true;
  }
  return false;
}

/* Every crew member that isn't the one showing — app.js keeps these out of the
 * grid and nothing else. Also where a lead whose pane has been closed for good
 * is dropped, since this runs on every regrid. */
export function hiddenIds() {
  const out = new Set();
  if (!leads.size) return out; // the common case: no lead anywhere, nothing to walk
  for (const [leadId, lead] of leads) {
    if (!ctx.state.panes.has(leadId)) { leads.delete(leadId); save(); continue; }
    for (const id of membersOf(leadId, lead)) if (id !== lead.shown) out.add(id);
  }
  return out;
}

function memberLabel(sessionId, isLead) {
  const pane = ctx.state.panes.get(sessionId);
  if (!pane) return sessionId;
  // the lead is the row on screen most of the time, and the chip is as wide as
  // its label — its own status dot already says idle/working/needs you, so the
  // name alone is enough. Workers keep their state: theirs is the one thing the
  // switcher can say about a pane that isn't mounted.
  return isLead ? pane.session.agentName : `${pane.session.agentName} · working`;
}

/* One select per lead, moved into the header of whichever member is showing —
 * a DOM move, so there is never a second copy to keep in step. Called from
 * syncGrid, which is also the beat statuses land on, so the options are rebuilt
 * only when their text or the selection actually changed. */
export function paintCrew() {
  for (const [leadId, lead] of leads) {
    membersOf(leadId, lead); // keeps `shown` on a member that still has a pane
    const rows = crewRows(leadId, lead);
    if (rows.length < 2) { // a lead that has delegated nothing needs no switcher
      if (lead.tabs) { lead.tabs.remove(); lead.tabs = null; lead.sig = null; }
      continue;
    }
    const pane = ctx.state.panes.get(lead.shown);
    if (!pane) continue;
    if (!lead.tabs) {
      const sel = elt('select', 'pane-crew');
      sel.dataset.tip = 'This lead and its workers share this slot — pick which one to look at';
      sel.addEventListener('change', () => {
        const live = leads.get(leadId);
        // a member closed since the options were built must not be adopted
        if (!live || !ctx.state.panes.has(sel.value)) { sel.value = live ? live.shown : sel.value; return; }
        live.shown = sel.value;
        save();
        ctx.syncGrid();
      });
      // the header sits under app.js's document-level shortcuts
      sel.addEventListener('keydown', (e) => { if (e.key !== 'Escape') e.stopPropagation(); });
      lead.tabs = sel;
    }
    const sig = rows.map((r) => r.label).join('|') + '>' + lead.shown;
    if (sig !== lead.sig) {
      lead.sig = sig;
      lead.tabs.textContent = '';
      for (const row of rows) {
        const opt = document.createElement('option');
        opt.value = row.id;
        opt.textContent = row.label;
        lead.tabs.appendChild(opt);
      }
      lead.tabs.value = lead.shown;
    }
    // at the head of the header, right after the avatar: the switcher is
    // how a lead's workers are reached at all, so it sits where the eye lands
    // rather than at the end of the chip row
    const header = pane.el.querySelector('.pane-header');
    if (header && lead.tabs.parentNode !== header) {
      header.insertBefore(lead.tabs, header.querySelector('.pane-name'));
    }
  }
}

/* ── the lead pane's workers chip ─────────────────────────────────────── */

/* Appended to the pane header from outside rather than built into Pane: only
 * a lead has one, and pane.js is the most contended file in the renderer. */
function attachChip(sessionId) {
  const lead = leads.get(sessionId);
  const pane = ctx.state.panes.get(sessionId);
  if (!lead || !pane) return;
  const header = pane.el.querySelector('.pane-header');
  if (!header) return;
  let chip = header.querySelector('.pane-workers');
  if (!chip) {
    chip = elt('span', 'pane-workers');
    chip.addEventListener('click', () => {
      // the Claude tiers ride in as `extra` so one menu covers both providers,
      // exactly as the pane's own model chip does it
      const tiers = MODELS.filter(([v]) => v !== 'default' && !isBare(v));
      openModelMenu(chip, (model) => {
        const live = leads.get(sessionId);
        if (!live) return;
        live.workerModel = model;
        save();
        attachChip(sessionId);
        ctx.toast('workers started from now on run on ' + modelLabel(model));
      }, { extra: tiers });
    });
    header.appendChild(chip);
  }
  chip.textContent = 'workers: ' + modelLabel(lead.workerModel);
  chip.dataset.tip = 'Model this lead’s next workers run on — click to change it';
}

/* ── wiring ───────────────────────────────────────────────────────────── */

export function init(next) {
  ctx = next;
  window.swarm.onOrchestratorPlan(onPlan);
  // a lead's pane going away ends its watch, a worker's is reported to its
  // lead — no app.js line needed, the exit event reaches every subscriber
  window.swarm.onSessionExit(({ id, detached, exitCode }) => {
    if (detached) return;
    forget(id);
    onWorkerExit(id, exitCode);
  });
  // only a settled read carries this turn's text (main/hooks/usage.js settleSummary)
  window.swarm.onSessionState(({ id, summary, settled }) => {
    if (summary && settled && summaries.has(id)) summaries.set(id, summary);
  });
}

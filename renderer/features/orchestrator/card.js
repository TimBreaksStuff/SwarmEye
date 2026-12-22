/* renderer/features/orchestrator/card.js — the Orchestrator card: the
 * request, the lead and worker models, and the brief the lead is launched
 * with. Launching hands the lead to orchestrator.js (register), which runs
 * the job from there. A popover built here, appended to <body>. */

import { MODELS } from '../pane/pane-const.js';
import { elt } from '../../lib/dom.js';
import { modHeld } from '../../lib/keys.js';
import { Resizable } from '../../lib/resizable.js';
import { registerEscapable } from '../../lib/escape.js';
import { canPickHarness, launchRefusal, withHarness } from '../models/grammar.js';
import { HARNESSES, harnessPrefix, setHarnessPrefix } from '../models/model-menu.js';
import { startPrompted } from '../addagent/launch.js';
import { MAX_WORKERS, PLAN, modelLabel, register } from './orchestrator.js';

const MAX_ROWS = 8; // per wave — main/orchestrator.js enforces the same cap
const REQUEST_MAX = 4000;
const SIZE_KEY = 'swarmeye.orchSize';

let roles = []; // [{key, label}] — the role menu the lead may pick from

const pop = elt('div');
pop.id = 'orch-pop';
pop.hidden = true;

const box = elt('div', 'orch-box');
const head = elt('div', 'orch-head');
const titleEl = elt('div', 'kbd-title', 'Orchestrator');
const closeBtn = elt('button', 'pill', 'Close');
closeBtn.type = 'button';
closeBtn.dataset.tip = 'Close (Esc)';
head.append(titleEl, closeBtn);

const metaEl = elt('div', 'orch-meta');
const inputEl = elt('textarea', 'orch-input');
inputEl.rows = 6;
inputEl.maxLength = REQUEST_MAX;
inputEl.placeholder = 'What should get built? The lead reads the code, then delegates the pieces…';

const rowsEl = elt('div', 'orch-rows');
const leadSel = document.createElement('select');
const workerSel = document.createElement('select');
const harnessSel = document.createElement('select');
harnessSel.hidden = true;

function labelled(text, tip, ...controls) {
  const row = elt('label', 'orch-row');
  const name = elt('span', 'orch-label', text);
  name.dataset.tip = tip;
  row.append(name, ...controls);
  return row;
}

rowsEl.append(
  labelled('lead', 'The agent that plans and delegates — it reads the code, so this is where a strong model pays', leadSel),
  labelled('workers', 'Every worker the lead starts runs on this — defaults one tier below the lead until you pick one. Change it later from the lead’s pane.', workerSel, harnessSel)
);

const noteEl = elt('div', 'orch-note');
const launchBtn = elt('button', 'pill pill-primary', 'Launch lead');
launchBtn.type = 'button';
const foot = elt('div', 'orch-foot');
foot.append(noteEl, launchBtn);

box.append(head, metaEl, inputEl, rowsEl, foot);
pop.append(box);
document.body.appendChild(pop);

/* Both selects are built from MODELS, the renderer's one model table —
 * catalog.js install() has already pushed the catalog into it, so a catalog
 * model needs no second list here. Filled on open rather than at load: at load
 * the catalog isn't in yet. */
function fillModels(sel, chosen) {
  sel.textContent = '';
  for (const [value, text] of MODELS) sel.add(new Option(value === 'default' ? 'Anthropic Subscription: default model' : text, value));
  if (chosen && [...sel.options].some((o) => o.value === chosen)) sel.value = chosen;
}

/* An OpenRouter pick can run in any of three harnesses; which one is a select
 * of its own beside the model, and the prefix is rewritten on the way out. A Claude tier hides it. */
function fillHarnesses() {
  if (harnessSel.options.length) return;
  for (const [prefix, label, tip] of HARNESSES) {
    const opt = document.createElement('option');
    opt.value = prefix;
    opt.textContent = label;
    opt.title = tip;
    harnessSel.appendChild(opt);
  }
}

function pickedWorkerModel() {
  const v = workerSel.value;
  if (!canPickHarness(v) || !harnessSel.value) return v;
  // withHarness, not a prefix concatenation: a local worker stays on the
  // user's endpoint in the CLI picked beside it (openrouter.js)
  return withHarness(v, harnessSel.value);
}

function syncWorkerDeps() {
  const or = canPickHarness(workerSel.value);
  if (or) fillHarnesses();
  harnessSel.hidden = !or;
  if (or && !harnessSel.value) harnessSel.value = harnessPrefix();
  noteEl.textContent = `The lead writes ${PLAN}; each row becomes one worker on ${modelLabel(pickedWorkerModel())}.`;
}

workerSel.addEventListener('change', syncWorkerDeps);

let openCtx = null; // { workspaceId, workspaceName }

export function open(next) {
  openCtx = next;
  roles = next.roles || [];
  const defaultModel = localStorage.getItem('swarmeye.defaultModel') || 'default';
  fillModels(leadSel, localStorage.getItem('swarmeye.orchLead') || defaultModel);
  fillModels(workerSel, localStorage.getItem('swarmeye.orchWorker') || defaultModel);
  syncWorkerDeps();
  metaEl.textContent = `${next.workspaceName} · one agent plans and delegates, its workers run as agents of their own`;
  launchBtn.disabled = false;
  launchBtn.textContent = 'Launch lead';
  pop.hidden = false;
  Resizable.place(box, SIZE_KEY);
  inputEl.focus();
}

export function close() {
  if (!pop.hidden) Resizable.remember(box, SIZE_KEY);
  pop.hidden = true;
  openCtx = null;
}

registerEscapable({ rank: 40, el: () => pop, close });

closeBtn.addEventListener('click', close);
pop.addEventListener('click', (e) => { if (e.target === pop) close(); });
inputEl.addEventListener('keydown', (e) => {
  // keys typed here must not reach app.js's document-level shortcuts — Escape
  // is left alone so it still closes the card
  if (e.key !== 'Escape') e.stopPropagation();
  if (e.key === 'Enter' && modHeld(e)) doLaunch();
});
launchBtn.addEventListener('click', doLaunch);

/* ── the brief ────────────────────────────────────────────────────────── */

/* One paragraph, deliberately: it is typed into the lead's input box as a
 * single write, and a bare harness (clean, opencode, pi) submits at the first
 * newline — a multi-line brief would arrive as a dozen separate prompts there.
 *
 * Everything in it is paid for on every turn of the lead's life, so it says
 * only what the lead cannot work out: the file, the shape, the caps, and the
 * one rule that keeps parallel workers from colliding. */
function composeBrief(request, workerModel) {
  const roleKeys = roles.map((r) => r.key).join(', ') || 'none configured';
  return [
    'You are the lead agent for this job: you plan and delegate, the workers write the code.',
    `To delegate, write ${PLAN} in this workspace — a JSON array of objects with the keys text and role —`,
    `and SwarmEye consumes that file and starts one worker agent per element on ${modelLabel(workerModel)}.`,
    'Write the file again whenever you want another wave.',
    `Rules: at most ${MAX_ROWS} elements per wave and ${MAX_WORKERS} workers for the whole job, and prefer fewer, larger ones because each element costs a whole agent;`,
    'each text must stand alone, because its worker sees that text and nothing else — not this brief, not the other elements;',
    'the workers run in parallel in this one working copy, so never give two of them the same file;',
    `role is one of ${roleKeys}, or an empty string for a plain agent.`,
    'Each worker is reported back to you here as it finishes, with the last thing it said — check its work, then queue the next wave or say the job is done.',
    'The job:',
    request,
  ].join(' ');
}

async function doLaunch() {
  const request = inputEl.value.trim();
  if (!request || !openCtx) return;
  const workspaceId = openCtx.workspaceId;
  const workerModel = pickedWorkerModel();
  const leadModel = leadSel.value;
  localStorage.setItem('swarmeye.orchLead', leadModel);
  localStorage.setItem('swarmeye.orchWorker', workerSel.value);
  if (canPickHarness(workerModel)) setHarnessPrefix(harnessSel.value);
  launchBtn.disabled = true;
  launchBtn.textContent = 'launching…';
  // the lead starts on its brief like any prompted agent — and keeps its pane
  // afterwards, which is the whole point of a lead: it stays live to review
  // what the workers did
  const out = await startPrompted({ text: composeBrief(request, workerModel), workspaceId, model: leadModel });
  if (!out.pane) {
    launchBtn.disabled = false;
    launchBtn.textContent = 'Launch lead';
    metaEl.textContent = 'the lead agent could not start: '
      + (out.reason === 'cap' ? 'the agent limit is reached' : launchRefusal(out.reason) || out.reason);
    return;
  }
  await register(out.pane.session.id, { workspaceId, workerModel });
  close();
}


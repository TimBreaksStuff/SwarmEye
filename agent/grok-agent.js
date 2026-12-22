#!/usr/bin/env node
/* SwarmEye wrapper for the xAI Grok Build CLI — what makes a `grok` pane a
 * full SwarmEye citizen.
 *
 * The sibling of ./codex-agent.js, and read that one first: same shape, same
 * two artifacts, same reason for existing. Grok has no plugin API to load an
 * adapter into either, but it does persist every session to disk as it goes,
 * so this script runs `grok` as its own child (stdio inherited, so the TUI
 * owns the pane's tty exactly as if it had been launched directly) and tails
 * that session log beside it, translating it into what main/hooks/ already
 * watches: the hook-state file (busy / waiting / done + the call in flight)
 * and a Claude-format transcript JSONL (tokens, context, model, summary).
 *
 * Nothing is written into the user's ~/.grok. The model, the permission mode
 * and the role prompt ride ordinary flags that apply to this invocation alone,
 * so the x.ai session `grok login` saved is the one that runs — the whole
 * point of this harness is that the turn is billed to the subscription.
 *
 * ── What is verified and what is not ─────────────────────────────────────
 * codex-agent.js was written against real rollout files. This one was not:
 * writing it needed a signed-in CLI, and the session log is only created once
 * a login exists. What it is written against is Grok's own bundled
 * documentation (~/.grok/README.md, "Session Persistence" and "ACP SDK"),
 * which gives:
 *
 *   ~/.grok/sessions/<url-encoded cwd>/<session id>/
 *     summary.json    title, timestamps, model, message count
 *     updates.jsonl   the ACP session-update stream — conversation + tool calls
 *     signals.json    session signals (turn count, token usage)
 *
 * and the update kinds an ACP client sees: `agent_message_chunk`,
 * `agent_thought_chunk`, `user_message_chunk`, `tool_call`, `plan`.
 *
 * What the documentation does *not* say, and this file therefore infers:
 *
 *   - whether a line in updates.jsonl is the bare update object, the
 *     `{ update: … }` around it, or the whole `session/update` notification.
 *     All three are unwrapped, because reading a shape that is not there
 *     costs nothing and guessing one of them wrong costs everything.
 *   - how a turn *ends*. There is no documented end-of-turn record in the
 *     stream (`stopReason` is the return value of session/prompt, which a
 *     tail never sees), so a turn is closed when the stream has been quiet
 *     for QUIET_MS. That is a heuristic, and it is the one thing here most
 *     likely to be wrong.
 *   - nothing about the token counts any more: usage.json is where Grok writes
 *     them and `grok usage` is the documented reader of that file, so
 *     readUsage() reads it by its own field names rather than sniffing for
 *     spellings. signals.json is still read, for the one figure only it has —
 *     how full the context window is.
 *
 * So: the pane, the TUI, the launch flags and the resume path are ordinary.
 * The status line and the cost panel are the parts to distrust until someone
 * has watched a signed-in Grok pane work. Everything here is best-effort by
 * construction — a field Grok names differently costs a reading, never the
 * agent, which is a separate process either way. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const harness = require('./harness');

// arguments, the two pipeline artifacts and the run itself: ./harness.js
const { args, passthrough, cwd, writeState, appendUserTurn, appendAssistant, saveResumeId, envWithBins, run } =
  harness('grok', { system: true });
const grokHome = process.env.GROK_HOME || path.join(os.homedir(), '.grok');

/* One Claude-format line per completed turn — exactly the fields hooks/
 * reads on Stop. `usage` is whatever usage.json actually yielded, which may
 * be nothing at all; an empty usage object is the honest reading of a log that
 * did not name its token counts where this could find them.
 *
 * Grok owns the HTTP call, so no server timing reaches here — the t/s figure
 * is wall clock across the whole turn, tool runs included, which reads lower
 * than a decode rate. swarmeye_tps_wall says exactly that. */
function appendTranscript(model, text, usage, ms, context) {
  const out = usage.output_tokens || 0;
  const tps = ms > 0 && out > 0 ? Math.round((out / (ms / 1000)) * 10) / 10 : 0;
  appendAssistant({
    model,
    content: text ? [{ type: 'text', text }] : [],
    usage: {
      input_tokens: usage.input_tokens || 0,
      output_tokens: out,
      cache_read_input_tokens: usage.cache_read_input_tokens || 0,
      cache_creation_input_tokens: usage.cache_creation_input_tokens || 0,
      ...(tps > 0 ? { swarmeye_tps: tps, swarmeye_tps_wall: true } : {}),
      ...(context > 0 ? { swarmeye_context: context } : {}),
    },
  });
}

// ------------------------------------------------------- the session reader
/* Grok's tool names are its own; the pane's status line names tools by
 * Claude's spellings, so the ones that overlap are translated and anything
 * else passes through under its own name — an unknown tool still shows, which
 * is the point of the line. */
const TOOL_NAMES = {
  bash: 'Bash', shell: 'Bash', run_command: 'Bash',
  read_file: 'Read', read: 'Read', view: 'Read',
  write_file: 'Write', write: 'Write',
  edit_file: 'Edit', edit: 'Edit', str_replace: 'Edit',
  search: 'Grep', grep: 'Grep', glob: 'Glob',
  web_fetch: 'WebFetch', web_search: 'WebSearch',
};

const toolName = (u) => {
  const raw = u.title || u.tool || u.toolName || (u.rawInput && u.rawInput.name) || u.kind || 'tool';
  const key = String(raw).trim().toLowerCase().replace(/\s+/g, '_');
  return TOOL_NAMES[key] || String(raw);
};

/* hooks/ reads `command` for the shell tool and shows nothing for the rest,
 * so the only mapping that earns its line is Grok's own key for it. */
function toolInput(u) {
  const a = (u.rawInput && typeof u.rawInput === 'object') ? u.rawInput
    : (u.input && typeof u.input === 'object') ? u.input : {};
  return a.cmd && !a.command ? { ...a, command: a.cmd } : a;
}

/* A turn, accumulated between the first thing Grok says and the stream going
 * quiet. `text` is the assistant's own words only — thoughts are what the
 * thinking pane shows and never the closing summary. */
let turn = null;
let model = args.model || '';
let lastAt = 0;
const freshTurn = () => ({ text: '', user: '', startedMs: Date.now() });

/* A line of updates.jsonl. The wrapper around the update is not documented, so
 * all three shapes an ACP stream is written in are unwrapped — see the header. */
function onLine(line) {
  let rec;
  try { rec = JSON.parse(line); } catch { return; }
  if (!rec || typeof rec !== 'object') return;
  const u = (rec.params && rec.params.update) || rec.update || rec;
  if (!u || typeof u !== 'object') return;
  const kind = u.sessionUpdate || u.type || '';
  const text = (u.content && (u.content.text || u.content.content)) || u.text || '';
  lastAt = Date.now();
  switch (kind) {
    case 'user_message_chunk':
      // the pane reads "vibing…" from here to the first tool call
      if (!turn) { turn = freshTurn(); writeState('UserPromptSubmit'); }
      turn.user += text;
      break;
    case 'agent_message_chunk':
      if (!turn) { turn = freshTurn(); writeState('UserPromptSubmit'); }
      turn.text += text;
      break;
    case 'agent_thought_chunk':
      if (!turn) { turn = freshTurn(); writeState('UserPromptSubmit'); }
      break;
    case 'tool_call':
      if (!turn) { turn = freshTurn(); writeState('UserPromptSubmit'); }
      writeState('PreToolUse', { tool_name: toolName(u), tool_input: toolInput(u) });
      break;
    case 'tool_call_update': {
      const status = String(u.status || '').toLowerCase();
      if (status !== 'completed' && status !== 'failed' && status !== 'error') break;
      writeState('PostToolUse', {
        tool_name: toolName(u),
        tool_input: toolInput(u),
        tool_response: { success: status === 'completed' },
      });
      break;
    }
    default:
      break;
  }
}

/* Token counts, from the file Grok keeps them in: usage.json, beside the
 * session log. `grok usage <id>` prints exactly this, and the documentation
 * calls it the way to read a session's spend — so it is the source, not
 * signals.json, which the first version of this file guessed at and which
 * names no token counts at all.
 *
 *   session: { inputTokens, outputTokens, cachedReadTokens,
 *              cacheCreationTokens, costUsdTicks, ... }
 *
 * Values are session totals, so a turn gets the delta.
 *
 * `inputTokens` is the *whole* prompt, cache hits included — Grok's own note
 * on its wire formats says only the headless projector subtracts them, and the
 * arithmetic in the file agrees (totalTokens = inputTokens + outputTokens, with
 * cachedReadTokens never added on top). SwarmEye's panel adds input, cache read
 * and cache write together to size a prompt, so the cache buckets are taken out
 * of the input figure here — otherwise every cached token would be counted
 * twice. */
let usageSeen = {};
function readUsage(dir) {
  let doc;
  try { doc = JSON.parse(fs.readFileSync(path.join(dir, 'usage.json'), 'utf8')); } catch { return {}; }
  const s = (doc && doc.session) || {};
  const num = (v) => (typeof v === 'number' && v > 0 ? Math.round(v) : 0);
  const cacheRead = num(s.cachedReadTokens);
  const cacheWrite = num(s.cacheCreationTokens);
  const total = {
    input_tokens: Math.max(0, num(s.inputTokens) - cacheRead - cacheWrite),
    output_tokens: num(s.outputTokens),
    cache_read_input_tokens: cacheRead,
    cache_creation_input_tokens: cacheWrite,
  };
  const delta = {};
  for (const [k, v] of Object.entries(total)) {
    const d = v - (usageSeen[k] || 0);
    if (d > 0) delta[k] = d;
  }
  usageSeen = { ...usageSeen, ...total };
  return delta;
}

/* How full the context window is, which is a reading only Grok has: a turn's
 * prompt is the sum of several model calls, so the pane's usual arithmetic
 * (input + cache read + cache write of the newest turn) measures the work, not
 * the window. signals.json carries the real figure — `contextTokensUsed`, the
 * same number the TUI's own context tab shows — and main/hooks/ prefers it
 * over its own sum when a transcript reports one. 0 when the file does not name
 * it, which leaves the pane on its own reading rather than on a wrong one. */
function readContext(dir) {
  try {
    const sig = JSON.parse(fs.readFileSync(path.join(dir, 'signals.json'), 'utf8'));
    const used = sig && sig.contextTokensUsed;
    return typeof used === 'number' && used > 0 ? Math.round(used) : 0;
  } catch {
    return 0;
  }
}

/* summary.json is the only place the model this session actually ran on is
 * written down; args.model is what SwarmEye asked for, which is the same thing
 * until a /model inside the TUI makes it not. Grok names the field
 * `current_model_id`; `model` is read too, because that is what this file
 * assumed before a signed-in session was there to look at. */
function readModel(dir) {
  try {
    const s = JSON.parse(fs.readFileSync(path.join(dir, 'summary.json'), 'utf8'));
    for (const key of ['current_model_id', 'model']) {
      if (s && typeof s[key] === 'string' && s[key]) return s[key];
    }
  } catch { /* keep the launch model */ }
  return model;
}

/* Which session directory this run is writing. Grok groups sessions by
 * URL-encoded cwd, but the exact encoding is not documented (and a Windows
 * workspace reaches the CLI as a WSL path), so the directory name is only ever
 * a *preference*: every session touched since launch is a candidate, the one
 * whose decoded folder name is this cwd wins, and the newest wins otherwise. */
function sessions(since) {
  const root = path.join(grokHome, 'sessions');
  const out = [];
  let dirs;
  try { dirs = fs.readdirSync(root, { withFileTypes: true }); } catch { return out; }
  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    let decoded = d.name;
    try { decoded = decodeURIComponent(d.name); } catch { /* not percent-encoded */ }
    let kids;
    try { kids = fs.readdirSync(path.join(root, d.name), { withFileTypes: true }); } catch { continue; }
    for (const k of kids) {
      if (!k.isDirectory()) continue;
      const dir = path.join(root, d.name, k.name);
      let st;
      try { st = fs.statSync(path.join(dir, 'updates.jsonl')); } catch { continue; }
      if (st.mtimeMs < since) continue;
      out.push({ dir, id: k.name, at: st.mtimeMs, size: st.size, mine: decoded === cwd });
    }
  }
  return out;
}

/* A resumed pane reads the session it resumes and no other. For a fresh one, a
 * session that was there before the launch is another agent's. */
function findSession(since) {
  const out = sessions(since).filter((s) => (args.resume ? s.id === args.resume : !before.has(s.dir)));
  if (!out.length) return null;
  out.sort((a, b) => (b.mine - a.mine) || (b.at - a.at));
  return out[0];
}

/* Tail it. Polling rather than fs.watch, for the reason codex-agent.js polls:
 * the log lives under the user's home while a workspace often lives on a
 * Windows mount, and fs.watch is not dependable across that boundary. A
 * partial line is held over to the next tick. */
function tail(dir, onQuiet) {
  const file = path.join(dir, 'updates.jsonl');
  let offset = before.get(dir) || 0; // a resumed session's history is already in the transcript
  let rest = '';
  let gone = 0;
  const tick = () => {
    let st;
    try { st = fs.statSync(file); } catch {
      if (++gone > 3) return onQuiet(true);
      return;
    }
    gone = 0;
    if (st.size > offset) {
      try {
        const fd = fs.openSync(file, 'r');
        const buf = Buffer.alloc(st.size - offset);
        const n = fs.readSync(fd, buf, 0, buf.length, offset);
        fs.closeSync(fd);
        rest += buf.slice(0, n).toString('utf8');
        offset += n;
      } catch { return; }
      const lines = rest.split('\n');
      rest = lines.pop();
      for (const l of lines) if (l.trim()) onLine(l);
    } else if (st.size < offset) {
      offset = st.size; // truncated or replaced; start over from where it is
    }
    onQuiet(false);
  };
  const timer = setInterval(tick, 400);
  return () => { clearInterval(timer); tick(); };
}

/* The end of a turn. Nothing in the documented update stream marks one — see
 * the header — so a turn closes when Grok has said nothing for QUIET_MS. Long
 * enough that a slow tool call inside a turn does not split it in two, short
 * enough that the pane does not sit on "busy" after the answer has landed. */
const QUIET_MS = 2500;

function maybeCloseTurn(dir, force) {
  if (!turn) return;
  if (!force && Date.now() - lastAt < QUIET_MS) return;
  const t = turn;
  turn = null;
  if (t.user) appendUserTurn(t.user.trim());
  model = readModel(dir);
  // the transcript must be complete *before* the Stop that makes hooks/
  // read it
  appendTranscript(model, t.text.trim(), readUsage(dir), Date.now() - t.startedMs, readContext(dir));
  writeState('Stop');
}

// --------------------------------------------------------------- the launch
// Grok creates its session on the first turn, which is far too late to tell
// the pane the agent is up — this process starting is the moment that matters
writeState('SessionStart', { source: 'startup' });

const grokArgs = [];
// a restart reopens Grok's own conversation. `-r <id>` takes a session UUID or
// a title; SwarmEye only ever passes back the UUID it was given.
if (/^[A-Za-z0-9-]{1,64}$/.test(args.resume)) grokArgs.push('--resume', args.resume);
if (args.model) grokArgs.push('--model', args.model);
// what SwarmEye's "skip permissions" means on every other harness: nothing is
// gated. Without it Grok stays on its own default, which asks.
if (args.yolo) grokArgs.push('--permission-mode', 'bypassPermissions');
// the role preset. --rules *appends* to the system prompt, where
// --system-prompt-override would replace Grok's own with three sentences.
if (args.system) grokArgs.push('--rules', args.system);
grokArgs.push(...passthrough);

let dir = null;
const atLaunch = sessions(0);
const before = new Map(atLaunch.map((s) => [s.dir, s.size])); // there at launch -> its log's size then
// usage.json holds session totals: what a resumed session already spent is counted
const resumed = atLaunch.find((s) => s.id === args.resume);
if (resumed) readUsage(resumed.dir);
const started = Date.now() - 5000; // a session created just before we looked
run({
  bin: 'grok',
  cliArgs: grokArgs,
  /* The CLI installs itself into ~/.grok/bin and symlinks ~/.local/bin. Both
   * are on a login shell's PATH; the pane's shell is not guaranteed to be one,
   * and `codex`'s npm-global directory (which the launch line already puts on
   * PATH) is not where this one lives. */
  env: envWithBins([path.join(os.homedir(), '.local', 'bin'), path.join(grokHome, 'bin')]),
  find: () => findSession(started),
  start: (found) => {
    dir = found.dir;
    // the id a restart resumes by — it is the session directory's own name
    saveResumeId(found.id);
    return tail(dir, (ended) => maybeCloseTurn(dir, ended));
  },
  huntMs: 120000,
  onExit: () => { if (dir) maybeCloseTurn(dir, true); },
});

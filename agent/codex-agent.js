#!/usr/bin/env node
/* SwarmEye adapter for the OpenAI Codex CLI — the wrapper that makes a
 * `codex` pane a full SwarmEye citizen.
 *
 * Unlike opencode and pi, Codex has no plugin or extension API we can load
 * into it. What it does have is a *rollout* — an append-only JSONL record of
 * the session it writes as it goes. So this script runs `codex` as its own
 * child (stdio inherited, so the TUI owns the pane's tty exactly as if it had
 * been launched directly) and tails that rollout beside it, translating it
 * into the two artifacts main/hooks/ already watches: the hook-state file
 * (busy / waiting / done + the call in flight) and a Claude-format transcript
 * JSONL (tokens, context, model chip and the closing summary). Nothing in
 * hooks/ changes — see ./README.md.
 *
 * Nothing is written into the user's ~/.codex: the model, the sandbox mode and
 * the role prompt all ride `-c key=value` session overrides, which Codex
 * applies to this invocation alone. Its own login is therefore the one it
 * already has, which is the whole point — a Codex agent is billed to the
 * ChatGPT subscription, not to an API key.
 *
 * Everything here is best-effort: a rollout field Codex renames costs one
 * feature (status falls back to output timing, the cost panel stays empty) and
 * never touches the agent itself, which is a separate process either way. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const harness = require('./harness');

// arguments, the two pipeline artifacts and the run itself: ./harness.js
const { args, passthrough, cwd, writeState, appendUserTurn, appendAssistant, saveResumeId, run } =
  harness('codex', { system: true });
const codexHome = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');

/* One Claude-format line per completed turn — exactly the fields hooks/
 * reads on Stop. Codex reports reasoning tokens separately and bills them as
 * output, which is how the provider bills them too; `cached_input_tokens` is a
 * *subset* of `input_tokens` in its accounting and a sibling of it in
 * Anthropic's, so it comes back out of the input count here. */
function appendTranscript(model, text, usage, ms) {
  const out = (usage.output_tokens || 0) + (usage.reasoning_output_tokens || 0);
  const cached = usage.cached_input_tokens || 0;
  const written = usage.cache_write_input_tokens || 0;
  // Codex owns the HTTP call, so a server's own timings never reach here —
  // this is wall clock over the whole turn (tool runs inside it included),
  // which reads lower than a decode rate. swarmeye_tps_wall says so.
  const tps = ms > 0 && out > 0 ? Math.round((out / (ms / 1000)) * 10) / 10 : 0;
  appendAssistant({
    model,
    content: text ? [{ type: 'text', text }] : [],
    usage: {
      input_tokens: Math.max(0, (usage.input_tokens || 0) - cached - written),
      output_tokens: out,
      cache_read_input_tokens: cached,
      cache_creation_input_tokens: written,
      ...(tps > 0 ? { swarmeye_tps: tps, swarmeye_tps_wall: true } : {}),
    },
  });
}

// ------------------------------------------------------- the rollout reader
/* Codex spells its shell tool `exec_command`; the pane's status line names
 * tools by Claude's spellings, so the one that matters is translated and the
 * rest pass through under their own names. Its arguments arrive as a
 * JSON-*encoded string*, and the shell command inside is keyed `cmd` where
 * hooks/ reads `command`. */
const TOOL_NAMES = { exec_command: 'Bash', view_image: 'Read', write_stdin: 'Bash' };

function toolInput(rawArgs) {
  let a = {};
  try { a = JSON.parse(rawArgs || '{}') || {}; } catch { return {}; }
  if (typeof a !== 'object') return {};
  return a.cmd && !a.command ? { ...a, command: a.cmd } : a;
}

/* The turn being accumulated. Codex writes a `token_usage_record` per model
 * response — several per turn once tools are involved — and its `usage` field
 * is the per-response slice, so summing those is right where summing the
 * `turn_token_usage`/`thread_token_usage` siblings beside them would
 * double-count a running total. */
let turn = null;
const freshTurn = () => ({ usage: {}, startedMs: Date.now() });
let model = args.model || '';

function addUsage(into, u) {
  for (const k of ['input_tokens', 'cached_input_tokens', 'cache_write_input_tokens',
    'output_tokens', 'reasoning_output_tokens']) {
    if (typeof u[k] === 'number') into[k] = (into[k] || 0) + u[k];
  }
}

function onLine(line) {
  let rec;
  try { rec = JSON.parse(line); } catch { return; }
  const p = rec && rec.payload;
  if (!p) return;
  // a cold rollout is unpacked from .zst on resume: a file new since launch,
  // full of turns the transcript already has
  if (args.resume && Date.parse(rec.timestamp) < started) return;
  switch (rec.type) {
    case 'session_meta':
      // the id a restart resumes by — it is also the one in the file's name
      if (p.session_id) saveResumeId(p.session_id);
      break;
    case 'turn_context':
      // written once per turn, and the only reliable model id in the file:
      // session_meta names the *provider*, not the model, and the model can
      // change mid-session
      if (typeof p.model === 'string' && p.model) model = p.model;
      break;
    case 'token_usage_record':
      if (turn && p.usage) addUsage(turn.usage, p.usage);
      break;
    case 'response_item':
      if (p.type === 'function_call') {
        writeState('PreToolUse', {
          tool_name: TOOL_NAMES[p.name] || p.name || 'tool',
          tool_input: toolInput(p.arguments),
        });
      } else if (p.type === 'message' && p.role === 'user') {
        // Codex injects synthetic user turns of its own — the environment
        // context block, and the developer-role skills preamble. Only the
        // person's own text is a prompt, and `content_item_kinds` is what
        // says which this is.
        const kinds = (p.internal_chat_message_metadata_passthrough || {}).content_item_kinds || [];
        if (kinds.includes('user.text')) {
          appendUserTurn((p.content || []).map((c) => c.text || '').join('').trim());
        }
      }
      break;
    case 'event_msg':
      if (p.type === 'task_started') {
        turn = freshTurn();
        // the pane reads "vibing…" from here to the first tool call
        writeState('UserPromptSubmit');
      } else if (p.type === 'item_completed' && p.item && p.item.type === 'CommandExecution') {
        writeState('PostToolUse', {
          tool_name: 'Bash',
          tool_input: { command: Array.isArray(p.item.command) ? p.item.command.join(' ') : '' },
          tool_response: {
            success: p.item.exit_code === 0,
            exit: typeof p.item.exit_code === 'number' ? p.item.exit_code : undefined,
          },
        });
      } else if (p.type === 'task_complete') {
        const t = turn || freshTurn();
        turn = null;
        // the transcript must be complete *before* the Stop that makes
        // hooks/ read it
        appendTranscript(model, String(p.last_agent_message || ''), t.usage,
          typeof p.duration_ms === 'number' ? p.duration_ms : Date.now() - t.startedMs);
        writeState('Stop');
      }
      break;
    default:
      break;
  }
}

/* Which rollout this run is writing. Codex names it
 * sessions/<YYYY>/<MM>/<DD>/rollout-<local timestamp>-<thread id>.jsonl — and
 * those date folders are in *local* time while every timestamp inside the file
 * is UTC, so "today's folder" is not a safe shortcut and the whole tree is
 * scanned instead. The match is the first line: it is a session_meta naming
 * the cwd this process is in, which is what tells our session apart from any
 * other Codex the user has running. */
function rollouts(since) {
  const root = path.join(codexHome, 'sessions');
  const out = [];
  const walk = (dir, depth) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { if (depth < 4) walk(full, depth + 1); continue; }
      if (!/^rollout-.*\.jsonl$/.test(e.name)) continue;
      try {
        const st = fs.statSync(full);
        if (st.mtimeMs >= since) out.push({ full, at: st.mtimeMs, size: st.size });
      } catch { /* raced with a rename */ }
    }
  };
  walk(root, 0);
  return out;
}

/* A resumed pane reads the rollout it resumes and no other. For a fresh one, a
 * rollout that was there before the launch is another agent's. Two fresh panes
 * in one folder can still take each other's until both have had a prompt;
 * per-pane worktrees avoid it. */
function findRollout(since) {
  const out = rollouts(since)
    .filter((r) => (args.resume ? r.full.includes(args.resume) : !before.has(r.full)));
  out.sort((a, b) => b.at - a.at);
  for (const cand of out) {
    try {
      // session_meta is ~21KB of system prompt, so read the first line only
      const fd = fs.openSync(cand.full, 'r');
      const buf = Buffer.alloc(65536);
      const n = fs.readSync(fd, buf, 0, buf.length, 0);
      fs.closeSync(fd);
      const nl = buf.indexOf(10);
      if (nl < 0 || nl > n) continue;
      const meta = JSON.parse(buf.slice(0, nl).toString('utf8'));
      if (meta && meta.type === 'session_meta' && meta.payload && meta.payload.cwd === cwd) return cand.full;
    } catch { /* not ours, or not finished being written */ }
  }
  return null;
}

/* Tail it. Polling rather than fs.watch: the rollout lives under the user's
 * home while a workspace often lives on a Windows mount, and fs.watch is not
 * dependable across that boundary. Codex flushes whole lines — verified, a
 * poll never lands mid-line — so a partial tail is kept only for safety. */
function tail(file, onDone) {
  let offset = before.get(file) || 0; // a resumed session's history is already in the transcript
  let rest = '';
  let gone = 0;
  const tick = () => {
    let st;
    try { st = fs.statSync(file); } catch {
      // a background worker compresses cold rollouts to .jsonl.zst; if this
      // one vanishes there is nothing more to read, and the agent is fine
      if (++gone > 3) return onDone();
      return;
    }
    gone = 0;
    if (st.size > offset) {
      let chunk = '';
      try {
        const fd = fs.openSync(file, 'r');
        const buf = Buffer.alloc(st.size - offset);
        const n = fs.readSync(fd, buf, 0, buf.length, offset);
        fs.closeSync(fd);
        chunk = buf.slice(0, n).toString('utf8');
        offset += n;
      } catch { return; }
      rest += chunk;
      const lines = rest.split('\n');
      rest = lines.pop();
      for (const l of lines) if (l.trim()) onLine(l);
    } else if (st.size < offset) {
      offset = st.size; // truncated or replaced; start over from where it is
    }
  };
  const timer = setInterval(tick, 400);
  return () => { clearInterval(timer); tick(); };
}

// --------------------------------------------------------------- the launch
// Codex creates its session on the first turn, which is far too late to tell
// the pane the agent is up — this process starting is the moment that matters
writeState('SessionStart', { source: 'startup' });

const codexArgs = [];
// a restart reopens Codex's own conversation; `resume` is a subcommand, so it
// and its id come first and every flag below still applies
if (/^[A-Za-z0-9_-]{1,64}$/.test(args.resume)) codexArgs.push('resume', args.resume);
if (args.model) codexArgs.push('--model', args.model);
if (args.yolo) {
  // what SwarmEye's "skip permissions" means on every other harness: nothing
  // is gated. Codex's own name for it is blunter than ours.
  codexArgs.push('--dangerously-bypass-approvals-and-sandbox');
} else {
  // the combination Codex's own docs prescribe for interactive work: the
  // model may write inside the workspace, and anything further is asked
  codexArgs.push('--sandbox', 'workspace-write', '--ask-for-approval', 'on-request');
}
// the role preset. `developer_instructions` is a real config key (Codex
// rejects an unknown one outright with --strict-config), inserted as a
// developer-role message; there is no --append-system-prompt here.
if (args.system) codexArgs.push('-c', 'developer_instructions=' + JSON.stringify(args.system));
codexArgs.push(...passthrough);

const before = new Map(rollouts(0).map((r) => [r.full, r.size])); // there at launch -> its size then
const started = Date.now() - 5000; // a rollout created just before we looked
run({
  bin: 'codex',
  cliArgs: codexArgs,
  find: () => findRollout(started),
  // a rollout that vanishes (compressed to .zst) just has nothing more to read
  start: (file) => tail(file, () => {}),
  huntMs: 120000,
});

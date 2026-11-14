#!/usr/bin/env node
/* SwarmEye wrapper for AWS's Kiro CLI — what makes a `kiro-cli` pane a full
 * SwarmEye citizen.
 *
 * The sibling of ./codex-agent.js and ./grok-agent.js: Kiro has no plugin API
 * to load an adapter into, but it persists every session to disk as it goes,
 * so this script runs `kiro-cli chat` as its own child (stdio inherited, so
 * the TUI owns the pane's tty) and tails that session beside it, translating
 * it into what main/hooks.js already watches: the hook-state file and a
 * Claude-format transcript JSONL.
 *
 * Nothing is written into the user's ~/.kiro. The model, the trust mode and
 * the resume id ride flags that apply to this invocation alone, so the login
 * `kiro-cli login` saved is the one that runs.
 *
 * Verified against real sessions (kiro-cli 2.24.1, the default v2 engine):
 *
 *   ~/.kiro/sessions/cli/<session id>.jsonl  one line per message, written as
 *     each completes — `Prompt`, `AssistantMessage` (text + `toolUse` parts),
 *     `ToolResults` (a `toolResult` per call, with its status)
 *   ~/.kiro/sessions/cli/<session id>.json   `cwd`, `created_at`, and
 *     session_state.conversation_metadata.user_turn_metadatas — one entry
 *     *appended when a turn ends*, carrying the model, the final text and
 *     context_usage_percentage. That append is the end-of-turn signal; no
 *     quiet-timer guess here.
 *
 * The .json is created the moment the TUI starts, so the session is found
 * before the first prompt. Token counts in it are always 0 — Kiro bills in
 * credits — so the transcript carries no tokens and the cost panel reads $0;
 * the context reading (percentage × window) is real. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const harness = require('./harness');

// arguments, the two pipeline artifacts and the run itself: ./harness.js
const { args, passthrough, cwd, writeState, appendUserTurn, appendAssistant, saveResumeId, envWithBins, run } =
  harness('kiro');
const sessionsDir = path.join(os.homedir(), '.kiro', 'sessions', 'cli');
// Kiro records the resolved path; /tmp on macOS is /private/tmp
let realCwd = cwd;
try { realCwd = fs.realpathSync(cwd); } catch { /* keep cwd */ }

/* One Claude-format assistant line per completed turn. No token counts exist
 * to report, so usage is zeros plus the live context size. */
function appendTranscript(model, text, context) {
  appendAssistant({
    model,
    content: text ? [{ type: 'text', text }] : [],
    usage: {
      input_tokens: 0,
      output_tokens: 0,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: 0,
      ...(context > 0 ? { swarmeye_context: context } : {}),
    },
  });
}

// ------------------------------------------------------- the session reader
// Kiro's tool names → Claude's, for the pane's status line; unknown ones pass
// through under their own name
const TOOL_NAMES = {
  shell: 'Bash', execute_bash: 'Bash', read: 'Read', fs_read: 'Read',
  write: 'Write', fs_write: 'Write', grep: 'Grep', glob: 'Glob',
  web_fetch: 'WebFetch', web_search: 'WebSearch',
};
const toolName = (raw) => TOOL_NAMES[String(raw || '').toLowerCase()] || String(raw || 'tool');

const parts = (rec) => (rec && rec.data && Array.isArray(rec.data.content) ? rec.data.content : []);
const textOf = (content) => content.filter((c) => c && c.kind === 'text' && typeof c.data === 'string')
  .map((c) => c.data).join('').trim();

let userText = '';
let busy = false;
const tools = new Map(); // toolUseId -> { name, input }, for the PostToolUse that follows

function onLine(line) {
  let rec;
  try { rec = JSON.parse(line); } catch { return; }
  const content = parts(rec);
  if (rec.kind === 'Prompt') {
    userText = textOf(content);
    busy = true;
    writeState('UserPromptSubmit');
  } else if (rec.kind === 'AssistantMessage') {
    for (const c of content) {
      if (!c || c.kind !== 'toolUse' || !c.data) continue;
      const tool = { name: toolName(c.data.name), input: c.data.input || {} };
      tools.set(c.data.toolUseId, tool);
      writeState('PreToolUse', { tool_name: tool.name, tool_input: tool.input });
    }
  } else if (rec.kind === 'ToolResults') {
    for (const c of content) {
      if (!c || c.kind !== 'toolResult' || !c.data) continue;
      const tool = tools.get(c.data.toolUseId) || { name: 'tool', input: {} };
      tools.delete(c.data.toolUseId);
      writeState('PostToolUse', {
        tool_name: tool.name,
        tool_input: tool.input,
        tool_response: { success: c.data.status === 'success' },
      });
    }
  }
}

function readMeta(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}
const turnsOf = (meta) => {
  const t = meta && meta.session_state && meta.session_state.conversation_metadata
    && meta.session_state.conversation_metadata.user_turn_metadatas;
  return Array.isArray(t) ? t : [];
};

/* Each turn entry appended since the last look closes one turn. The context
 * figure is Kiro's own percentage of its own window — the only size it keeps. */
function closeTurns(meta, from) {
  const turns = turnsOf(meta);
  const info = ((meta.session_state || {}).rts_model_state || {}).model_info || {};
  for (const t of turns.slice(from)) {
    const ok = (t.result && t.result.Ok) || {};
    const pct = Number(t.context_usage_percentage) || 0;
    const window = Number(info.context_window_tokens) || 0;
    appendUserTurn(userText);
    userText = '';
    // the transcript must be complete *before* the Stop that makes hooks.js read it
    appendTranscript(t.model || info.model_id || args.model, textOf(Array.isArray(ok.content) ? ok.content : []),
      Math.round((pct / 100) * window));
    busy = false;
    writeState('Stop');
  }
  return turns.length;
}

/* Which session this run is writing: the resume id when there is one, else
 * the newest one created since launch in this cwd.
 * ponytail: two Kiro panes started in the same folder within the same second
 * can pick each other's session; per-pane worktrees avoid it. */
function findSession(since) {
  if (args.resume) {
    const file = path.join(sessionsDir, args.resume + '.json');
    return fs.existsSync(file) ? { id: args.resume, file } : null;
  }
  let names;
  try { names = fs.readdirSync(sessionsDir).filter((n) => n.endsWith('.json')); } catch { return null; }
  let best = null;
  for (const n of names) {
    const file = path.join(sessionsDir, n);
    let st;
    try { st = fs.statSync(file); } catch { continue; }
    if (st.mtimeMs < since) continue;
    const meta = readMeta(file);
    if (!meta || (meta.cwd !== cwd && meta.cwd !== realCwd)) continue;
    const created = Date.parse(meta.created_at) || 0;
    if (created < since) continue;
    if (!best || created > best.created) best = { id: n.slice(0, -5), file, created };
  }
  return best;
}

/* Tail both files. Polling rather than fs.watch, for the reason
 * codex-agent.js polls. The .jsonl is read before the .json on every tick, so
 * a turn's Prompt is always seen before the entry that closes it. */
function tail(found) {
  const log = found.file + 'l';
  let offset = 0;
  let rest = '';
  let metaAt = 0;
  let seen = turnsOf(readMeta(found.file)).length;
  // a resumed session's history is already in the transcript; start at its end
  if (args.resume) { try { offset = fs.statSync(log).size; } catch { /* not yet */ } }
  const tick = () => {
    let st;
    try { st = fs.statSync(log); } catch { st = null; }
    if (st && st.size > offset) {
      try {
        const fd = fs.openSync(log, 'r');
        const buf = Buffer.alloc(st.size - offset);
        const n = fs.readSync(fd, buf, 0, buf.length, offset);
        fs.closeSync(fd);
        rest += buf.slice(0, n).toString('utf8');
        offset += n;
      } catch { return; }
      const lines = rest.split('\n');
      rest = lines.pop();
      for (const l of lines) if (l.trim()) onLine(l);
    }
    let mt;
    try { mt = fs.statSync(found.file).mtimeMs; } catch { return; }
    if (mt === metaAt) return;
    metaAt = mt;
    const meta = readMeta(found.file);
    if (meta) seen = closeTurns(meta, seen);
  };
  const timer = setInterval(tick, 400);
  return () => { clearInterval(timer); tick(); };
}

// --------------------------------------------------------------- the launch
writeState('SessionStart', { source: 'startup' });

const kiroArgs = ['chat'];
if (/^[A-Za-z0-9-]{1,64}$/.test(args.resume)) kiroArgs.push('--resume-id', args.resume);
else args.resume = '';
if (args.model) kiroArgs.push('--model', args.model);
// SwarmEye's "skip permissions". Kiro asks once to confirm this mode — "Yes,
// and don't ask again" in the pane settles it for good
if (args.yolo) kiroArgs.push('--trust-all-tools');
kiroArgs.push(...passthrough);

const started = Date.now() - 2000;
run({
  bin: 'kiro-cli',
  cliArgs: kiroArgs,
  // the CLI installs into ~/.local/bin, which a non-login pane shell may lack
  env: envWithBins([path.join(os.homedir(), '.local', 'bin')]),
  find: () => findSession(started),
  start: (found) => { saveResumeId(found.id); return tail(found); },
  huntMs: 120000,
  // a turn cut off by the exit never gets its entry; do not leave the pane busy
  onExit: () => { if (busy) writeState('Stop'); },
});

#!/usr/bin/env node
/* SwarmEye wrapper for the Cursor CLI — what makes a `cursor-agent` pane a
 * full SwarmEye citizen.
 *
 * The sibling of ./kiro-agent.js: Cursor has no plugin API to load an adapter
 * into, but it writes a transcript of every chat as it goes, so this script
 * runs `cursor-agent` as its own child (stdio inherited, so the TUI owns the
 * pane's tty) and tails that transcript beside it, translating it into what
 * main/hooks.js already watches: the hook-state file and a Claude-format
 * transcript JSONL.
 *
 * Nothing is written into the user's ~/.cursor. The model, the trust and the
 * chat id ride flags that apply to this invocation alone, so the login
 * `cursor-agent login` saved is the one that runs.
 *
 * Verified against real chats (cursor-agent 2026.10.01, interactive TUI):
 *
 *   `cursor-agent create-chat` prints a fresh chat id, and `--resume <id>`
 *     opens the TUI on it — so the id is known before launch and no file has
 *     to be guessed at
 *   ~/.cursor/projects/<cwd slug>/agent-transcripts/<id>/<id>.jsonl  one line
 *     per message: {role:'user'|'assistant', message:{content:[text |
 *     tool_use parts]}}, then {type:'turn_ended'} when a turn finishes — the
 *     end-of-turn signal. An assistant line with a tool_use is written once
 *     the tool has run; nothing marks a pending approval. Closing or
 *     reopening the chat rewrites the whole file (see tail()).
 *
 * The cwd slug is Cursor's own mangling of the path, so the file is found by
 * its chat id under any project folder. No token counts or context size are
 * written anywhere readable (store.db is encrypted), so the transcript
 * carries zeros and the cost panel reads $0. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const harness = require('./harness');

// arguments, the two pipeline artifacts and the run itself: ./harness.js
const { args, passthrough, writeState, appendUserTurn, appendAssistant, saveResumeId, envWithBins, run } =
  harness('cursor');
const projectsDir = path.join(os.homedir(), '.cursor', 'projects');
const ID_RE = /^[A-Za-z0-9-]{1,64}$/;

// the CLI installs into ~/.local/bin, which a non-login pane shell may lack
const env = envWithBins([path.join(os.homedir(), '.local', 'bin')]);

// ------------------------------------------------------ the transcript reader
// Cursor's tool names → Claude's, for the pane's status line; the rest
// (Read, Glob, Grep, …) already match or pass through under their own name
const TOOL_NAMES = { Shell: 'Bash', StrReplace: 'Edit' };
const toolName = (raw) => TOOL_NAMES[raw] || String(raw || 'tool');

const partsOf = (rec) => (rec && rec.message && Array.isArray(rec.message.content) ? rec.message.content : []);
// the marker Cursor puts after a reply whose reasoning it withheld
const textOf = (parts) => parts.filter((c) => c && c.type === 'text' && typeof c.text === 'string')
  .map((c) => c.text).join('').replace(/\s*\[REDACTED\]\s*$/, '').trim();
// the user line arrives wrapped: <timestamp>…</timestamp><user_query>…</user_query>
const queryOf = (text) => {
  const m = /<user_query>\s*([\s\S]*?)\s*<\/user_query>/.exec(text);
  return m ? m[1] : text;
};

let busy = false;
let msgN = 0;

function onRecord(rec) {
  const parts = partsOf(rec);
  if (rec.role === 'user') {
    const text = queryOf(textOf(parts));
    busy = true;
    appendUserTurn(text);
    writeState('UserPromptSubmit');
  } else if (rec.role === 'assistant') {
    const content = [];
    const text = textOf(parts);
    if (text) content.push({ type: 'text', text });
    const tools = parts.filter((c) => c && c.type === 'tool_use');
    for (const t of tools) content.push({ type: 'tool_use', name: toolName(t.name), input: t.input || {} });
    // the transcript must be complete *before* the Stop that makes hooks.js read it
    appendAssistant({
      id: 'cursor_' + Date.now() + '_' + (msgN++),
      model: args.model,
      content,
      usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    });
    // the tool has already run by the time its line is written, so the dot
    // moves on the call; there is no PostToolUse to report
    for (const t of tools) writeState('PreToolUse', { tool_name: toolName(t.name), tool_input: t.input || {} });
  }
}

/* The chat's transcript, under whichever project folder Cursor filed it. */
function findLog(id) {
  let names;
  try { names = fs.readdirSync(projectsDir); } catch { return null; }
  for (const n of names) {
    const file = path.join(projectsDir, n, 'agent-transcripts', id, id + '.jsonl');
    if (fs.existsSync(file)) return file;
  }
  return null;
}

/* The log's complete lines: its message lines, and whether it ends on a
 * turn_ended. */
function readLog(log) {
  let raw;
  try { raw = fs.readFileSync(log, 'utf8'); } catch { return null; }
  const lines = raw.split('\n');
  lines.pop(); // a line still being written
  const messages = [];
  let ended = false;
  for (const l of lines) {
    let rec;
    try { rec = JSON.parse(l); } catch { continue; }
    if (rec.role) { messages.push(rec); ended = false; } else if (rec.type === 'turn_ended') ended = true;
  }
  return { messages, ended };
}

/* Tail the transcript. Polling rather than fs.watch, for the reason
 * codex-agent.js polls. Cursor rewrites the whole file when a chat is closed
 * or reopened (old turn_ended lines go, texts can change),
 * so a byte offset would land mid-line: progress is counted in
 * message lines instead, which the rewrite keeps. A resumed chat's history is
 * already in our transcript, so it counts as read. */
function tail(log, resumedChat) {
  let done = resumedChat ? ((readLog(log) || { messages: [] }).messages.length) : 0;
  let size = -1;
  let mtime = 0;
  const tick = () => {
    let st;
    try { st = fs.statSync(log); } catch { return; }
    if (st.size === size && st.mtimeMs === mtime) return;
    size = st.size;
    mtime = st.mtimeMs;
    const now = readLog(log);
    if (!now) return;
    for (const rec of now.messages.slice(done)) onRecord(rec);
    done = Math.max(done, now.messages.length);
    if (now.ended && busy) { busy = false; writeState('Stop'); }
  };
  const timer = setInterval(tick, 400);
  return () => { clearInterval(timer); tick(); };
}

// --------------------------------------------------------------- the launch
/* A fresh pane gets its chat id up front, so the transcript to tail is known
 * by name. Failing that the launch stops here, visibly — a pane whose
 * transcript cannot be found would run with a dead status dot. */
const resumed = ID_RE.test(args.resume);
let chatId = resumed ? args.resume : '';
if (!chatId) {
  const r = spawnSync('cursor-agent', ['create-chat'], { env, encoding: 'utf8', timeout: 30000 });
  chatId = String(r.stdout || '').trim().split('\n').pop().trim();
  if (r.error || r.status !== 0 || !ID_RE.test(chatId)) {
    console.error('cursor agent: `cursor-agent create-chat` failed — '
      + ((r.error && r.error.message) || String(r.stderr || r.stdout || '').trim() || 'no chat id'));
    process.exit(1);
  }
}
saveResumeId(chatId);
writeState('SessionStart', { source: resumed ? 'resume' : 'startup' });

// --trust: the pane's folder is one the user opened as a SwarmEye workspace
const cursorArgs = ['--resume', chatId, '--trust'];
if (args.model) cursorArgs.push('--model', args.model);
// SwarmEye's "skip permissions"
if (args.yolo) cursorArgs.push('--force');
cursorArgs.push(...passthrough);

run({
  bin: 'cursor-agent',
  cliArgs: cursorArgs,
  env,
  // the transcript appears with the first prompt; the hunt lasts until then
  find: () => findLog(chatId),
  start: (log) => tail(log, resumed),
  // a turn cut off by the exit never gets its turn_ended; do not leave the pane busy
  onExit: () => { if (busy) writeState('Stop'); },
});

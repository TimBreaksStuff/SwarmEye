/* The shared half of the four CLI wrappers — codex-agent.js, grok-agent.js,
 * kiro-agent.js and cursor-agent.js. Each of those runs a foreign CLI as its
 * own child and tails whatever session file that CLI writes; everything except
 * the reading of that file is the same four times, and lives here:
 *
 *   - the arguments every wrapper takes (`--model`, `--yolo`, `--resume`,
 *     optionally `--system`; claude's `--settings` swallowed)
 *   - the two artifacts main/hooks/ watches — the hook-state file and the
 *     Claude-format transcript — and the `.session` file a restart resumes by
 *   - a PATH that reaches the CLI's own install folder
 *   - the run: spawn with the pane's tty, hunt for the session file, and on
 *     exit read it one last time before exiting with the child's code
 *
 * Plain Node, loaded by `node <wrapper>` — unlike opencode-plugin.js and
 * pi-extension.ts, which a foreign runtime loads and which therefore keep
 * their own copies of the writers (see ./README.md).
 *
 * Everything here is best-effort: a write that fails costs a panel reading,
 * never the agent, which is a separate process either way. */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

/* `name` picks the transcript folder (`<name>-transcripts`) and the message
 * id prefix; `system` says whether this CLI takes a role prompt at all — the
 * ones that do not pass `--system` through to the CLI untouched, as before. */
module.exports = function harness(name, { system = false } = {}) {
  // -------------------------------------------------------------- arguments
  const args = { model: '', system: '', yolo: false, resume: '' };
  const passthrough = [];
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--model') args.model = argv[++i] || '';
    else if (system && argv[i] === '--system') args.system = argv[++i] || '';
    else if (argv[i] === '--yolo') args.yolo = true;
    // the CLI's own session id, recorded next to the transcript of the pane
    // being restarted — only that CLI can reopen it
    else if (argv[i] === '--resume') args.resume = argv[++i] || '';
    // claude's --settings, which hooks/ appends to a launch it does not know
    // is foreign: swallow the flag *and its value* rather than passing junk on
    else if (argv[i] === '--settings') i++;
    else passthrough.push(argv[i]);
  }

  const sessionId = process.env.SWARMEYE_SESSION || '';
  const stateDir = process.env.SWARMEYE_STATE_DIR || '';
  // a restart resumes the previous pane's conversation, so its artifacts keep
  // the previous id — the cost tally continues instead of starting over
  const ownerId = process.env.SWARMEYE_CONTINUE_FROM || sessionId;
  const transcriptPath = stateDir && ownerId
    ? path.join(stateDir, '..', name + '-transcripts', ownerId + '.jsonl')
    : '';
  // the CLI names its own session and only it can resume by that id. Parked
  // next to the transcript for main/upstreams/launchkit.foreignResumeId to read at the
  // next relaunch.
  const sidPath = transcriptPath ? transcriptPath + '.session' : '';
  const cwd = process.cwd();
  try { if (transcriptPath) fs.mkdirSync(path.dirname(transcriptPath), { recursive: true }); } catch { /* best effort */ }

  // ------------------------------------------------ pipeline artifact writers
  /* The hook-state file main's HookMonitor watches: same payload shape Claude
   * Code's hooks pipe through `cat`, same atomic tmp+mv, last event wins. */
  function writeState(event, extra = {}) {
    if (!stateDir || !sessionId) return;
    const payload = JSON.stringify({
      hook_event_name: event,
      session_id: sessionId,
      transcript_path: transcriptPath,
      cwd,
      ...extra,
    });
    try {
      const file = path.join(stateDir, sessionId + '.json');
      fs.writeFileSync(file + '.tmp', payload);
      fs.renameSync(file + '.tmp', file);
    } catch { /* status degrades to heuristics; the agent itself is fine */ }
  }

  function appendLine(entry) {
    if (!transcriptPath) return;
    try { fs.appendFileSync(transcriptPath, JSON.stringify(entry) + '\n'); } catch { /* panels only */ }
  }

  /* What you asked. Nothing in the pipeline reads user turns — hooks/ only
   * ever counts assistant ones — but a transcript of answers alone would read
   * as half a conversation. */
  function appendUserTurn(text) {
    if (!text) return;
    appendLine({ type: 'user', timestamp: new Date().toISOString(), cwd, message: { role: 'user', content: text } });
  }

  /* One Claude-format assistant line — exactly the fields hooks/ reads on
   * Stop. `content` is the message's content array; `usage` its usage object,
   * SwarmEye's own swarmeye_* keys included. */
  function appendAssistant({ id, model, content, usage }) {
    appendLine({
      type: 'assistant',
      timestamp: new Date().toISOString(),
      cwd,
      message: { id: id || name + '_' + Date.now(), model, role: 'assistant', content, usage },
    });
  }

  function saveResumeId(id) {
    try { if (sidPath) fs.writeFileSync(sidPath, String(id)); } catch { /* resume only */ }
  }

  /* The environment with these folders put first on PATH — only the ones that
   * exist: a PATH entry pointing at nothing is how a spawn fails for the wrong
   * reason. A CLI that installs into ~/.local/bin is not found by a non-login
   * pane shell otherwise. */
  function envWithBins(dirs) {
    const found = dirs.filter((d) => { try { return fs.statSync(d).isDirectory(); } catch { return false; } });
    return found.length
      ? { ...process.env, PATH: [...found, process.env.PATH || ''].join(path.delimiter) }
      : process.env;
  }

  /* Run the CLI with the pane's tty and tail its session beside it.
   *
   * `find()` is polled every 400ms until it returns the session to read;
   * `start(found)` then begins tailing it and returns a stop function, which
   * the exit runs for one last read so the closing turn is not lost.
   * `huntMs` caps the hunt, so a session that never writes a file does not
   * leave a poller running; omitted, it lasts until found. `onExit` runs after
   * that last read, before the process exits with the child's code. */
  function run({ bin, cliArgs, env = process.env, find, start, huntMs, onExit }) {
    const child = spawn(bin, cliArgs, { stdio: 'inherit', env });
    let stop = null;
    const hunt = setInterval(() => {
      const found = find();
      if (!found) return;
      clearInterval(hunt);
      stop = start(found) || null;
    }, 400);
    if (huntMs) setTimeout(() => clearInterval(hunt), huntMs);

    child.on('error', (err) => {
      console.error(`${name} agent: could not start ${bin} — ${err.message}`);
      process.exit(1);
    });
    child.on('exit', (code, signal) => {
      clearInterval(hunt);
      if (stop) stop();
      if (onExit) onExit();
      process.exit(signal ? 1 : (code || 0));
    });
  }

  return {
    args, passthrough, sessionId, transcriptPath, cwd,
    writeState, appendLine, appendUserTurn, appendAssistant, saveResumeId, envWithBins, run,
  };
};

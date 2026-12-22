/* What every harness launch borrows, whoever serves the model: the shell-
 * safety check, a PATH that reaches nvm's node, which CLIs the agent's shell
 * can find, the adapter paths, and where each wrapper writes its transcripts.
 * Every launch command lands inside a single-quoted tmux command line, so a
 * token that fails SAFE_ARG_RE means "cannot launch", never a guess. */
const fs = require('fs');
const path = require('path');
const { toShellPath } = require('../platform');

// no quotes, $, backticks or backslashes: survives the single-quoted tmux command
const SAFE_ARG_RE = /^[^"'$`\\]+$/;

/* `node` is not reliably on PATH for the shell a launch command runs in. A
 * launch is a login shell, but not an interactive one, so it never reads
 * .bashrc — which is the only place nvm puts its node. The pane then died on
 * "node: command not found" the instant it opened, and tmux took the session
 * (and the message) down with it, so it just read [exited]. Hand the command
 * nvm's newest install as a PATH *suffix*: anything the shell already found
 * still wins, and the whole thing stays one `env`-prefixed command, which is
 * what the no-tmux `exec <cmd>` path needs. */
const NODE_PATH = 'PATH="$PATH:$(ls -d $HOME/.nvm/versions/node/*/bin 2>/dev/null | sort -V | tail -1)"';

/* Which CLI each bare harness actually runs. A missing one was invisible: the
 * launch died on "not found" before the pane drew a character, and tmux took
 * the session — and the message — down with it, so the pane just read
 * [exited]. The builders below ask this and return null instead, which
 * sessions.js already turns into a one-line explanation in the pane. */
const HARNESS_BIN = { clean: 'node', opencode: 'opencode', pi: 'pi', codex: 'codex', grok: 'grok', kiro: 'kiro-cli', cursor: 'cursor-agent' };

/* One shell line naming the harness binaries a launch would find (PtyManager
 * .init folds it into the tmux probe's round trip). It re-enters a *login*
 * shell first, because that is what a launch gets and exec() on Windows is a
 * plain `bash -c`: ~/.local/bin, where these CLIs install themselves, is on
 * one PATH and not the other, and probing the wrong shell reported both as
 * missing. node is looked up the way NODE_PATH resolves it, nvm install
 * included; the answers carry no digits, so the caller's tmux-version regex
 * can share the output. */
const TOOL_PROBE = '${SHELL:-/bin/bash} -lc \''
  + 'for b in opencode pi codex grok kiro-cli cursor-agent; do command -v $b >/dev/null 2>&1 && echo have:$b; done; '
  + 'command -v opencode >/dev/null 2>&1 && opencode mini -h 2>&1 | grep -q -e --standalone && echo have:opencode-mini; '
  + '{ command -v node >/dev/null 2>&1 || ls -d $HOME/.nvm/versions/node/*/bin/node >/dev/null 2>&1; }'
  + ' && echo have:node; true\'';

/* What that probe found, from its raw output. Until it has run — and whenever
 * the shell doesn't answer at all — every binary counts as present: a probe
 * that failed must never block a launch that would have worked. */
let found = null;
let opencodeMini = false;
const hasOpencodeMini = () => opencodeMini;
function setTools(out) {
  found = typeof out === 'string' && out
    ? new Set(Object.values(HARNESS_BIN).filter((b) => out.includes('have:' + b)))
    : null;
  // v2 moved the TUI to `opencode mini` and bare `opencode --model` prints help and
  // exits 0. Exit code is not the test: on v1 `mini` is a project path, so
  // `opencode mini -h` is global help and exits 0 — that launched
  // `opencode mini --standalone` and the pane died on the usage text. v2's
  // mini help is the one that names --standalone, the flag the launch uses.
  opencodeMini = !!(typeof out === 'string' && out.includes('have:opencode-mini'));
}

/* The binary this harness needs and the agent's shell cannot find, else null. */
function missingBin(harness) {
  const bin = HARNESS_BIN[harness];
  return bin && found && !found.has(bin) ? bin : null;
}

/* The skill folders a bare-harness launch carries (skills.js orSkillDirs),
 * narrowed to the ones every builder below can express — paths only, never
 * content, so the no-quotes rule stays satisfiable and a path it can't satisfy
 * is dropped rather than risked. Shared by all three so one toggle cannot mean
 * "loaded" in one harness and "missing" in another. */
function safeSkillDirs(skills) {
  return (skills || []).filter((d) => typeof d === 'string' && SAFE_ARG_RE.test(d));
}

/* An adapter's path as the agent's shell sees it. Packaged builds must run it
 * out of app.asar.unpacked (`agent/**` is already in build.asarUnpack) — the
 * substitution is a no-op in dev. Null when the path can't be expressed or
 * carries a character the tmux quoting can't survive. */
function adapterPath(file) {
  const p = toShellPath(path.join(__dirname, '..', '..', 'agent', file).replace('app.asar', 'app.asar.unpacked'));
  return p && SAFE_ARG_RE.test(p) ? p : null;
}

/* Where each harness's wrapper writes its transcripts, beside hook-state under
 * userData. Two readers, one list: foreignResumeId below reads the session id
 * parked next to a transcript, and hooks/ checks a path an agent *reports*
 * against these directories before opening it — a harness missing from here
 * has no cost or context panel at all, which is how codex and grok panes went
 * without one. */
const TRANSCRIPT_DIRS = {
  clean: 'clean-transcripts',
  opencode: 'opencode-transcripts',
  pi: 'pi-transcripts',
  codex: 'codex-transcripts',
  grok: 'grok-transcripts',
  kiro: 'kiro-transcripts',
  cursor: 'cursor-transcripts',
};

/* A restart resumes by ids that land on a shell command line; re-checked here. */
const RESUME_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/* The harness's own session id, as its adapter recorded it next to the
 * transcript of the pane being restarted. Null when there is nothing to
 * resume — a pane that never got that far, a harness whose id file was never
 * written, or the clean agent, which parks none because its conversation is
 * that transcript — and the caller then launches fresh rather than failing. */
function foreignResumeId(stateDir, harness, oldSessionId) {
  if (!RESUME_ID_RE.test(oldSessionId || '')) return null;
  const dir = harness === 'clean' ? null : TRANSCRIPT_DIRS[harness];
  if (!dir) return null;
  try {
    const id = fs.readFileSync(path.join(stateDir, '..', dir, oldSessionId + '.jsonl.session'), 'utf8').trim();
    return RESUME_ID_RE.test(id) ? id : null;
  } catch { return null; }
}

/* 'pi:<id>' -> '<id>'; null for another prefix or an id that fails `re`. */
const decoder = (prefix, re) => (value) => {
  if (typeof value !== 'string' || !value.startsWith(prefix)) return null;
  const id = value.slice(prefix.length);
  return re.test(id) ? id : null;
};

/* The launch command for agent/clean.js, whoever serves the model. `url` is the
 * endpoint when it is not OpenRouter; `effort` its --reasoning-effort. The
 * caller has checked the slug, the url and its own key. Packaged builds run the
 * script out of app.asar.unpacked: shell node cannot read inside the asar. */
function cleanCommand(slug, { system, yolo, skills } = {}, { url, effort } = {}) {
  if (missingBin('clean')) return null;
  const script = toShellPath(path.join(__dirname, '..', '..', 'agent', 'clean.js').replace('app.asar', 'app.asar.unpacked'));
  if (!script || !SAFE_ARG_RE.test(script)) return null;
  if (system && !SAFE_ARG_RE.test(system)) return null;
  let cmd = `env ${NODE_PATH} ${url ? `SWARMEYE_API_URL="${url}" ` : ''}node "${script}" --model ${slug}`;
  if (effort) cmd += ` --reasoning-effort ${effort}`;
  if (system) cmd += ` --system "${system}"`;
  if (yolo) cmd += ' --yolo';
  for (const dir of safeSkillDirs(skills)) cmd += ` --skill "${dir}"`;
  return cmd;
}

module.exports = {
  decoder, cleanCommand,
  SAFE_ARG_RE, NODE_PATH, TOOL_PROBE, TRANSCRIPT_DIRS, RESUME_ID_RE,
  setTools, missingBin, hasOpencodeMini, safeSkillDirs, adapterPath, foreignResumeId,
};

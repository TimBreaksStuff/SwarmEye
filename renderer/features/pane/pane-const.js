/* ---- Pane: option state, mode/model tables, and the pure formatters ----
 *
 * Split out of the one 2416-line pane.js. The pane's vocabulary — the ⌨ Options mirrors app.js pushes in, the Claude
 * mode/model/effort tables launcher.js and the Options panel also read, the
 * tool sets behind the right-sizing offer, and the small formatters. Nothing
 * here touches a Pane instance.
 */

// "Show last command in pane header" option in ⌨ Options — off by default;
// app.js owns persistence, this just gates whether syncInitialCommandHeader
// reveals the row it fills in on every pane
export let showInitialCommand = false;

// "Auto-organize agent windows" option in ⌨ Options — on by default; when off,
// the → / ↓ split buttons are how the user places new agents themselves, so
// they only make sense to show while auto-organize is off
export let autoOrganize = true;

// "Default agent permissions: auto" option in ⌨ Options — mirrored here by
// app.js, which owns it, rather than read back over IPC: autoAcceptDialogs is
// the only consumer and it used to pull the whole config across the boundary
// to answer one boolean
export let skipPermissions = false;

// "Claude diff sidebar" option in ⌨ Options — off by default. Claude Code
// opens its own live git-diff panel down the right half of the terminal, and
// there is no setting, flag or env var that turns it off: the only switch is
// its /diff command. So closeDiffPanel types that once per pane when this is
// off, which is why the flag lives here rather than in main — the buffer scan
// that decides must not wait on IPC, same as skipPermissions
export let claudeDiffPanel = false;

// longest agent name a rename can produce — the header row has one line of
// room, and anything longer only ever showed as ellipsis
export const NAME_MAX = 20;

// every header glyph is drawn the same way — one stroke weight, one grid, so a
// pane header reads as one row of icons rather than mono arrows beside SVGs
export const icon = (paths) =>
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" '
  + 'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + paths + '</svg>';

/* ---- cost & context panel ---- */

// "Show cost & context panel" option in ⌨ Options — off by default, since the
// panel costs every pane two rows of terminal height
export let showUsagePanel = false;
// every pane currently alive — the reclaim pass and the teardown walk it
export const livePanes = new Set();

// Claude Code compacts against a 200k window; a session that ever reports a
// bigger prompt than that is plainly running on the 1M one, so the meter
// re-scales itself instead of guessing per model id.
export const CONTEXT_WINDOW = 200000;
export const CONTEXT_WINDOW_LARGE = 1000000;
// past this many tokens the context meter turns red, whatever the window
export const CONTEXT_HOT = 100000;

/* Claude Code's own Task subagents. They are invisible in a terminal — the
 * parent's pane is where all of their output lands — so the `Task` calls the
 * hook stream already reports are kept in their own short list, which is what
 * the header chip counts. Their own tool calls never reach us: a subagent runs
 * in its own context and fires no hooks of its own, so "what it is doing" is
 * not answerable, only "it is still running". */
export const SUBAGENTS_MAX = 20;

/* Calls started but not yet reported back. Parallel tool use is normal, a lost
 * PostToolUse is not rare, and this only has to stay bounded. */
export const OPEN_CALLS_MAX = 24;

/* Asking a live agent to stop editing — the fallback behind picking `plan` in
 * the mode dropdown, for when the Shift+Tab cycle cannot land it. Deliberately
 * plain English sent as a normal message: SwarmEye cannot *enforce* read-only
 * without per-tool permissions, which agents only pick up at launch, so this
 * is a request — and the dropdown says so rather than implying a lock. */
export const READ_ONLY_ASK =
  'Please stop editing for now: do not use Edit, Write, MultiEdit or NotebookEdit, '
  + 'and do not run any command that changes files. Read and report only, until I say otherwise.';
export const READ_ONLY_LIFT = 'You can edit files again — the read-only request is lifted.';

/* How long the agent has been blocked, in the coarsest unit that is still true:
 * the question this answers is "40 seconds or 40 minutes", never the seconds. */
export function fmtWait(ms) {
  const min = Math.floor(ms / 60000);
  if (min < 1) return '<1m';
  if (min < 60) return min + 'm';
  return Math.floor(min / 60) + 'h ' + (min % 60) + 'm';
}

/* Claude Code's permission prompt arrives as a sentence — "Claude needs your
 * permission to use Edit" — long enough to push the agent's name out of its
 * own header. The header asks the question; the sentence stays in the tooltip.
 * Anything that is not a permission prompt passes through unchanged. */
export function promptLabel(message) {
  const m = /permission to use (.+?)\.?\s*$/i.exec(message || '');
  return m ? `Allow ${m[1]}?` : message || '';
}

/* ---- right-sizing the model ----
 *
 * Tools that only look. An agent that has made this many calls in a row
 * without touching a file is reading, and reading is work a cheaper tier does
 * about as well — the first rule in CLAUDE.md's cost list, which the app has
 * so far only documented. Bash is deliberately absent: it can do anything,
 * including write, so it ends a streak rather than extending it.
 *
 * The streak, not the turn count, is the signal: it resets the moment the
 * agent edits something, so an agent that reads for a while and then starts
 * building never gets the offer. */
export const READ_ONLY_TOOLS = new Set(['Read', 'Grep', 'Glob', 'NotebookRead', 'WebFetch', 'WebSearch']);
export const RIGHTSIZE_MIN_CALLS = 12;

/* Roles that are Opus *because* they read and judge — a Reviewer or a Planner
 * doing nothing but reading is the job being done right, not a tier to save
 * on, so the streak says nothing about them. */
export const RIGHTSIZE_SKIP_ROLES = new Set(['reviewer', 'planner']);

export function fmtTokens(n) {
  if (!n) return '0';
  if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + 'M';
  if (n >= 1000) return (n / 1000).toFixed(n >= 10000 ? 0 : 1) + 'k';
  return String(Math.round(n));
}

export function fmtCost(n) {
  if (!n) return '$0';
  if (n < 0.01) return '<$0.01';
  return '$' + n.toFixed(n >= 100 ? 0 : 2);
}

export const IDLE_AFTER_MS = 2500;
// output arriving this soon after a keystroke/mouse report is its echo, not
// the agent working — typing or clicking must not light the busy indicator
export const INPUT_ECHO_MS = 400;

// How many glyph-atlas pages a pane's GPU renderer may fill before the atlas is
// thrown away and rebuilt (Pane.attachWebgl explains why), and the shortest gap
// between two of those rebuilds — a screen that genuinely needs many pages must
// not clear on every frame.
export const ATLAS_PAGE_LIMIT = 3;
export const ATLAS_CLEAR_MIN_MS = 10000;

/* How many panes may hold a GPU renderer at once. Chromium kills the oldest
 * WebGL context once a page holds too many, which is how a pane ends up
 * drawing nothing at all. The off-screen reclaim in app.js covers panes in
 * other workspaces; this covers the other half — a single workspace holding
 * more panes than the browser has contexts for.
 *
 * Measured on this build (Electron 38, 2026-08-30): the 14th context logs
 * "Too many active WebGL contexts. Oldest context will be lost." A disposed
 * context is not handed back at once either — a run of panes closed and
 * reopened warns while the old ones are still being collected — so the budget
 * sits well under that ceiling rather than on it. Panes past it draw on the
 * DOM renderer, which is what they would have got anyway once Chromium
 * started killing contexts, only without taking someone else's with them. */
export const MAX_WEBGL_PANES = 10;
export const webglPanes = new Set(); // the panes currently holding one

// Saying this at the end of a dictated phrase submits it: the phrase itself is
// stripped, dictation stops and Enter is pressed. Trailing punctuation is
// allowed because whisper ends most utterances with a full stop.
export const DICTATE_SUBMIT = /[\s,]*\bsend it\b[\s.!?,]*$/i;
// gap before Enter so it lands as its own keystroke rather than part of the
// pasted chunk — the same reason tryInjectPrompt (app.js) splits its writes
export const DICTATE_SUBMIT_DELAY_MS = 150;

/* Claude permission modes. There is no "set mode" API for a running claude —
 * the only control is Shift+Tab cycling — so we read the current mode from
 * the footer it draws above the input box and step the cycle until it shows
 * the one the user picked. */
export const MODES = [
  ['default', 'manual'],
  ['acceptEdits', 'accept edits'],
  ['plan', 'plan'],
  ['bypass', 'auto'],
];
export const MODE_TIP = 'Claude mode — switches by cycling Shift+Tab in the agent';
export const MODE_MARKERS = [
  ['bypass', /bypass(?:ing)? permissions/i],
  ['plan', /plan mode on/i],
  ['acceptEdits', /accept edits on/i],
];

/* Dialogs that stall a session waiting for a human even with auto mode on, as
 * [one-shot pane flag, buffer marker] — see Pane.autoAcceptDialogs.
 *
 * trust: the first-run "Do you trust the files in this folder?" boundary,
 *   which --dangerously-skip-permissions does NOT suppress; claude
 *   pre-highlights "1. Yes, proceed".
 * bypass: the machine-local, one-time-ever "WARNING: Claude Code running in
 *   Bypass Permissions mode" notice, shown the first time a user ever enters
 *   bypass mode on this machine and remembered afterwards; "Yes, I accept" is
 *   pre-highlighted. Without this, opting into auto mode stalls the agent on
 *   exactly the human approval the user asked to skip. */
export const AUTO_ACCEPT_DIALOGS = [
  ['trustDialogHandled', /do you trust the files in this folder/i],
  ['bypassDialogHandled', /running in Bypass Permissions mode/i],
];
/* The model and effort tables, filled from main at boot.
 *
 * `main/models.js` owns them. The renderer used to keep its own copy of both
 * lists — same values, and the labels existed only here — so a new tier meant
 * two edits in two processes and there was nothing to catch it if you did one.
 * Roles have always worked this way (`roles:list`); this is the same, over
 * `models:list`.
 *
 * They are `let`-free on purpose: every select in the app holds a reference to
 * *these* arrays, and `openrouter.js` splices catalog rows straight into
 * `MODELS`, which is why a key saved mid-session reaches every picker. Filling
 * them in place keeps all of that true. `boot.js` calls `installModels` before
 * a single feature module is imported, because the launch card and the Options
 * panel build their selects the moment they are evaluated.
 *
 * Every label names who is billed. An OpenRouter row sits in the same list and
 * costs money per token on a key you pasted, while these run on the Claude
 * subscription — worth a few characters of width, since the two kinds of row
 * are otherwise just names in one dropdown. */
export const MODELS = [];
export const EFFORTS = [];

export function installModels({ models, efforts }) {
  if (!Array.isArray(models) || !models.length) throw new Error('models:list returned no models');
  if (!Array.isArray(efforts) || !efforts.length) throw new Error('models:list returned no efforts');
  MODELS.length = 0;
  MODELS.push(...models);
  EFFORTS.length = 0;
  EFFORTS.push(...efforts);
}
export const SHIFT_TAB = '\x1b[Z';
export const MODE_STEP_MS = 300; // redraw grace between Shift+Tab presses

// matches a menu line like "  1. Yes" or "❯ 2. No" — group 1 is the leading
// whitespace/cursor marker (excluded from the clickable range), group 2 the digit
export const MENU_OPTION_RE = /^(\s*(?:[❯›>*]\s*)?)(\d{1,3})\.\s+\S.*$/;
// a work burst at least this long that then goes quiet = "agent finished"
export const FINISHED_MIN_WORK_MS = 5000;

/* Dropped files arrive with host-OS paths. Agents run in WSL on Windows, so
 * drive letters and \\wsl$ UNCs are rewritten to their WSL form; POSIX paths
 * (macOS port) pass through untouched. */
function agentPath(p) {
  const drive = /^([A-Za-z]):[\\/](.*)$/.exec(p);
  if (drive) return '/mnt/' + drive[1].toLowerCase() + '/' + drive[2].replace(/\\/g, '/');
  const unc = /^\\\\wsl(?:\$|\.localhost)\\[^\\]+(\\.*)$/.exec(p);
  if (unc) return unc[1].replace(/\\/g, '/');
  return p;
}

/* Every file a drop carries, as agent-side paths a shell can take verbatim —
 * quoted where the path has a space. Used by the terminal drop target, which
 * bails when it comes back empty. */
export function droppedPaths(e) {
  return [...e.dataTransfer.files]
    .map((f) => window.swarm.pathForFile(f))
    .filter(Boolean)
    .map(agentPath)
    .map((p) => (/\s/.test(p) ? `"${p}"` : p));
}

/* "claude-opus-4-8" -> "Opus 4.8", "claude-3-5-sonnet-20241022" -> "Sonnet
 * 3.5". Best-effort: drops the claude- prefix and any trailing date stamp,
 * then puts the family name first and joins version numbers with a dot —
 * covers both the new (name-first) and legacy (numbers-first) id shapes. */
export function prettyModelName(id) {
  if (!id || typeof id !== 'string') return null;
  // an OpenRouter slug ('qwen/qwen3-coder-flash') — the tail is the readable
  // part. Never /^opus/, so the right-sizing offer stays Claude-only.
  if (id.includes('/')) return id.split('/').pop();
  const tokens = id.replace(/^claude-/, '').split('-')
    .filter((t) => t && !/^\d{8}$/.test(t) && t !== 'latest');
  if (!tokens.length) return id;
  const words = tokens.filter((t) => /[a-z]/i.test(t));
  const nums = tokens.filter((t) => /^\d+$/.test(t));
  if (!words.length) return tokens.join(' ');
  const family = words[words.length - 1]; // legacy ids put numbers before the family name
  const label = family.charAt(0).toUpperCase() + family.slice(1);
  return nums.length ? `${label} ${nums.join('.')}` : label;
}

/* ---- the option flags, and the only way to move them ----
 *
 * These six are read all over this folder and written by exactly one caller,
 * the Options panel, through Pane's statics. They used to be plain `let`s that
 * pane.js assigned to across the file boundary, which the shared script scope
 * allowed and a module does not. The setters are the same writes with a name.
 */

export function setShowInitialCommand(on) { showInitialCommand = !!on; }
export function setAutoOrganize(on) { autoOrganize = !!on; }
export function setSkipPermissions(on) { skipPermissions = !!on; }
export function setClaudeDiffPanel(on) { claudeDiffPanel = !!on; }
export function setShowUsagePanel(on) { showUsagePanel = !!on; }

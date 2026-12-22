/* The launch side of the hooks: the settings file every agent runs with, a
 * scoped agent's own one, the command-line wrap (claudeCmd) and the per-launch
 * token it mints — and the two checks on what a state file may claim, which
 * rest on that token and on the launch's cwd (ownerOf, safeTranscript).
 * HookMonitor methods, attached in index.js. */

const { app } = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const config = require('../config');
const { readJsonState } = require('../jsonstate');
const launchkit = require('../upstreams/launchkit');
const { claudeProjectDirName } = require('../sessions');
const { toShellPath } = require('../platform');

/* PostToolUse is here to close a call PreToolUse opened: it is what tells the
 * pane a Task subagent has finished, which PreToolUse alone cannot. It costs
 * one more hook write per tool call and says nothing about working / waiting
 * — the renderer treats it as "still working", like PreToolUse. */
const HOOK_EVENTS = ['UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Notification', 'Stop', 'SessionStart'];

/* Every agent writes into the same hook-state dir and names its own file, so
 * the name alone proved nothing: a session's id is its tmux name, which any
 * agent can read out of `tmux ls`, and writing <victim>.json there forged that
 * victim's Stop / Notification / closing summary — which the lead agent's pane
 * then acts on. So each launch gets a random token, the file is named
 * <sessionId>-<token>.json, and a name whose token doesn't match the one this
 * launch was given is somebody else's forgery. Hex only: SWARMEYE_SESSION is
 * interpolated into a single-quoted tmux command. */
const TOKEN_BYTES = 12;
const TOKEN_RE = new RegExp(`^[0-9a-f]{${TOKEN_BYTES * 2}}$`);

/* The token proves *who* wrote the state file; it says nothing about what is
 * inside it. `transcript_path` is one of those fields, and everything below
 * opens it — fs.read on macOS, wc -c / tail -c inside WSL on Windows — from a
 * main process that is scoped to nothing. An agent restricted to its own
 * subtree could name ~/.ssh/config there and have its size, its existence and
 * its contents come back as that pane's cost panel and closing summary, or
 * name another session's transcript and misattribute its spend. So a path is
 * used only when its name looks like a transcript and it sits in a directory
 * this session is entitled to (see safeTranscript).
 *
 * A conversation uuid, or the <sessionId>-<token> the foreign harnesses name
 * their own file after, plus the .<n> a clean-agent /clear rotation adds.
 * No dot or separator of its own, so a name that matches cannot climb out of
 * the directory it was checked against. */
const TRANSCRIPT_NAME_RE = /^[A-Za-z0-9_-]{8,64}(\.\d{1,4})?\.jsonl$/;

/* The app's own harness transcripts, written beside hook-state under userData
 * (see agent/clean.js, agent/opencode-plugin.js, agent/pi-extension.ts,
 * agent/codex-agent.js, agent/grok-agent.js). The list is launchkit.js's, not
 * a second copy: this one had three of the five, and a wrapper whose directory
 * is missing has every one of its Stop events dropped as out of bounds — no
 * tokens, no context, no cost, which is what codex and grok panes got. */
const HARNESS_TRANSCRIPT_DIRS = Object.values(launchkit.TRANSCRIPT_DIRS);

const settingsMethods = {
  /* An agent scoped to a subtree (main/scope.js) needs deny rules nobody else
   * has, so it gets a settings file of its own: the same hooks every agent
   * runs, plus its own permissions. Everyone else keeps the shared file.
   *
   * A write failure throws rather than falling back — the caller is inside
   * spawn's try, and an agent that believes it is scoped and is not is worse
   * than a launch that refuses. */
  scopedSettingsFile(sessionId, denyEdit) {
    if (!denyEdit || !denyEdit.length) return this.settingsFile;
    const file = path.join(app.getPath('userData'), `hook-settings-${sessionId}.json`);
    fs.writeFileSync(file, JSON.stringify({ hooks: this.hookSpec || {}, permissions: { deny: denyEdit } }, null, 2), 'utf8');
    return file;
  },

  /* Those files outlive their launch on purpose: claude reads --settings once
   * at startup, and an agent that survived the app in tmux is reattached, not
   * relaunched. So this drops the ones whose session is gone rather than the
   * lot — unlike hook-state above, which must not replay as fresh events. */
  sweepScopedSettings() {
    const live = config.load().sessions || {};
    const dir = app.getPath('userData');
    for (const f of fs.readdirSync(dir)) {
      const m = /^hook-settings-(.+)\.json$/.exec(f);
      if (!m || live[m[1]]) continue;
      try { fs.unlinkSync(path.join(dir, f)); } catch { /* it can stay */ }
    }
  },

  /* Wrap the claude command line so its hooks know where to report.
   * Returns baseCmd unchanged when hook paths can't be expressed safely
   * (they end up inside a single-quoted tmux command) — but throws for a
   * scoped agent, whose deny rules would be lost with them.
   *
   * `settings: false` keeps the env and drops the flag: an opencode or pi
   * launch reports through the same env vars (its adapter writes the state
   * file itself) but rejects `--settings` outright — opencode prints its
   * usage and exits 1, pi answers "Unknown option". The clean agent tolerates
   * the flag, so it still takes the default. */
  claudeCmd(sessionId, baseCmd, { settings: withSettings = true, denyEdit } = {}) {
    const stateDir = toShellPath(this.stateDir);
    const settings = toShellPath(this.scopedSettingsFile(sessionId, denyEdit));
    if (!stateDir || !settings || /'/.test(stateDir + settings)) {
      if (denyEdit && denyEdit.length) throw new Error('cannot scope this agent: the app data path is not shell-safe');
      return baseCmd;
    }
    // one fresh token per launch, minted only once the command is actually
    // going out — a relaunch retires the old one, so a state file left by the
    // previous incarnation can't speak for this one either
    const token = crypto.randomBytes(TOKEN_BYTES).toString('hex');
    this.tokens.set(sessionId, token);
    this.persistTokens();
    const env = `env SWARMEYE_SESSION=${sessionId}-${token} SWARMEYE_STATE_DIR="${stateDir}" `;
    return withSettings ? `${env}${baseCmd} --settings "${settings}"` : `${env}${baseCmd}`;
  },

  /* Which session a state file speaks for, or null when nothing proves it. The
   * writer names the file after its own $SWARMEYE_SESSION, which is
   * <sessionId>-<token>: an agent can read any other agent's id, but not the
   * token that launch was handed, so a name that doesn't match the token on
   * record is a forgery and never becomes an event. */
  ownerOf(filename) {
    const cut = filename.lastIndexOf('-');
    if (cut < 0) return null;
    const id = filename.slice(0, cut);
    return this.tokens.get(id) === filename.slice(cut + 1, -'.json'.length) ? id : null;
  },

  /* The transcript path a state file reported, or null when this session has
   * no business reading it — see TRANSCRIPT_NAME_RE above for why.
   *
   * Both platforms check the path in the spelling readNew will use: on Windows
   * that is the WSL one, which is also why Claude's own project dir is matched
   * by suffix rather than spelled out — that directory lives inside WSL and
   * this process cannot see the home it hangs off. The munged cwd in it is
   * this session's own, so another session's conversation is not a match
   * either. The app's harness dirs are ours, so those are exact.
   *
   * The path is normalised before it is checked and the normalised one is what
   * the caller uses, so no '..' can mean something different afterwards. */
  safeTranscript(sessionId, p) {
    if (typeof p !== 'string' || !p) return null;
    const full = path.posix.normalize(p);
    if (!TRANSCRIPT_NAME_RE.test(path.posix.basename(full))) return null;
    const dir = path.posix.dirname(full);
    const meta = (config.load().sessions || {})[sessionId];
    if (meta && meta.cwd && dir.endsWith('/.claude/projects/' + claudeProjectDirName(meta.cwd))) return full;
    const userData = app.getPath('userData');
    if (HARNESS_TRANSCRIPT_DIRS.some((d) => dir === toShellPath(path.join(userData, d)))) return full;
    this.debugLog('[hooks] dropped event for ' + sessionId + ': transcript path out of bounds');
    return null;
  },

  /* Tokens outlive the app for the same reason the totals do: closing SwarmEye
   * leaves the agent running in tmux with the SWARMEYE_SESSION it was launched
   * with, and a reattached agent that can't prove who it is would have every
   * one of its events dropped. Its own file rather than config.json — this is
   * main's bookkeeping, and nothing outside hooks needs to read it. */
  restoreTokens() {
    const saved = readJsonState(this.tokensFile, null);
    for (const [id, tok] of Object.entries(saved || {})) {
      // a hand-edited or corrupt file must not seed a token that isn't hex:
      // it comes back out as a filename this process then trusts
      if (typeof tok === 'string' && TOKEN_RE.test(tok)) this.tokens.set(id, tok);
    }
  },

  persistTokens() {
    try {
      fs.writeFileSync(this.tokensFile + '.tmp', JSON.stringify(Object.fromEntries(this.tokens)));
      fs.renameSync(this.tokensFile + '.tmp', this.tokensFile);
    } catch (err) {
      this.debugLog('[hooks] token persist failed: ' + err.message);
    }
  },
};

module.exports = { HOOK_EVENTS, settingsMethods };

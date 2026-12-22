/* Pane: one terminal card (DOM + xterm + addons). Import it from index.js,
 * which is the copy with the prototype mixins applied.
 *
 * Still a classic script, deliberately: other classic scripts read Pane's
 * statics (app.js constructs it; launcher.js and openrouter.js read
 * MODES/MODELS/EFFORTS), and a classic script cannot
 * import from a module.
 *
 * What is left here is the class shell: the constructor — pane state, then
 * the build steps in their load-bearing order (buildHeader, buildSearchRow,
 * buildSubheader, buildUsagePanel, buildTerm) — mode steering, the write and
 * focus paths, close, teardown, and the statics. The steps and every other
 * method group live beside it in pane-header.js, pane-term.js,
 * pane-status.js, pane-usage.js, pane-git.js and pane-scan.js, re-attached
 * with Object.assign(Pane.prototype, ...); index.js imports them before it
 * re-exports the class. */

import { Confirm } from '../../lib/confirm.js';
import { elt } from '../../lib/dom.js';
import { toast } from '../../lib/toast.js';
import { DICTATE_SUBMIT_DELAY_MS, MAX_WEBGL_PANES, MODE_STEP_MS, READ_ONLY_ASK, READ_ONLY_LIFT, SHIFT_TAB, livePanes, setAutoOrganize, setClaudeDiffPanel, setShowInitialCommand, setShowUsagePanel, setSkipPermissions, webglPanes } from './pane-const.js';
import { DEFAULT_FONT_SIZE, DEFAULT_FONT_WEIGHT, getDefaultFontSize, getDefaultFontWeight, getMinContrast, getMonoFont, setDefaultFontSize, setDefaultFontWeight, setMonoFont, setXtermTheme } from './pane-theme.js';

export class Pane {
  /**
   * @param {object} session {id, num, agentName, workspaceName, cwd, persistent, lastCommand}
   * @param {object} handlers {onClose, onMaximize, onResize, onRename,
   *                           onRestart, onFocus, onStatusChange,
   *                           onShortcut, onSplit, setLastCommand}
   */
  constructor(session, handlers) {
    this.session = session;
    this.handlers = handlers;
    this.exited = false;
    this.detached = false;
    this.exitCode = null;
    this.attention = false;
    this.working = false;
    this.trustDialogHandled = false; // one-shot: auto-accept the folder-trust dialog at most once per session
    this.bypassDialogHandled = false; // one-shot: auto-accept the bypass-permissions warning at most once per session
    this.hookAlive = false; // true once Claude Code hook events flow — they replace the output-timing heuristics
    this.awaitingPrompt = false; // true while the agent is blocked on the user (Notification hook, cleared on the next turn)
    this.promptAnswerable = false; // true while a numbered yes/no menu is actually on screen — with awaitingPrompt, gates the ✓/✕ quick-respond buttons
    this.statusText = ''; // what the hooks say the agent is doing right now (the permission message / 'done'; empty mid-turn)
    this.lastInputAt = 0; // last keystroke/mouse report — its echo must not read as agent activity
    this.idleTimer = null;
    this.writeSeq = 0; // bumped on every buffer change, so consumers can memoize reads
    this.screenEl = null; // .xterm-screen and its rect, memoized for the wheel path (cellAt)
    this.screenRect = null;

    // cost & context panel state — usage arrives per turn from the hooks'
    // transcript read (UsageUpdate); the rest is derived from hook events.
    // A reattached session brings its totals back with it, so the panel is
    // populated before this agent's next turn ever runs.
    this.usage = session.usage || null;
    this.openCalls = []; // calls started and not yet reported back — tools run in parallel
    this.subagents = []; // Task calls: {desc, t, ms, done}
    this.planAsked = false; // plan mode was picked but could not be set, so it was asked for in words instead
    this.turnStartedAt = 0; // when the agent started working, 0 while it isn't
    this.waitingSince = 0; // when it started waiting on the user, 0 while it isn't
    /* on screen = this pane is in the grid the user is looking at. app.js
     * keeps it honest (setOnScreen, from syncRendererReclaim). Two things
     * read it: the settle-time scans below, which skip the header chips
     * nobody can see, and main's pty batching, which slows down for the
     * sessions behind it. */
    this.onScreen = true;
    this.chipsStale = false; // a scan was skipped while off screen — run it on the way back
    this.lastFocusAt = session.createdAt || Date.now(); // renderer budget: least-recently-focused loses its context first
    livePanes.add(this);

    this.el = elt('section', 'pane');
    this.el.dataset.sessionId = session.id;

    // header row (pane-header.js) — returns the upstream label the footer reuses
    const { header, upstream } = this.buildHeader(session, handlers);

    // search row (pane-term.js; hidden until toggled)
    const searchButtons = this.buildSearchRow();

    // last-command row under the header (pane-header.js)
    this.buildSubheader(session);

    this.termEl = elt('div', 'pane-term');

    // cost & context footer (pane-usage.js)
    this.buildUsagePanel(upstream);

    this.el.append(header, this.subheaderEl, this.searchEl, this.termEl, this.usageEl);
    this.syncInitialCommandHeader();
    this.syncUsagePanel();

    // xterm, its addons and every listener on it (pane-term.js)
    this.buildTerm(session, handlers, searchButtons);
  }

  /* ---- status: exited > attention > working/idle ---- */

  get status() {
    if (this.exited) return 'exited';
    if (this.attention) return 'attention';
    return this.working ? 'working' : 'idle';
  }

  /* ---- claude permission mode ---- */

  /* The dropdown as the user drives it — setMode is the mechanism, this is the
   * intent, and `plan` is the one mode with a fallback: when the switch cannot
   * be made (a dialog is up, the agent is mid-turn) the same thing is asked for
   * in words, which the agent can ignore — so the select says `plan (asked)`
   * rather than claiming plan mode it did not get. */
  async pickMode(target) {
    // clean agents: the pick is a /yolo command, not a Shift+Tab dance
    if (this.viaClean) {
      this.say('/yolo ' + (target === 'bypass' ? 'on' : 'off'));
      this.modeSel.value = target === 'bypass' ? 'bypass' : 'default'; // no-op user-driven, honest when a launch drives it
      return;
    }
    const wasAsked = this.planAsked;
    this.planAsked = false;
    const asking = target === 'plan';
    const switched = await this.setMode(target, { quiet: asking });
    if (asking && !switched) {
      this.planAsked = true;
      this.say(READ_ONLY_ASK);
      toast(`could not set plan mode — asked ${this.session.agentName} to stop editing instead`, { error: true });
    } else if (wasAsked && !asking) {
      this.say(READ_ONLY_LIFT); // the request stands until it is taken back in words
    }
    this.syncMode();
  }

  /* Type a line into the agent and submit it, the way the message box does. */
  say(text) {
    window.swarm.writeSession(this.session.id, text);
    setTimeout(() => {
      if (!this.exited) window.swarm.writeSession(this.session.id, '\r');
    }, DICTATE_SUBMIT_DELAY_MS);
  }

  /* Step Shift+Tab until the footer shows the target. One full lap is at
   * most 4 presses; if the target never appears (bypass not enabled, or a
   * dialog is eating keys) walk on back to where we started. Returns whether
   * the target was reached, so a caller applying a saved default can lap
   * again; `quiet` suppresses the toast on those non-final attempts. */
  async setMode(target, { quiet = false } = {}) {
    if (this.exited || this.modeBusy) return false;
    this.modeBusy = true;
    // only refocus the terminal if this pane had focus to begin with (the
    // user-picked dropdown case) — a prompted launch's setMode must
    // not steal the keyboard from whatever pane the user is typing in
    const hadFocus = this.el.contains(document.activeElement);
    try {
      const start = this.detectMode();
      let mode = start;
      for (let i = 0; i < 4 && mode !== target; i++) {
        window.swarm.writeSession(this.session.id, SHIFT_TAB);
        await new Promise((r) => setTimeout(r, MODE_STEP_MS));
        mode = this.detectMode();
      }
      if (mode !== target) {
        for (let i = 0; i < 4 && mode !== start; i++) {
          window.swarm.writeSession(this.session.id, SHIFT_TAB);
          await new Promise((r) => setTimeout(r, MODE_STEP_MS));
          mode = this.detectMode();
        }
        if (!quiet) {
          toast(target === 'bypass'
            ? 'auto mode is off in this agent — enable it in ⌨ Options, then restart the agent'
            : 'could not switch mode — is claude showing a dialog?', { error: true });
        }
      }
      this.modeSel.value = mode;
      return mode === target;
    } finally {
      this.modeBusy = false;
      if (hadFocus) this.term.focus();
    }
  }

  /* ---- close with confirm ---- */

  requestClose() {
    if (this.exited) {
      this.handlers.onClose(this);
      return;
    }
    // the app-wide Confirm, like ↻ and → Haiku above: arming this ✕ disarms
    // any other armed control, and one arm window everywhere
    const fired = Confirm.armOrFire(this.btnClose, 'close:' + this.session.id, () => {
      this.handlers.onClose(this);
    });
    if (!fired) {
      this.btnClose.dataset.tip = 'Click again to kill this agent';
      toast(`click ✕ again to kill ${this.session.agentName}`);
    }
  }

  disarmClose() {
    // only if this pane's ✕ is what is armed — Confirm tracks one arm app-wide
    if (this.btnClose.classList.contains('armed')) Confirm.disarm();
    this.btnClose.dataset.tip = 'Close session';
  }

  /* ---- misc ---- */

  write(data) {
    this.writeSeq++;
    this.term.write(data);
    this.noteActivity();
    // keep the mode dropdown (and model chip) honest once output settles —
    // one shared buffer read feeds all four scans
    clearTimeout(this.modeTimer);
    this.modeTimer = setTimeout(() => this.scanBuffer(), 500);
  }

  /* app.js says which panes are in the grid on screen. Coming back with a
   * scan owed catches the chips up in one pass. */
  setOnScreen(on) {
    if (on === this.onScreen) return;
    this.onScreen = on;
    if (on && this.chipsStale) this.scanBuffer();
  }

  /* The "All agents" overview (features/overview/) names each pane's
   * workspace in that workspace's colour; null takes the tag off. Called on
   * every chrome beat, so it only touches the DOM when something changed. */
  setWorkspaceTag(ws) {
    const sig = ws ? ws.name + '\n' + ws.color : '';
    if (sig === this.wsTagSig) return;
    this.wsTagSig = sig;
    this.el.classList.toggle('ws-tagged', !!ws);
    this.wsEl.textContent = ws ? ws.name : '';
    if (ws) this.el.style.setProperty('--ws', ws.color);
    else this.el.style.removeProperty('--ws');
  }

  /* detached = the attach client died but the agent lives on in tmux
   * (WSL hiccup, manual detach) — the rail's Reattach all brings it back */
  markExited(exitCode, detached) {
    this.exited = true;
    this.detached = !!detached;
    this.exitCode = exitCode;
    this.attention = false;
    this.working = false;
    this.awaitingPrompt = false;
    this.promptAnswerable = false;
    this.syncPromptButtons();
    if (this.stopDictation) this.stopDictation(); // agent gone — mic must not stay hot
    clearTimeout(this.idleTimer);
    clearTimeout(this.modeTimer);
    this.modeSel.disabled = true;
    this.planAsked = false; // the agent it was asked of is gone
    this.setStatusText('');
    this.el.classList.add('exited');
    this.el.classList.toggle('detached', this.detached);
    this.badge.textContent = this.detached ? 'detached' : 'exited (' + exitCode + ')';
    this.badge.style.display = '';
    this.disarmClose();
    this.syncStatus();
  }

  /* the attach client is back on the same session id — un-exit the pane */
  markReattached() {
    this.exited = false;
    this.detached = false;
    this.exitCode = null;
    this.modeSel.disabled = false;
    this.el.classList.remove('exited', 'detached');
    this.badge.style.display = 'none';
    this.syncStatus();
    requestAnimationFrame(() => this.refit());
  }

  /* Plain-text scrollback, for a finishing worker's report. Read once per
   * worker, so it is deliberately not memoized: holding a second copy of
   * every pane's scrollback for a once-a-worker read is pure memory. */
  getBufferText() {
    const buf = this.term.buffer.active;
    const out = [];
    for (let i = 0; i < buf.length; i++) {
      const line = buf.getLine(i);
      out.push(line ? line.translateToString(true) : '');
    }
    while (out.length && !out[out.length - 1]) out.pop();
    return out.join('\n');
  }

  /* The clipboard into the agent, for the two paste routes the browser does
   * not serve by itself (right-click, Shift+Insert). term.paste, not a raw
   * write: it brackets the text when the TUI asked for bracketed paste, which
   * is what makes a multi-line paste arrive as one block. An image clipboard
   * has no text — write it to disk and paste the path, same as a file drop. */
  pasteClipboard() {
    if (this.exited) return;
    window.swarm.readText().then((text) => {
      if (text) { this.term.paste(text); return; }
      this.pasteClipboardImage();
    });
  }

  pasteClipboardImage() {
    if (this.exited) return;
    window.swarm.attachImage().then((res) => {
      if (this.exited) return;
      if (!res || !res.ok) {
        if (res && res.reason && res.reason !== 'no image') toast('could not attach that image: ' + res.reason, { error: true });
        return;
      }
      const p = res.path;
      this.term.paste((/\s/.test(p) ? `"${p}"` : p) + ' ');
    });
  }

  focus() {
    this.lastFocusAt = Date.now(); // the renderer budget spends its contexts on the panes worked in most recently
    document.querySelectorAll('.pane.focused').forEach((p) => p.classList.remove('focused'));
    this.el.classList.add('focused');
    this.clearAttention();
    this.term.focus();
    this.handlers.onFocus(this);
  }

  dispose() {
    this.closeBranchMenu();
    if (this.stopDictation) this.stopDictation();
    clearTimeout(this.idleTimer);
    clearTimeout(this.modeTimer);
    livePanes.delete(this);
    this.observer.disconnect();
    // the webgl addon's dispose can throw (upstream bug) — detach it first
    // and never let any teardown error keep the pane element on screen
    try { if (this.webgl) this.webgl.dispose(); } catch { /* crashy addon */ }
    webglPanes.delete(this); // the context this pane held is budget for another
    this.webgl = null;
    try { this.term.dispose(); } catch { /* must not block removal */ }
    this.el.remove();
  }
}

/* One ticker for every waiting chip rather than a timer per pane: the chips
 * only move once a minute, and a swarm of per-pane intervals is exactly the
 * per-beat cost CLAUDE.md's render-cost note warns about. Panes that are not
 * waiting write nothing (syncWaitChip guards on the text it would set). */
setInterval(() => {
  for (const pane of livePanes) pane.syncWaitChip();
}, 15000);

/* Spend the page's WebGL contexts on the panes the user is actually working
 * in. app.js calls this with the panes in the grid on screen, after every
 * change to it; the off-screen reclaim there is the other half — this one
 * only acts when the grid alone holds more panes than MAX_WEBGL_PANES.
 *
 * Rank is last-focused first, so the pane being typed in never loses its
 * renderer to one three rows down that has not been touched all session.
 * Losing it costs nothing but GPU acceleration: xterm falls straight back to
 * the DOM renderer, buffer and pty untouched. */
Pane.applyRendererBudget = (visible) => {
  const ranked = [...visible].sort((a, b) => b.lastFocusAt - a.lastFocusAt);
  const keep = ranked.slice(0, MAX_WEBGL_PANES);
  const keepSet = new Set(keep);
  // visible panes past the budget go first — they are the reason it is tight
  for (const pane of ranked.slice(MAX_WEBGL_PANES)) pane.dropRenderer();
  for (const pane of keep) {
    if (pane.webgl || !pane.rendererDropped) continue;
    if (webglPanes.size >= MAX_WEBGL_PANES) {
      // take one back off whichever holder outside the keep set was worked in
      // longest ago — an off-screen pane, or one this pass just demoted
      const victim = [...webglPanes].filter((p) => !keepSet.has(p))
        .sort((a, b) => a.lastFocusAt - b.lastFocusAt)[0];
      if (!victim) break; // every context is held by a pane that outranks this one
      victim.dropRenderer();
    }
    pane.restoreRenderer();
  }
};

/* app.js calls this on theme switch — and on a "Theme background overlay"
 * flip, after setting the attribute, since that changes --term-bg and hence
 * the backdrop paneTheme reads. New panes pick the result up via the
 * constructor; existing terminals are restyled by the caller. */
Pane.setXtermTheme = setXtermTheme;
/* the caller pushes this to already-open panes alongside the palette */
Pane.getMinContrast = getMinContrast;

/* app.js's Options-panel "Agent pane text size" control reads/writes the same
 * default new panes start at (and that MOD+/- / the pane buttons update);
 * the caller is responsible for pushing the result to already-open panes */
Pane.DEFAULT_FONT_SIZE = DEFAULT_FONT_SIZE;
Pane.getDefaultFontSize = getDefaultFontSize;
Pane.setDefaultFontSize = setDefaultFontSize;

/* the macOS "Native Apple style" option's terminal half — new panes read the
 * result here, already-open ones are restyled by the caller (a font swap needs
 * a refit, since the cell size changes with it) */
Pane.getMonoFont = getMonoFont;
Pane.setMonoFont = setMonoFont;

/* and the same for "Agent pane text weight" — no keyboard path, so the option
 * is the only writer; the caller pushes the result to already-open panes */
Pane.DEFAULT_FONT_WEIGHT = DEFAULT_FONT_WEIGHT;
Pane.getDefaultFontWeight = getDefaultFontWeight;
Pane.setDefaultFontWeight = setDefaultFontWeight;

/* app.js's Options-panel "Show last command in pane header" checkbox owns
 * persistence; this just flips the flag every pane's syncInitialCommandHeader
 * reads — the caller is responsible for re-syncing already-open panes */
Pane.setShowInitialCommand = setShowInitialCommand;

/* same pattern as setShowInitialCommand, for the → / ↓ split buttons */
Pane.setAutoOrganize = setAutoOrganize;

/* and again for "Default agent permissions: auto" — the only thing that reads
 * it here is autoAcceptDialogs, which must not stall on an IPC round trip in
 * the middle of a buffer scan */
Pane.setSkipPermissions = setSkipPermissions;

/* and for "Claude diff sidebar" — read by closeDiffPanel in the same buffer
 * scan, so it cannot be an IPC round trip either */
Pane.setClaudeDiffPanel = setClaudeDiffPanel;

/* same pattern again, for the bottom cost & context panel — the caller
 * re-syncs already-open panes (which also refits their terminals) */
Pane.setShowUsagePanel = setShowUsagePanel;



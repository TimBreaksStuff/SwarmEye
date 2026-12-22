/* ---- Pane: reading Claude Code's screen ----
 *
 * What the pane learns by looking at the bottom of its own terminal buffer:
 * where the input box starts, the permission mode the footer shows, the model
 * and effort the CLI confirmed, the focus-view pill — and the dialogs it
 * answers or closes on the user's behalf. scanBuffer() runs them on every
 * settled write.
 */

import { AUTO_ACCEPT_DIALOGS, MODE_MARKERS, MODE_TIP, claudeDiffPanel, prettyModelName, skipPermissions } from './pane-const.js';
import { Pane } from './pane.js';

Object.assign(Pane.prototype, {
  /* First row of Claude's input box. The prompt marker is the only reliable
   * sign of it from the outside: the box is drawn as two plain `─` rules,
   * indistinguishable from a separator in the transcript, but `❯` sits on the
   * box's first text row and the input box is always the last thing on the
   * screen — so the lowest `❯` is the live prompt (the ones above it are
   * echoed messages), and the rule above it is where the box starts. No
   * prompt (a plain shell, an overlay like `/help`, a permission dialog)
   * means no input area, so the whole pane scrolls. */
  inputBoxTop() {
    const buf = this.term.buffer.active;
    for (let i = this.term.rows - 1; i >= 0; i--) {
      const line = buf.getLine(buf.viewportY + i);
      const text = line && line.translateToString(true).trim();
      if (text && text.startsWith('❯')) return Math.max(0, i - 1);
    }
    return this.term.rows;
  },

  /* Last `n` buffer lines as plain text. Shared by every settle-time scan
   * (mode, model, trust/bypass dialogs) so a single pass over the buffer —
   * translateToString is the expensive part — serves all of them. */
  tailLines(n) {
    const buf = this.term.buffer.active;
    const end = buf.baseY + this.term.rows;
    const start = Math.max(0, end - n);
    const lines = [];
    for (let i = start; i < end; i++) {
      const line = buf.getLine(i);
      lines.push(line ? line.translateToString(true) : '');
    }
    return lines;
  },

  /* Live /model switches print "Set model to X and saved as your default…",
   * or "…for this session only" when the picker was left with `s` — caught
   * straight from the rendered buffer, same technique as permission mode, so
   * a mid-session switch updates the chip with no extra plumbing. */
  syncModelFromBuffer(lines = this.tailLines(30)) {
    if (this.exited) return;
    for (let i = lines.length - 1; i >= 0; i--) {
      const m = /Set model to\s+([^\n]+?)(?:\s+(?:and saved|for this session)\b.*)?$/i.exec(lines[i]);
      // through prettyModelName like the launch and ModelUpdate paths, so a
      // switch doesn't leave the chip spelling the same model differently
      if (m) { this.setModel(prettyModelName(m[1].trim()) || m[1].trim()); return; }
    }
  },

  /* `/effort <level>` prints "Set effort level to high (this session only): …"
   * ("Effort level set to auto …" when cleared, "Current effort level: high"
   * from a bare `/effort current`) — read off the buffer exactly like the
   * model, so a manual switch updates the chip with no extra plumbing. */
  syncEffortFromBuffer(lines = this.tailLines(30)) {
    if (this.exited) return;
    for (let i = lines.length - 1; i >= 0; i--) {
      // the level itself is spelled out, so the failure lines ("Failed to set
      // effort level: …") can't be mistaken for a level
      const m = /(?:Set effort level to|Effort level(?: set to)?:?)\s+(low|medium|high|xhigh|max|ultracode|auto)\b/i.exec(lines[i]);
      if (m) { this.setEffort(m[1].toLowerCase()); return; }
    }
  },

  /* Accept the blocking dialogs auto mode can't get past on its own (see
   * AUTO_ACCEPT_DIALOGS): each pre-highlights its accepting option, so
   * accepting is just pressing Enter — the same mechanism tryInjectPrompt
   * (addagent/inject.js) uses to submit a launch prompt. Each fires at most once per
   * pane, and only when the user actually opted into auto mode. */
  autoAcceptDialogs(lines = this.tailLines(30)) {
    const text = lines.join('\n');
    for (const [flag, re] of AUTO_ACCEPT_DIALOGS) {
      if (this.exited || this[flag] || !re.test(text)) continue;
      this[flag] = true;
      if (skipPermissions) window.swarm.writeSession(this.session.id, '\r');
    }
  },

  /* Close Claude Code's own git-diff sidebar, once per pane.
   *
   * That panel takes the right half of the terminal, and 2.1.263 offers no
   * settings key, env var or flag for it — verified against the binary: the
   * state behind it (`diffPanelVisible`, `shouldAutoOpenDiffSidebar`) is
   * internal and `/diff` is the only switch. So this types that command, and
   * only when the footer says the panel is open: "/diff to hide diff" is the
   * hint claude prints while it is up (there is no "to show" counterpart), so
   * the read is what makes a blind toggle impossible. Once per pane, at the
   * start — a `/diff` the user runs later is theirs to keep.
   *
   * claude alone draws it; the bare harnesses have no such panel and never
   * print the hint, so no provider check is needed beyond the string. */
  closeDiffPanel(lines = this.tailLines(30)) {
    if (this.exited || this.diffPanelHandled || claudeDiffPanel) return;
    if (!/\/diff to hide diff/.test(lines.join('\n'))) return;
    this.diffPanelHandled = true;
    window.swarm.writeSession(this.session.id, '/diff\r');
  },

  /* Read the mode from claude's footer ("⏸ plan mode on", "⏵⏵ accept edits
   * on", "⏵⏵ bypass permissions on") in the last rows of the buffer. No
   * marker = default mode (or the footer is hidden — same answer either way). */
  detectMode(lines = this.tailLines(12)) {
    const text = lines.slice(-12).join('\n');
    for (const [mode, re] of MODE_MARKERS) {
      if (re.test(text)) return mode;
    }
    return 'default';
  },

  /* Runs on every buffer scan, so the label and tooltip only move when the
   * asked state actually flips. While a request is standing the select holds
   * `plan` rather than following the footer, which reads `default` — the footer
   * is right about the permission mode and wrong about what was asked for.
   * Until the user moves the mode in the agent itself: plan reached by hand
   * turns the request into the rule it asked for, any other mode takes it
   * back, and either way the footer is now the newer answer. */
  syncMode(lines) {
    // a clean pane's select holds what the user picked — there is no footer
    // to read back, and scanning would reset it to 'manual' on every write
    if (this.exited || this.modeBusy || this.viaClean) return;
    const mode = this.detectMode(lines);
    if (this.planAsked && mode !== 'default') this.planAsked = false;
    const asked = this.planAsked;
    this.modeSel.value = asked ? 'plan' : mode;
    if (asked === this.modeAskedShown) return;
    this.modeAskedShown = asked;
    this.modeSel.classList.toggle('asked', asked);
    this.planOpt.textContent = asked ? 'plan (asked)' : 'plan';
    this.modeSel.dataset.tip = asked
      ? `Asked ${this.session.agentName} to stop editing — plan mode could not be set from here, so it is a request, not a rule. Pick another mode to lift it.`
      : MODE_TIP;
  },

  /* ---- focus view ---- */

  /* `/focus` toggles claude's "Focus view" — it is NOT off by default, so
   * blindly sending it (as the task board's focus checkbox used to) can just as
   * easily turn it off as on. The footer shows a right-aligned "focus" pill
   * on the very last row while it's active; only the last row is checked
   * since "focus" alone is too common a word to safely match higher up in
   * the scrollback. */
  detectFocus(lines = this.tailLines(1)) {
    return /\bfocus\b/i.test(lines[lines.length - 1] || '');
  },

  /* The settle-time buffer scan. One tail read feeds all of it (tailLines is
   * the expensive part), but only three of the six have to run for a pane the
   * user cannot see: auto-accept, because a dialog nobody clears leaves that
   * agent blocked in a workspace nobody is looking at, the prompt options,
   * because the bell offers its ✓/✕ buttons from anywhere, and the diff
   * sidebar, which eats half of a terminal whether or not it is on screen.
   * The three header
   * chips paint a pane that is off screen, so they wait for it to come back —
   * setOnScreen runs the scan once on the way in. */
  scanBuffer() {
    const lines = this.tailLines(30);
    if (this.onScreen) {
      this.chipsStale = false;
      this.syncMode(lines);
      this.syncModelFromBuffer(lines);
      this.syncEffortFromBuffer(lines);
    } else {
      this.chipsStale = true;
    }
    this.autoAcceptDialogs(lines);
    this.closeDiffPanel(lines);
    this.refreshPromptOptions(lines);
  },
});

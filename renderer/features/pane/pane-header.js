/* ---- Pane: the header ----
 *
 * Split out of pane.js's constructor. The header row — dot, role, model and
 * effort chips, git and scope chips, title, status/wait/subagent chips, the
 * quick-respond buttons, the mode select and the action cluster — and the
 * last-command row under it, plus the methods that only drive that DOM:
 * the last-command capture, rename, the split buttons. The constructor calls
 * buildHeader and buildSubheader in its original order.
 */

import { Confirm } from '../../lib/confirm.js';
import { elt } from '../../lib/dom.js';
import { Icons } from '../../lib/icons.js';
import { toast } from '../../lib/toast.js';
import * as Catalog from '../models/catalog.js';
import { harnessOf, isBare, slugOf, upstreamOf } from '../models/grammar.js';
import { Speech } from '../speech/speech.js';
import { DICTATE_SUBMIT, DICTATE_SUBMIT_DELAY_MS, MODES, MODE_TIP, NAME_MAX, autoOrganize, icon, prettyModelName, showInitialCommand, skipPermissions } from './pane-const.js';
import { Pane } from './pane.js';

// the avatar's letter: the name's first letter or digit, else its first character
const initialOf = (name) => ((name || '').match(/[\p{L}\p{N}]/u) || [(name || '?')[0]])[0].toUpperCase();

Object.assign(Pane.prototype, {
  /* The header row's DOM, in the order the constructor always built it.
   * Returns the row (the constructor appends it) and the upstream label the
   * usage footer's provider tip reuses. */
  buildHeader(session, handlers) {
    const header = document.createElement('div');
    header.className = 'pane-header';

    this.dot = elt('span', 'pane-dot idle');

    // role preset this agent was launched with (main/sessions.js ROLES) —
    // persisted on the session, so it survives a reattach after a restart
    this.roleEl = elt('span', 'pane-role');
    if (session.role) {
      this.roleEl.textContent = session.role;
      this.roleEl.dataset.tip = `Launched as a ${session.role} — its own system prompt and model`;
    } else {
      this.roleEl.style.display = 'none';
    }

    // model and effort are drawn in exactly one place at a time — see syncModelChip
    this.effortEl = elt('span', 'pane-effort');
    this.effortEl.style.display = 'none';
    this.effortLabel = '';
    this.effortTip = 'Claude reasoning effort for this agent';

    this.llmEl = elt('span', 'pane-llm');
    this.llmEl.style.display = 'none';
    this.llmEl.addEventListener('click', () => this.openModelPicker());
    // the launch model is session state (sessions.js persists meta.model for
    // restarts), so the chip can show the pick from the first frame instead of
    // waiting for the first turn's ModelUpdate. A Claude tier seeded this way
    // ('Opus') is refined to the resolved id ('Opus 4.8') on that first turn;
    // an agent launched on the account default has nothing to seed and still
    // fills in then.
    // the harness this agent runs in: 'clean' (agent/clean.js), 'opencode' or
    // 'pi' — all three drop the Claude Code harness entirely, so they share
    // the same OpenRouter bookkeeping and differ only in their label
    this.harness = harnessOf(session.model);
    this.viaClean = isBare(session.model);
    // …and which server serves it: any of the three can be pointed at the
    // user's own endpoint instead of openrouter.ai (main/upstreams/local.js), which is
    // what every label below names and the reason nothing is billed
    this.isLocal = (upstreamOf(session.model) === 'local');
    // …or OpenAI's own API (main/upstreams/openai.js), the third upstream — billed per
    // token to the user's own key, so unlike a local agent it does cost
    this.isOpenAI = (upstreamOf(session.model) === 'openai');
    // …or the Codex CLI on the ChatGPT subscription, which like a local agent
    // carries no per-turn bill
    this.isCodex = (upstreamOf(session.model) === 'codex');
    // …or the Grok CLI on the X subscription, which carries none either
    this.isGrok = (upstreamOf(session.model) === 'grok');
    // …or the Kiro CLI, billed in Kiro credits
    this.isKiro = (upstreamOf(session.model) === 'kiro');
    // …or the Cursor CLI, on the Cursor plan
    this.isCursor = (upstreamOf(session.model) === 'cursor');
    // the OpenRouter slug is also this pane's "not on the Anthropic quota"
    // flag, and the key into the catalog for its real context window
    this.orSlug = slugOf(session.model);
    this.orCtx = 0; // filled from the catalog on the first panel render
    this.modelLabel = (session.model && prettyModelName(this.orSlug || session.model)) || '';
    // a local agent's labels name that host rather than OpenRouter
    const upstream = this.isLocal ? (Catalog.localHost() || 'your endpoint')
      : this.isOpenAI ? 'OpenAI' : this.isCodex ? 'your ChatGPT subscription'
        : this.isGrok ? 'your X subscription' : this.isKiro ? 'your Kiro plan'
          : this.isCursor ? 'your Cursor plan' : 'OpenRouter';
    this.modelTip = this.viaClean ? `Model this agent runs — ${this.harness} agent, straight to ${upstream}`
      : 'Claude model for this agent';

    this.gitEl = elt('span', 'pane-git');
    this.gitEl.style.display = 'none';
    this.gitEl.addEventListener('click', () => this.openBranchMenu());
    this.gitInfo = null;
    this.branchMenuEl = null;

    this.titleEl = elt('span', 'pane-title', session.agentName);
    this.titleEl.dataset.tip = 'Click to rename';
    this.titleEl.addEventListener('click', () => this.startRename());

    // who this is: the name's initial in a rounded square, the status dot on
    // its corner; the name over a sub-line naming the harness and the model
    // (syncModelChip fills it — there is no CLI version to show, none is read)
    this.avatarEl = elt('span', 'pane-avatar');
    this.avatarInitialEl = elt('span', 'pane-avatar-initial', initialOf(session.agentName));
    this.avatarEl.setAttribute('aria-hidden', 'true');
    this.avatarEl.append(this.avatarInitialEl, this.dot);
    this.sublineEl = elt('span', 'pane-subline');
    this.nameEl = elt('span', 'pane-name');
    this.nameEl.append(this.titleEl, this.sublineEl);

    /* the area or folder this agent may edit inside (main/scope.js). The deny
     * rules are in the settings file claude read at startup, so they cannot
     * change under the running process — clicking the chip restarts it with
     * --continue on the picked boundary instead (openScopePicker, pane-git.js),
     * the model picker's mechanism. Every Claude pane wears the chip, dimmed
     * while unscoped, so a boundary can be put on a running agent too; a bare
     * harness (clean/opencode/pi) gets none — no permission layer to deny
     * with, main refuses a scope there. */
    if (!this.viaClean) {
      this.scopeEl = elt('span', 'pane-scope');
      this.scopeEl.addEventListener('click', () => this.openScopePicker());
      if (session.scope && session.scope.paths) {
        this.scopeEl.textContent = session.scope.label;
        this.scopeEl.dataset.tip = `Scoped: may only edit ${session.scope.paths.join(', ')} — everything else in this workspace is denied. Click to switch or lift the boundary (restarts the agent, conversation continues).`;
      } else {
        this.scopeEl.classList.add('off');
        this.scopeEl.innerHTML = Icons.markup('folder');
        this.scopeEl.dataset.tip = 'May edit the whole workspace. Click to confine this agent to one area or folder (restarts the agent, conversation continues).';
      }
    }

    this.modeSel = elt('select', 'pane-mode');
    this.modeSel.dataset.tip = MODE_TIP;
    for (const [value, label] of MODES) {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = label;
      // relabelled while a plan-mode request is standing but not enforced
      if (value === 'plan') this.planOpt = opt;
      this.modeSel.appendChild(opt);
    }
    // a clean agent has no claude footer to steer — its select maps to the
    // /yolo permission gate instead: manual (gate asks) or auto (gate off).
    // Options skip-permissions launched it with the gate already off.
    if (this.viaClean) {
      this.modeSel.textContent = '';
      for (const [value, label] of [['default', 'manual'], ['bypass', 'auto']]) this.modeSel.add(new Option(label, value));
      this.modeSel.value = skipPermissions ? 'bypass' : 'default';
      this.modeSel.dataset.tip = 'Permission gate — auto runs every tool call without asking (types /yolo into the agent)';
    }
    this.modeSel.addEventListener('keydown', (e) => e.stopPropagation());
    this.modeSel.addEventListener('change', () => this.pickMode(this.modeSel.value));

    /* the pill is the outline around the select; its tooltip says what the
     * value is the mode of — a "mode" label in front cost every header ~40px */
    this.modePillEl = elt('span', 'pane-mode-pill');
    this.modePillEl.append(this.modeSel);
    // the label is back now the header is taller; pane-flat.css drops it in
    // a narrow pane, where those ~40px are terminal width
    this.modeLabelEl = elt('label', 'pane-mode-label', 'Mode');
    this.modeSel.id = 'pane-mode-' + session.id;
    this.modeLabelEl.htmlFor = this.modeSel.id;

    this.modeBusy = false;
    this.modeTimer = null;
    this.modeAskedShown = false;

    // live agent state from Claude Code hooks (tool name + what it is on,
    // waiting, done)
    this.statusEl = elt('span', 'pane-status');
    this.statusEl.style.display = 'none';
    this.statusEl.dataset.tip = 'What this agent is doing';

    // how long the agent has been blocked on the user. A 40-second wait and a
    // 40-minute one are the same pane otherwise, and only one of them is worth
    // walking over to.
    this.waitEl = elt('span', 'pane-wait');
    this.waitEl.style.display = 'none';
    this.waitEl.addEventListener('click', () => this.handlers.onFocus(this));

    // Claude Code's Task subagents, which are otherwise invisible: their whole
    // run is one line of the parent's output
    this.subEl = elt('span', 'pane-sub');
    this.subEl.style.display = 'none';

    // equalizer-style busy indicator, shown only while the agent is working —
    // the shared .sw-busy component (styles/chrome-clean.css), the same one the
    // rail's agent rows use. Lives at the left edge of the usage footer;
    // placeBusy (pane-usage.js) moves it into the header when that is hidden.
    this.busyEl = elt('span', 'sw-busy');
    this.busyEl.style.display = 'none';
    this.busyEl.setAttribute('role', 'img');
    this.busyEl.setAttribute('aria-label', 'Agent is working');
    for (let i = 0; i < 5; i++) {
      const bar = document.createElement('span');
      bar.className = 'sw-busy-bar';
      bar.style.animationDelay = `${i * 0.1}s`;
      this.busyEl.appendChild(bar);
    }

    // quick-respond to a live numbered permission prompt (Notification hook
    // event) without opening the pane — reuses the same menu-line parsing as
    // the clickable option links below (MENU_OPTION_RE)
    this.btnApprove = elt('button', 'pane-btn approve');
    this.btnApprove.dataset.tip = 'Approve (shift-click: always allow)';
    this.btnApprove.innerHTML = icon('<path d="M5 12.5l5 5L19 7"/>');
    this.btnApprove.style.display = 'none';
    this.btnApprove.addEventListener('click', (e) => {
      if (!this.respondToPrompt('yes', e.shiftKey)) toast("couldn't read the prompt — open the pane", { error: true });
    });

    this.btnDeny = elt('button', 'pane-btn deny');
    this.btnDeny.dataset.tip = 'Deny';
    this.btnDeny.innerHTML = icon('<path d="M6 6l12 12M18 6L6 18"/>');
    this.btnDeny.style.display = 'none';
    this.btnDeny.addEventListener('click', () => {
      if (!this.respondToPrompt('no', false)) toast("couldn't read the prompt — open the pane", { error: true });
    });

    this.badge = elt('span', 'pane-badge');
    this.badge.style.display = 'none';

    // "this Opus agent has only been reading" — click twice to bring it back
    // on Haiku. A button, not a chip: it is the one thing in the header that
    // changes what the agent costs.
    this.readOnlyStreak = 0;
    this.rightsizeEl = elt('button', 'pane-rightsize', '→ Haiku');
    this.rightsizeEl.style.display = 'none';
    this.rightsizeEl.addEventListener('click', () => {
      Confirm.armOrFire(this.rightsizeEl, 'rightsize:' + this.session.id, () => {
        this.readOnlyStreak = 0;
        this.syncRightsize(); // the offer goes away with the agent it was for
        this.handlers.onRestart(this, { resume: true, model: 'haiku' });
      });
    });

    const btnMic = elt('button', 'pane-btn mic');
    btnMic.dataset.tip = 'Dictate (click to start/stop, Ctrl+R) — say "send it" to submit, double-click for hands-free';
    btnMic.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M6 11a6 6 0 0 0 12 0M12 17v4M9 21h6"/></svg>';
    // closing the pane mid-dictation must release the mic (see dispose).
    // Double-click arms hands-free: "send it" still submits, but the mic stays
    // open for the next prompt instead of closing, until a second double-click
    // (or anything else that stops dictation) ends it.
    let dictating = false;
    const mic = Speech.wire(btnMic, {
      onStart: () => { dictating = true; },
      onEnd: () => { dictating = false; this.setHandsFree(false); },
      onDouble: () => {
        if (this.handsFree) { this.stopDictation(); return; }
        this.setHandsFree(true);
        if (!dictating) mic.toggle();
      },
      onResult: (text) => {
        if (!text) return;
        const submit = DICTATE_SUBMIT.test(text);
        const body = submit ? text.replace(DICTATE_SUBMIT, '') : text;
        if (body) this.term.paste(submit ? body : body + ' ');
        if (!submit) return;
        if (!this.handsFree) this.stopDictation();
        setTimeout(() => {
          if (!this.exited) window.swarm.writeSession(this.session.id, '\r');
        }, DICTATE_SUBMIT_DELAY_MS);
      },
    });
    this.handsFree = false;
    this.setHandsFree = (on) => {
      this.handsFree = on;
      btnMic.classList.toggle('hands-free', on);
    };
    this.toggleDictation = mic.toggle;
    this.stopDictation = mic.stop;

    /* /clear: wipes the agent's conversation context without restarting the
     * process. Hidden on every bare harness — none of the three has such a
     * command, whichever server it is pointed at. isBare, not a prefix test:
     * the literal one this replaced knew only the OpenRouter spellings, so a
     * local pane was offered a /clear that does nothing. */
    this.btnClear = elt('button', 'pane-btn clear');
    this.btnClear.dataset.tip = "Clear this agent's context (/clear)";
    this.btnClear.innerHTML = icon('<path d="M20 20H8.5L3.6 15a1.4 1.4 0 0 1 0-2L12.8 3.8a1.4 1.4 0 0 1 2 0l5.2 5.2a1.4 1.4 0 0 1 0 2L11.5 20"/><path d="M6.5 10.5l7 7"/>');
    if (isBare(this.session.model)) this.btnClear.style.display = 'none';
    this.btnClear.addEventListener('click', () => {
      if (this.exited) return;
      window.swarm.writeSession(this.session.id, '/clear\r');
    });

    const btnMax = elt('button', 'pane-btn max');
    btnMax.dataset.tip = 'Maximize / restore (Ctrl+Shift+M)';
    btnMax.innerHTML = icon('<path d="M9 4H4v5"/><path d="M15 4h5v5"/><path d="M20 15v5h-5"/><path d="M4 15v5h5"/>');
    btnMax.addEventListener('click', () => handlers.onMaximize(this));

    this.btnSplitRight = elt('button', 'pane-btn split-right');
    this.btnSplitRight.dataset.tip = 'Open a new agent to the right';
    this.btnSplitRight.innerHTML = icon('<path d="M4 12h15"/><path d="M13.5 6.5L19 12l-5.5 5.5"/>');
    this.btnSplitRight.addEventListener('click', () => handlers.onSplit(this, 'right'));

    this.btnSplitDown = elt('button', 'pane-btn split-down');
    this.btnSplitDown.dataset.tip = 'Open a new agent below';
    this.btnSplitDown.innerHTML = icon('<path d="M12 4v15"/><path d="M6.5 13.5L12 19l5.5-5.5"/>');
    this.btnSplitDown.addEventListener('click', () => handlers.onSplit(this, 'down'));
    this.syncSplitButtons();

    this.btnClose = elt('button', 'pane-btn close');
    this.btnClose.dataset.tip = 'Close session';
    this.btnClose.innerHTML = icon('<path d="M6 6l12 12M18 6L6 18"/>');
    // mousedown, not click: a click needs down+up on the same element and
    // can get eaten by focus/layout churn in between — mousedown cannot
    this.btnClose.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.stopPropagation(); // killing a pane shouldn't also focus it
      e.preventDefault();
      this.requestClose();
    });

    // one cluster in two groups — what the agent does, what happens to its
    // window — told apart by a hairline rather than a gap
    const actions = document.createElement('span');
    actions.className = 'pane-actions';
    actions.append(
      this.btnClear, btnMic, elt('span', 'pane-actions-div'),
      btnMax, this.btnSplitRight, this.btnSplitDown, this.btnClose
    );

    header.append(
      this.avatarEl, this.nameEl, this.roleEl, this.effortEl, this.llmEl, this.gitEl, this.statusEl, this.waitEl, this.subEl, this.btnApprove, this.btnDeny, this.modeLabelEl, this.modePillEl, this.rightsizeEl, this.badge, actions
    );
    // its own statement rather than a slot in the append above: that line is
    // the header's whole running order and every pane feature edits it
    if (this.scopeEl) header.insertBefore(this.scopeEl, this.statusEl);
    // the workspace tag the overview shows (setWorkspaceTag); empty and
    // undrawn everywhere else
    this.wsEl = elt('span', 'pane-ws');
    this.wsTagSig = '';
    header.insertBefore(this.wsEl, this.roleEl);
    // every icon-only button is named for a screen reader by its own tooltip
    for (const b of header.querySelectorAll('button.pane-btn')) b.setAttribute('aria-label', b.dataset.tip);
    return { header, upstream };
  },

  /* The second header row: the last command typed into this pane. */
  buildSubheader(session) {
    // second header row, under the main one — the most recent command
    // entered in this pane (the prompt it was launched with, until the
    // user types a new line, which then takes over); hidden unless both the
    // option is on and there is a command to show
    this.subheaderEl = elt('div', 'pane-subheader');
    this.subheaderEl.style.display = 'none';
    const subheaderBar = elt('span', 'pane-subheader-bar');
    this.subheaderTextEl = elt('span', 'pane-subheader-text');
    this.subheaderEl.append(subheaderBar, this.subheaderTextEl);
    this.initialCommandText = '';
    // survives a reattach after the app was closed and reopened — tmux keeps
    // the agent alive but remembers nothing of what was typed into it, so the
    // subheader would otherwise go blank on every restart
    this.typedInitialCommand = session.lastCommand || null;
    this.typedLineBuffer = '';
  },

  /* ---- last-command header row ----
   * Shows the most recently submitted command in this pane's terminal,
   * reconstructed from the user's own keystrokes: best-effort, since raw
   * terminal input includes backspaces, arrow keys and pastes, but good
   * enough for the common case of typing (or pasting) a message and hitting
   * Enter. A prompted pane starts out showing its launch prompt (from
   * the lifecycle's getPaneInitialPrompt) until the user types a new line, which
   * then takes over — see syncInitialCommandHeader. */
  captureInitialCommand(data) {
    // a full bracketed-paste chunk: unwrap it and treat embedded newlines as
    // literal content, not as Enter submitting the line
    const pasteMatch = /^\x1b\[200~([\s\S]*)\x1b\[201~$/.exec(data);
    if (pasteMatch) {
      this.typedLineBuffer += pasteMatch[1].replace(/[\r\n]+/g, ' ');
      return;
    }
    if (data.charCodeAt(0) === 0x1b) return; // other escape sequences (arrow keys, etc.) — ignore whole chunk
    for (const ch of data) {
      if (ch === '\r' || ch === '\n') {
        const line = this.typedLineBuffer.trim();
        this.typedLineBuffer = '';
        if (!line) continue; // blank Enter (e.g. dismissing a splash screen) — keep waiting
        this.typedInitialCommand = line;
        this.syncInitialCommandHeader();
        this.handlers.setLastCommand(this, line);
        return;
      }
      if (ch === '\x7f' || ch === '\b') { this.typedLineBuffer = this.typedLineBuffer.slice(0, -1); continue; }
      if (ch.charCodeAt(0) < 0x20) continue; // other control bytes
      this.typedLineBuffer += ch;
    }
  },

  /* Called explicitly whenever a launch prompt becomes known (startPrompted)
   * or the option is toggled, and by captureInitialCommand above every time
   * the user submits a new line. Once the user has typed anything, that
   * takes precedence over the original launch prompt
   * — the header tracks the latest command, not just the first one. */
  syncInitialCommandHeader() {
    const prompt = this.handlers.getPaneInitialPrompt && this.handlers.getPaneInitialPrompt(this.session.id);
    this.initialCommandText = this.typedInitialCommand || prompt || '';
    // the title/dot hover shows the launch prompt (not a manually typed first
    // line) — same data-tip system as every other hint in the app, so
    // tooltip.js owns the delay, placement and dismissal
    this.titleEl.dataset.tip = prompt || 'Click to rename';
    if (prompt) this.dot.dataset.tip = prompt; else delete this.dot.dataset.tip;
    this.subheaderTextEl.textContent = this.initialCommandText;
    this.subheaderEl.style.display = (showInitialCommand && this.initialCommandText) ? '' : 'none';
  },

  /* Called at construction and whenever the "Auto-organize agent windows"
   * option is toggled — the split buttons are how you place agents by hand,
   * so they're only useful while auto-organize is off. */
  syncSplitButtons() {
    this.btnSplitRight.style.display = autoOrganize ? 'none' : '';
    this.btnSplitDown.style.display = autoOrganize ? 'none' : '';
  },

  /* ---- rename ---- */

  startRename() {
    if (this.titleEl.isContentEditable) return;
    const orig = this.session.agentName;
    this.titleEl.contentEditable = 'plaintext-only';
    this.titleEl.focus();
    document.getSelection().selectAllChildren(this.titleEl);

    const commit = (keep) => {
      // remove, don't set 'false': [contenteditable] CSS matches any value,
      // so a leftover attribute keeps the edit outline on forever
      this.titleEl.removeAttribute('contenteditable');
      const name = (keep ? this.titleEl.textContent : orig).trim().slice(0, NAME_MAX) || orig;
      this.titleEl.textContent = name;
      this.avatarInitialEl.textContent = initialOf(name);
      document.getSelection().removeAllRanges();
      if (name !== orig) {
        this.session.agentName = name;
        this.handlers.onRename(this, name);
      }
      this.term.focus();
    };
    // typing past the limit would grow the box past the header room it has
    const onInput = () => {
      if (this.titleEl.textContent.length <= NAME_MAX) return;
      this.titleEl.textContent = this.titleEl.textContent.slice(0, NAME_MAX);
      const r = document.createRange();
      r.selectNodeContents(this.titleEl);
      r.collapse(false);
      const sel = document.getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
    };
    const onKey = (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); this.titleEl.blur(); }
      if (e.key === 'Escape') { e.preventDefault(); this.titleEl.textContent = orig; this.titleEl.blur(); }
    };
    // pressing on non-focusable chrome never blurs the title by itself —
    // force the edit to end on any mousedown outside it
    const onDocDown = (e) => {
      if (!this.titleEl.isConnected) {
        document.removeEventListener('mousedown', onDocDown, true);
        return;
      }
      if (e.target !== this.titleEl) this.titleEl.blur();
    };
    document.addEventListener('mousedown', onDocDown, true);
    this.titleEl.addEventListener('keydown', onKey);
    this.titleEl.addEventListener('input', onInput);
    this.titleEl.addEventListener('blur', () => {
      document.removeEventListener('mousedown', onDocDown, true);
      this.titleEl.removeEventListener('keydown', onKey);
      this.titleEl.removeEventListener('input', onInput);
      commit(true);
    }, { once: true });
  }
});

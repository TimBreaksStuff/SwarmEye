/* ---- Pane: the cost & context panel and the model/effort chips ----
 *
 * Split out of the one 2416-line pane.js. The row of capsules behind the
 * 'Show cost & context panel' option, plus the header chips that name the
 * model and effort it is running on.
 */

import { elt } from '../../lib/dom.js';
import * as Catalog from '../models/catalog.js';
import { CONTEXT_HOT, CONTEXT_WINDOW, CONTEXT_WINDOW_LARGE, fmtCost, fmtTokens, prettyModelName, showUsagePanel } from './pane-const.js';
import { Pane } from './pane.js';


// every figure here is rewritten on each turn, and an assignment costs a style
// recalc whether or not the value actually changed — so nothing is written twice
const setText = (el, text) => { const v = text == null ? '' : String(text); if (el.textContent !== v) el.textContent = v; };
const setTip = (el, tip) => { if (el.dataset.tip !== tip) el.dataset.tip = tip; };
const setShown = (el, on) => { const v = on ? '' : 'none'; if (el.style.display !== v) el.style.display = v; };

Object.assign(Pane.prototype, {
  /* The bottom cost & context panel's DOM — built here, filled by
   * renderUsagePanel. `upstream` is the label buildHeader computed. */
  buildUsagePanel(upstream) {
    // bottom panel: what this agent has spent and how full its context is.
    // One row of capsules, each pill one reading, and one row is all it ever
    // is — a footer that wrapped stole a second row of terminal height from
    // every pane in a grid. Hidden entirely unless the option is on.
    this.usageEl = elt('div', 'pane-usage');
    this.usageEl.style.display = 'none';

    // context: the meter and the tokens it counts, in one pill
    this.usageBarEl = elt('span', 'pane-usage-bar');
    this.usageBarFillEl = document.createElement('i');
    this.usageBarEl.appendChild(this.usageBarFillEl);
    this.usageCtxEl = elt('span', 'pane-usage-ctx');
    const capCtx = elt('span', 'pane-usage-cap ctx');
    capCtx.append(elt('span', 'pane-usage-label', 'Context'), this.usageBarEl, this.usageCtxEl);
    // Cursor writes no context size anywhere readable — no meter beats a fake one
    if (this.isCursor) capCtx.style.display = 'none';

    // spend: what it cost, how much of the input the cache paid for, and how
    // fast it is generating. The speed rides here rather than in a capsule of
    // its own because for a local agent — the one that has it — the spend
    // beside it is always $0.00, and the pair reads as one "what this cost".
    // Only the three SwarmEye harnesses report a speed (hooks/transcript.js swarmeyeTps),
    // so on a Claude agent the reading and its divider stay hidden.
    this.usageCostEl = elt('span', 'pane-usage-cost');
    this.usageCacheEl = elt('span', 'pane-usage-cache');
    this.usageTpsEl = elt('span', 'pane-usage-tps');
    this.usageTpsDivEl = elt('span', 'pane-usage-div');
    this.usageCostCapEl = elt('span', 'pane-usage-cap');
    // each reading names itself (Cost $0 · Cache 0%); the Cache label goes
    // with its reading in a narrow pane (pane-usage.css)
    this.usageCostCapEl.append(elt('span', 'pane-usage-label', 'Cost'), this.usageCostEl, elt('span', 'pane-usage-div'),
      elt('span', 'pane-usage-label cache', 'Cache'), this.usageCacheEl, this.usageTpsDivEl, this.usageTpsEl);
    // no figures until the first turn: renderUsagePanel shows the group then
    // (a pane renders nothing while unmounted, so it can be built that way)
    setShown(this.usageCostCapEl, false);
    setText(this.usageCtxEl, 'waiting for the first turn…');

    // which upstream this agent talks to, left of the effort. Fixed at launch:
    // main persists meta.model for non-Claude agents alone, so the prefix is
    // the whole signal, and a restart builds a fresh Pane rather than mutating
    // this one.
    // a subscription names the CLI it is actually running in: its own one is
    // 'Codex · subscription', the same subscription in opencode or pi reads
    // 'ChatGPT · opencode' — the bill is the same, the harness is not
    this.usageProviderEl = elt('span', 'pane-usage-provider', this.viaClean
      ? (this.isCodex ? (this.harness === 'codex' ? 'Codex · subscription' : `ChatGPT · ${this.harness}`)
        : this.isGrok ? (this.harness === 'grok' ? 'Grok · subscription' : `X · ${this.harness}`)
        : this.isKiro ? 'Kiro · credits'
        : this.isCursor ? 'Cursor · plan'
        : `${this.isLocal ? 'Local' : this.isOpenAI ? 'OpenAI' : 'OpenRouter'} · ${this.harness}`)
      : 'Anthropic');
    this.usageProviderEl.dataset.tip = this.viaClean
      // pi has no permission prompts at all — its author considers them
      // security theatre — so it runs unattended whatever the Options toggle
      // says, and the chip is where that is admitted
      ? (this.harness === 'pi'
        ? `pi agent — straight to ${upstream}, no Claude Code. Always auto: pi gates no tool calls`
        : `${this.harness === 'clean' ? 'Clean' : this.harness} agent — straight to ${upstream}, `
          + `no Claude Code${this.isLocal ? ', and nothing billed' : ''}`)
      : 'Runs on Anthropic';
    this.usageEffortEl = elt('span', 'pane-usage-effort');
    this.usageModelEl = elt('span', 'pane-usage-model');
    this.usageModelEl.addEventListener('click', () => this.openModelPicker());
    // provider / effort / model ride the row's right edge as one outlined pill,
    // the only capsule that is drawn rather than filled
    const usageRight = elt('span', 'pane-usage-cap pane-usage-right');
    usageRight.append(this.usageProviderEl, this.usageEffortEl, this.usageModelEl);

    /* the equalizer opens the row, left of every reading — syncUsagePanel
     * (placeBusy, pane-usage.js) parks it back in the header while the panel
     * is switched off, so the busy signal is never lost with it */
    this.usageRowEl = elt('div', 'pane-usage-row');
    const usageRow = this.usageRowEl;
    usageRow.append(capCtx, this.usageCostCapEl, usageRight);
    this.usageEl.append(usageRow);
  },

  /* Show or hide the panel, and keep the terminal's row count honest — the
   * panel's rows are rows the terminal no longer has. */
  syncUsagePanel() {
    const was = this.usageEl.style.display !== 'none';
    this.usageEl.style.display = showUsagePanel ? '' : 'none';
    if (showUsagePanel) this.renderUsagePanel();
    this.placeBusy();
    this.syncModelChip(); // the panel takes the model over from the header

    if (showUsagePanel !== was && this.fit) this.refit();
  },

  /* The busy equalizer belongs to the panel's left edge, ahead of every
   * reading. With the panel off there is no left edge to sit on, so it goes
   * back to its old header slot rather than disappearing with the row. */
  placeBusy() {
    const home = showUsagePanel ? this.usageRowEl : this.statusEl.parentNode;
    if (this.busyEl.parentNode === home && (!showUsagePanel || home.firstChild === this.busyEl)) return;
    if (showUsagePanel) home.prepend(this.busyEl);
    else home.insertBefore(this.busyEl, this.statusEl);
  },

  renderUsagePanel() {
    // display is the option flag, not visibility: a pane in a workspace nobody
    // is looking at is detached from the DOM, and repainting it is work for a
    // panel that isn't on screen
    if (!this.el.isConnected || this.usageEl.style.display === 'none') return;
    const u = this.usage;
    if (!u) {
      // no turn counted yet — either a brand-new agent or one just /clear'ed,
      // in which case last conversation's figures must not linger
      setText(this.usageCtxEl, 'waiting for the first turn…');
      if (this.usageBarFillEl.style.width !== '0%') this.usageBarFillEl.style.width = '0%';
      this.usageEl.classList.remove('hot');
      setText(this.usageCostEl, '');
      setText(this.usageCacheEl, '');
      this.renderTps(0, false);
      // an empty pill is a stray blob: the spend capsule goes with its figures
      setShown(this.usageCostCapEl, false);
      return;
    }

    // a bare model's window is a fact its catalog already carries, so the
    // meter uses it rather than the Claude 200k/1M guess. Looked up until it
    // lands: config:get can arrive after a restored pane was built. ctxOf
    // asks every catalog — the OpenRouter list alone never held a local
    // model, so such a pane measured against a window its server never had.
    if (!this.orCtx && this.orSlug) this.orCtx = Catalog.ctxOf(this.orSlug);
    const limit = this.orCtx || (u.context > CONTEXT_WINDOW ? CONTEXT_WINDOW_LARGE : CONTEXT_WINDOW);
    const filled = Math.min(100, Math.round((u.context / limit) * 100));
    const width = filled + '%';
    if (this.usageBarFillEl.style.width !== width) this.usageBarFillEl.style.width = width;
    // red past 100k tokens on any window, or near the top of a small one
    // that never reaches 100k
    this.usageEl.classList.toggle('hot', u.context > CONTEXT_HOT || filled >= 90);
    setTip(this.usageBarEl, `Context in use: ${u.context.toLocaleString()} of ${fmtTokens(limit)} tokens — `
      + (this.viaClean ? 'no auto-compaction here: /clear starts the conversation over' : 'Claude Code compacts the conversation as this fills'));
    setText(this.usageCtxEl, `${fmtTokens(u.context)} / ${fmtTokens(limit)}`);

    setShown(this.usageCostCapEl, true);
    setText(this.usageCostEl, (u.partial ? '≈' : '') + fmtCost(u.cost));
    setTip(this.usageCostEl, 'Estimated spend for this agent at list prices — in '
      + fmtTokens(u.input) + ' · out ' + fmtTokens(u.output)
      + ' · cache read ' + fmtTokens(u.cacheRead) + ' · cache write ' + fmtTokens(u.cacheWrite)
      + (u.partial ? ' (session was already long when SwarmEye started counting, so this is a floor)' : ''));

    const cached = u.cacheRead + u.cacheWrite + u.input;
    const hit = cached ? Math.round((u.cacheRead / cached) * 100) : 0;
    setText(this.usageCacheEl, hit + '%');
    setTip(this.usageCacheEl, 'Share of input served from the prompt cache at a tenth of the price — higher is cheaper');
    this.renderTps(u.tps || 0, !!u.tpsWall);
    // the transcript's model is the same one ModelUpdate carries, but it can
    // arrive first on a reattach — take it when the chip is still blank
    if (!this.modelLabel && u.model) this.setModel(prettyModelName(u.model));
  },

  /* How fast the newest turn generated, in output tokens per second. Only the
     three SwarmEye harnesses report one; a Claude Code agent never does, and
     the reading and its divider are hidden rather than showing a zero.

     The two flavours are not the same measurement, so the tooltip says which:
     a llama.cpp endpoint gives the clean agent its own decode rate, while
     opencode and pi can only be timed from the outside, prompt processing
     included. Comparing the two would otherwise read as a slowdown. */
  renderTps(tps, wall) {
    const on = tps > 0;
    setShown(this.usageTpsEl, on);
    setShown(this.usageTpsDivEl, on);
    if (!on) return;
    setText(this.usageTpsEl, (tps < 10 ? tps.toFixed(1) : Math.round(tps)) + ' t/s');
    setTip(this.usageTpsEl, wall
      ? 'Output tokens per second on the newest turn, timed by SwarmEye across the whole response — prompt processing and any pause inside it count against it, so this reads lower than the server\'s own rate'
      : 'Output tokens per second on the newest turn, as the server itself reported it — its decode rate, prompt processing excluded');
  },

  /* ---- model chip ---- */

  setModel(label) {
    if (!label) return;
    this.modelLabel = label;
    this.syncModelChip();
    // the tier usually lands after the first tool calls, so the streak can
    // already be long by the time we learn it is Opus
    this.syncRightsize();
  },

  setEffort(label) {
    if (!label) return;
    this.effortLabel = label;
    this.syncModelChip();
  },

  /* One model, one place: the cost & context panel owns it whenever that
   * panel is on, and the header chip only fills in when it is off. The
   * effort label rides along in both spots, left of the model. */
  syncModelChip() {
    const inPanel = this.usageEl.style.display !== 'none';
    const tip = this.modelTip + ' — click to switch, keeping the conversation';
    // the header's sub-line under the name: which harness, and — while the
    // panel holds the model chip — on which model; with the panel off the
    // header's own chip says it
    setText(this.sublineEl, [this.viaClean ? this.harness : 'Claude Code', inPanel && this.modelLabel].filter(Boolean).join(' · '));
    setText(this.llmEl, this.modelLabel);
    setTip(this.llmEl, tip);
    setShown(this.llmEl, !!this.modelLabel && !inPanel);
    setText(this.usageModelEl, this.modelLabel);
    setTip(this.usageModelEl, tip);
    setShown(this.usageModelEl, !!this.modelLabel);
    setText(this.effortEl, this.effortLabel);
    setTip(this.effortEl, this.effortTip);
    setShown(this.effortEl, !!this.effortLabel && !inPanel);
    setText(this.usageEffortEl, this.effortLabel);
    setTip(this.usageEffortEl, this.effortTip);
    setShown(this.usageEffortEl, !!this.effortLabel);
  }
});

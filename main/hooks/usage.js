/* The usage accounting: each session's running transcript totals (tokens,
 * cost, context, speed, burn series), their persistence in usage.json, and
 * the closing summary read a beat after each Stop. HookMonitor methods,
 * attached in index.js. */

const fs = require('fs');
const config = require('../config');
const { readJsonState } = require('../jsonstate');
const { priceFor } = require('./pricing');
const { closingText, swarmeyeTps, swarmeyeContext, readNew } = require('./transcript');

/* How much transcript to parse in one go. Only bytes appended since the last
 * turn are read, so this cap only bites on the first read of a long session
 * reattached from a previous run: its oldest turns then fall outside the
 * totals, which is what the `partial` flag tells the renderer. */
const USAGE_MAX_READ = 4 * 1024 * 1024;
const USAGE_SERIES_MAX = 60; // per-turn token points kept per session

/* How many already-counted message ids to remember per session. A message's
 * repeated lines are adjacent, so a small window is plenty — this only has to
 * outlive the handful of lines one assistant turn writes. */
const USAGE_SEEN_MAX = 400;

/* Coalescing window for writing the totals back to config.json. */
const USAGE_PERSIST_MS = 3000;

/* How much of an agent's closing message rides along with its Stop — to a
 * worker's report, a Telegram reply. Long enough for a real "here's what I
 * changed", short enough to quote. */
const SUMMARY_MAX = 600;

/* Claude Code fires the Stop hook *before* that turn's assistant message is in
 * the transcript, so the read a Stop triggers finds the message from the turn
 * *before* it — every closing summary was one turn behind. An agent that keeps
 * going corrects itself on its next turn; an orchestrator's worker is closed
 * the moment it finishes, so its report kept whatever was there. For a worker
 * with active skills that is the skill preamble ("Ready. What's the task?") — which, typed
 * back to an orchestrator's lead as the worker's report, reads as a worker that
 * did nothing, and the lead delegates the same work again. That is the wave
 * after wave the orchestrator kept starting on 2026-08-13.
 *
 * So the transcript is read once more shortly after the Stop, and those reads
 * say `settled`: a worker's report is filed from one of those only. Two passes,
 * because the flush is a race and not a fixed delay, and a short tail rather
 * than the whole file — only the newest message matters here, and on Windows
 * every read is a WSL round trip. */
const SUMMARY_SETTLE_MS = [700, 2500];
const SUMMARY_TAIL = 128 * 1024;

const usageMethods = {
  /* The closing message of the turn that just ended, read a beat after its Stop
   * (see SUMMARY_SETTLE_MS). Deliberately independent of the usage bookkeeping
   * above: a worker's agent is closed the instant it finishes, which drops that
   * session's tally — and this read has to outlive it, because the message it
   * is waiting for is written after the agent is already gone. It reads a tail
   * and counts nothing, so it can neither double-bill nor disturb the totals.
   *
   * The handles are kept per session because "outlive the agent" has to stop
   * somewhere: a killed session's pair still fired seconds later and re-read a
   * path for a pane that no longer exists, so cleanup() cancels them. */
  settleSummary(sessionId, transcriptPath) {
    let timers = this.settleTimers.get(sessionId);
    if (!timers) this.settleTimers.set(sessionId, timers = new Set());
    for (const ms of SUMMARY_SETTLE_MS) {
      const timer = setTimeout(async () => {
        timers.delete(timer);
        const res = await readNew(transcriptPath, 0, SUMMARY_TAIL);
        const said = res ? closingText(res.text) : '';
        if (!said) return;
        this.onEvent(sessionId, {
          event: 'UsageUpdate',
          tool: null,
          message: null,
          model: null,
          usage: this.snapshot(sessionId),
          summary: said.slice(0, SUMMARY_MAX),
          settled: true, // a worker's report is filed from these only
        });
      }, ms);
      timers.add(timer);
    }
  },

  /* Running per-session totals, keyed to the transcript they were read from:
   * a different file is a different conversation, so the tally starts over
   * rather than continuing on top of somebody else's numbers. */
  usageState(sessionId, transcriptPath) {
    let st = this.usage.get(sessionId);
    if (!st || st.path !== transcriptPath) {
      st = {
        path: transcriptPath,
        offset: 0,
        busy: false,
        rearm: null, // pending re-read for a Stop that arrived mid-read (see refreshFromTranscript)
        partial: false, // true once a read had to skip bytes: totals are a lower bound
        input: 0, output: 0, cacheRead: 0, cacheWrite: 0,
        cost: 0,
        context: 0,
        turns: 0,
        tps: 0, tpsWall: false, // newest turn's generation speed (see swarmeyeTps)
        series: [],
        seen: new Set(), // message ids already billed (see refreshFromTranscript)
        seenOrder: [],
      };
      this.usage.set(sessionId, st);
    }
    return st;
  },

  turnsOf(id) {
    return (this.usage.get(id) || {}).turns || 0;
  },

  /* Has this message already been counted? Claude Code writes one JSONL line
   * per content block and repeats the *whole* message's usage on every one of
   * them, so a thinking + text + tool_use turn appears three times with
   * identical numbers. Billing each line inflates the totals several-fold. */
  countedAlready(st, id) {
    if (!id) return false; // no id to dedupe on — count it rather than lose it
    if (st.seen.has(id)) return true;
    st.seen.add(id);
    st.seenOrder.push(id);
    if (st.seenOrder.length > USAGE_SEEN_MAX) st.seen.delete(st.seenOrder.shift());
    return false;
  },

  /* What the renderer draws in the cost & context panel — also exactly what
   * gets persisted, so a restart can hand it straight back. */
  snapshot(sessionId) {
    const st = this.usage.get(sessionId);
    if (!st) return null;
    return {
      input: st.input,
      output: st.output,
      cacheRead: st.cacheRead,
      cacheWrite: st.cacheWrite,
      cost: st.cost,
      context: st.context,
      turns: st.turns,
      tps: st.tps,
      tpsWall: st.tpsWall,
      partial: st.partial,
      model: this.models.get(sessionId) || null,
      series: st.series.slice(),
    };
  },

  /* Totals outlive the app: closing SwarmEye leaves the agent running in tmux,
   * so its spend so far is still true when the window comes back. The
   * transcript offset rides along, which is what lets the next Stop pick up
   * from where this run stopped reading instead of re-counting the file. */
  persistUsage() {
    // a turn boundary for every agent is still too often to write on, so the
    // writes are coalesced (and flushed on quit — see stop()).
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => this.flushUsage(), USAGE_PERSIST_MS);
  },

  /* Its own file, not config.json — the runstate.json split in main.js, for the
   * same reason. These totals are a few hundred bytes and change every few
   * seconds, while config.json is far larger: writing them there sized every
   * save by everything else in it. */
  flushUsage() {
    clearTimeout(this.persistTimer);
    this.persistTimer = null;
    const out = {};
    for (const [id, st] of this.usage) {
      out[id] = { ...this.snapshot(id), path: st.path, offset: st.offset };
    }
    // tmp+rename like config.js: this fires every few seconds, and a torn file
    // fails to parse at boot, which resets every agent's transcript offset to 0
    // (a multi-MB re-read each) and loses its spend history
    try {
      fs.writeFileSync(this.usageFile + '.tmp', JSON.stringify(out));
      fs.renameSync(this.usageFile + '.tmp', this.usageFile);
    } catch (err) {
      this.debugLog('[hooks] usage persist failed: ' + err.message);
    }
  },

  restoreUsage() {
    let saved = readJsonState(this.usageFile, null);
    // totals written by a version that still kept them in config.json: taken
    // over once, so upgrading doesn't blank a running agent's cost panel
    if (!saved) saved = config.load().usage || {};
    for (const [id, s] of Object.entries(saved)) {
      if (!s || typeof s.path !== 'string') continue;
      this.usage.set(id, {
        path: s.path,
        // must be a number: on Windows the offset is interpolated into shell
        // arithmetic (readNew), so a corrupt/hand-edited usage.json with a
        // string here would land text on a command line
        offset: Number.isFinite(s.offset) ? s.offset : 0,
        busy: false,
        rearm: null,
        partial: !!s.partial,
        input: s.input || 0,
        output: s.output || 0,
        cacheRead: s.cacheRead || 0,
        cacheWrite: s.cacheWrite || 0,
        cost: s.cost || 0,
        context: s.context || 0,
        turns: s.turns || 0,
        tps: s.tps || 0,
        tpsWall: !!s.tpsWall,
        series: Array.isArray(s.series) ? s.series : [],
        seen: new Set(),
        seenOrder: [],
      });
      if (s.model) this.models.set(id, s.model);
    }
  },

  /* Sessions that didn't survive the restart (tmux gone) leave their totals
   * behind — drop them once the reconciled list of live ids is known. */
  pruneUsage(liveIds) {
    const live = new Set(liveIds);
    let dropped = false;
    for (const id of [...this.usage.keys()]) {
      if (live.has(id)) continue;
      this.usage.delete(id);
      this.models.delete(id);
      dropped = true;
    }
    if (dropped) this.persistUsage();
    // same pass for the tokens: a session that didn't survive can't come back
    // with the one it was launched with, and its entry would sit there for good
    let staleTokens = false;
    for (const id of [...this.tokens.keys()]) {
      if (live.has(id)) continue;
      this.tokens.delete(id);
      staleTokens = true;
    }
    if (staleTokens) this.persistTokens();
  },

  /* Read whatever the transcript gained since the last turn, and fold it into
   * this session's totals: tokens, cost, the live context size, and one burn
   * sample per turn. Fires once per Stop event (turn boundary), not per tool
   * call. Both follow-up events are pushed after the Stop that triggered them
   * — the renderer's model chip and cost panel catch up a beat later. */
  async refreshFromTranscript(sessionId, transcriptPath) {
    const st = this.usageState(sessionId, transcriptPath);
    // two turns landing together must not read the same bytes twice — but the
    // second one is re-armed rather than dropped: when it is the *last* Stop of
    // a turn (a sidechain's Stop and the final one inside one slow read),
    // dropping it loses that turn's tokens and its closing summary for good.
    // One pending re-arm per session, and only while the session still exists.
    if (st.busy) {
      if (!st.rearm) {
        st.rearm = setTimeout(() => {
          st.rearm = null;
          if (this.usage.get(sessionId) === st) this.refreshFromTranscript(sessionId, transcriptPath);
        }, 1000);
      }
      return;
    }
    st.busy = true;
    try {
      const res = await readNew(transcriptPath, st.offset, USAGE_MAX_READ);
      if (!res) return;
      if (res.truncated) st.partial = true;
      // A turn can land mid-write, leaving a half-written final line that
      // won't parse. Leave its bytes unconsumed so the next read sees the line
      // whole, rather than advancing past it and losing that turn entirely.
      const lastNl = res.text.lastIndexOf('\n');
      const pending = lastNl < 0 ? res.text : res.text.slice(lastNl + 1);
      st.offset = res.size - Buffer.byteLength(pending, 'utf8');

      let model = null;
      let turnTokens = 0;
      let summary = ''; // the newest assistant text block — what the agent said last
      for (const line of res.text.split('\n')) {
        if (!line || line.charCodeAt(0) !== 123 /* { */) continue;
        let entry;
        // a truncated read starts mid-line, and the last line can be a
        // half-written one — both simply fail to parse and are skipped
        try { entry = JSON.parse(line); } catch { continue; }
        const msg = entry && entry.message;
        const u = msg && msg.usage;
        if (!u || entry.type !== 'assistant') continue;
        // synthetic entries are Claude Code's own local messages (API errors,
        // interrupts): all-zero usage, never billed — and letting one through
        // would blank the context reading until the next real turn
        if (msg.model === '<synthetic>') continue;
        // What the agent actually said, for its closing summary. Read
        // before the dedupe below, not after: Claude Code writes one line per
        // content block and repeats the message's usage on each, so a turn
        // whose thinking block comes first would have its text line skipped as
        // "already counted". Sub-agent turns are somebody else's answer.
        if (entry.isSidechain !== true && Array.isArray(msg.content)) {
          const text = msg.content
            .filter((c) => c && c.type === 'text' && typeof c.text === 'string')
            .map((c) => c.text.trim())
            .filter(Boolean)
            .join('\n\n');
          if (text) summary = text;
        }
        if (this.countedAlready(st, msg.id)) continue;

        const input = u.input_tokens || 0;
        const output = u.output_tokens || 0;
        const cacheRead = u.cache_read_input_tokens || 0;
        const write1h = (u.cache_creation && u.cache_creation.ephemeral_1h_input_tokens) || 0;
        const write5m = (u.cache_creation && u.cache_creation.ephemeral_5m_input_tokens) || 0;
        // older entries only carry the flat total — bill those at the 5m rate
        const cacheWrite = (write1h + write5m) || u.cache_creation_input_tokens || 0;
        const price = priceFor(msg.model);
        // Anthropic prices carry only input/output and bill cache by the
        // multipliers; an OpenRouter price carries its own cacheRead /
        // cacheWrite rates (0 is a real rate there, so `!= null`, not `||`)
        const cost = (input * price.input
          + output * price.output
          + cacheRead * (price.cacheRead != null ? price.cacheRead : price.input * 0.1)
          + (price.cacheWrite != null
            ? cacheWrite * price.cacheWrite
            : write1h * price.input * 2 + (cacheWrite - write1h) * price.input * 1.25)) / 1e6;

        st.input += input;
        st.output += output;
        st.cacheRead += cacheRead;
        st.cacheWrite += cacheWrite;
        st.cost += cost;
        turnTokens += input + output + cacheRead + cacheWrite;

        if (msg.model) model = msg.model;
        // the speed of the newest turn that reported one, not an average: what
        // the panel shows is how fast the agent is generating now
        const rate = swarmeyeTps(u);
        if (rate) { st.tps = rate.tps; st.tpsWall = rate.wall; }
        // the newest main-chain prompt IS the live context size; sub-agent
        // (sidechain) turns run in their own window and must not stomp it
        if (entry.isSidechain !== true) st.context = swarmeyeContext(u) || (input + cacheRead + cacheWrite);
      }

      if (turnTokens > 0) {
        st.series.push({ t: Date.now(), tokens: turnTokens });
        if (st.series.length > USAGE_SERIES_MAX) st.series.shift();
      }
      if (model && this.models.get(sessionId) !== model) {
        this.models.set(sessionId, model);
        this.onEvent(sessionId, { event: 'ModelUpdate', tool: null, message: null, model });
      }
      this.persistUsage();
      this.onEvent(sessionId, {
        event: 'UsageUpdate',
        tool: null,
        message: null,
        model: null, // the chip's model rides ModelUpdate only (see applyHookEvent)
        usage: this.snapshot(sessionId),
        // rides along rather than getting its own event: this read is the only
        // place the transcript is opened, and the renderer wants both at once
        summary: summary ? summary.slice(0, SUMMARY_MAX) : null,
      });
    } finally {
      st.busy = false;
    }
  },
};

module.exports = { usageMethods };

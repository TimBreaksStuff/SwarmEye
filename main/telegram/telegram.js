/* The Telegram bridge: every agent event out to one chat, every reply back
 * into the agent it answers.
 *
 * Outbound is the same stream the bell draws (main/hooks/ -> onEvent) plus
 * the pty's own exits, so a phone hears exactly what the app does: an agent
 * asking for a decision, a turn finishing (with its closing summary), an agent
 * gone. Inbound is Telegram's reply-to: every message this bridge sends is
 * remembered as message_id -> session id, so replying to it types the answer
 * into that agent and nothing else has to be addressed or named.
 *
 * Two rules hold the security of this down, because a reply here is literal
 * keystrokes in an agent that may be running with permissions skipped:
 *   - only the configured chat id is ever acted on; every other update is
 *     dropped without an answer, so a stranger who guesses the bot's name
 *     learns nothing and reaches nothing.
 *   - the chat id is adopted once, from an explicit /start, and only while
 *     none is saved. After that the bridge is deaf to every other chat.
 * The token lives in config.json under userData with the other keys and never
 * crosses IPC — status() reports that one is saved, never what it is. */

const config = require('../config');
const api = require('./api');
const commands = require('./commands');

// message_id -> session id, for reply routing. Capped because it grows by one
// per event forwarded and a long day is thousands; the oldest entries are the
// ones nobody replies to any more.
const ROUTE_MAX = 500;
// a turn's closing summary lands a beat after its Stop (hooks/
// SUMMARY_SETTLE_MS), so the "done" message waits this long to carry it
const SUMMARY_WAIT_MS = 3000;
// what a reply may type at an agent in one go
const REPLY_MAX = 2000;
// after a failed poll, before the next one — a network that is down must not
// become a spin
const BACKOFF_MS = 5000;
/* The gap between typing a reply and pressing Enter. One write of `text + \r`
 * arrives as a single chunk, which Claude's input box reads as a paste with a
 * newline in it: the text fills the box and nothing is submitted. Two writes,
 * distinctly timed, are a paste and then a keystroke. The renderer's prompt
 * injection has the same constant for the same reason
 * (features/addagent/inject.js SUBMIT_DELAY_MS). */
const SUBMIT_DELAY_MS = 150;
// how long /new waits for the renderer to say what its launch came to
const SPAWN_WAIT_MS = 30000;
/* How long a /exit typed from the phone marks its agent's pane for closing.
 * An exit inside it closes the pane, since nobody is at the machine to click
 * ✕; one after it (a /exit the agent never acted on, then a crash) leaves the
 * pane open with its last output, like any exit. */
const CLOSE_WAIT_MS = 60000;
const EXIT_COMMAND = /^\/(exit|quit)\b/i;

class TelegramBridge {
  constructor({ write, sessionInfo, list, usage, toRenderer, debugLog }) {
    this.write = write; // types at one agent — main.js hands the pty manager's
    this.sessionInfo = sessionInfo;
    this.list = list; // every live session, for /agents
    this.usage = usage; // the last Anthropic usage snapshot, for /usage
    // a push to the renderer; false when there is no window to push to
    this.toRenderer = toRenderer;
    this.debugLog = debugLog || (() => {});
    // session id -> 'working' | 'waiting' | 'idle', from the hook events
    this.states = new Map();
    this.spawns = new Map(); // /new request id -> its resolve
    this.spawnSeq = 0;
    this.routes = new Map();
    // an exit reaches this bridge after the pane's metadata is already gone,
    // so every event that could name a session remembers how
    this.labels = new Map();
    this.pendingStop = new Map(); // session id -> timer waiting for a summary
    this.summaries = new Map(); // session id -> the summary that settled
    this.closing = new Map(); // session id -> until when its exit closes the pane
    this.running = false;
    this.gen = 0; // bumped by start and stop; a poll loop ends when it is not its own
    this.offset = 0;
    this.lastError = null;
    this.username = null;
    this.queue = Promise.resolve(); // sends go out one at a time, in order
  }

  /* --------------------------------------------------------------- config */

  token() { return config.load().telegramToken || ''; }

  chatId() { return config.load().telegramChatId || ''; }

  configured() { return api.validToken(this.token()); }

  /* The switch in Options. Off keeps the token and the adopted chat and stops
   * the bridge dead: nothing is sent, and the poll stops too — a reply is only
   * answerable because a message went out for it to reply to, so listening
   * with the sending half off would route nothing. */
  enabled() { return config.load().telegramEnabled !== false; }

  status() {
    return {
      configured: this.configured(),
      enabled: this.enabled(),
      chatId: this.chatId(),
      username: this.username,
      error: this.lastError,
    };
  }

  setEnabled(on) {
    config.patch({ telegramEnabled: !!on });
    if (on) this.start(); else this.stop();
    return this.status();
  }

  /* Save a token, after proving it is real — a typo must fail in Options, not
   * silently at the first agent event. Starts (or restarts) the poll, which is
   * also what listens for the /start that adopts the chat. */
  async setToken(token) {
    token = String(token || '').trim();
    if (!api.validToken(token)) throw new Error('that does not look like a bot token');
    const me = await api.getMe(token);
    this.username = me && me.username ? me.username : null;
    // a different bot means a different chat: ids are per-bot, so keeping the
    // old one would point every message at a chat this token cannot write to
    const patch = { telegramToken: token };
    if (token !== this.token()) patch.telegramChatId = '';
    config.patch(patch);
    this.lastError = null;
    this.restart();
    return this.status();
  }

  clear() {
    this.stop();
    config.patch({ telegramToken: '', telegramChatId: '' });
    this.routes.clear();
    this.username = null;
    this.lastError = null;
    return this.status();
  }

  /* The Options row's Test button: proves the whole path, chat included. It
   * ignores the switch — testing a bridge you have turned off is a fair thing
   * to want, and it says so by working. */
  async test() {
    if (!this.configured()) throw new Error('no bot token saved');
    if (!api.validChat(this.chatId())) throw new Error('no chat yet — send /start to the bot');
    await api.sendMessage(this.token(), this.chatId(), 'SwarmEye is connected. Agent events will arrive here.');
    return this.status();
  }

  /* ---------------------------------------------------------------- events */

  /* One hook event, as the renderer's bell gets it. Only the three that say
   * something a person away from the machine can act on are forwarded — the
   * per-tool traffic would be hundreds of messages an hour and says nothing. */
  onEvent(sessionId, payload) {
    const event = payload && payload.event;
    // what /agents reports — kept whether or not anything is forwarded
    if (event && !payload.settled) {
      this.states.set(sessionId, event === 'Notification' ? 'waiting'
        : event === 'Stop' || event === 'SessionStart' ? 'idle' : 'working');
    }
    if (!this.running || !api.validChat(this.chatId())) return;
    if (event === 'Notification') {
      this.send(sessionId, '🔔 ' + this.label(sessionId) + ' needs you\n'
        + (payload.message || 'waiting for your decision')
        + '\n\nReply to this message to answer.');
    } else if (event === 'Stop') {
      this.armStop(sessionId);
    } else if (payload && payload.settled && payload.summary) {
      this.summaries.set(sessionId, payload.summary);
    }
  }

  /* A finished turn is worth one message, and the useful half of it — what the
   * agent said as it stopped — arrives a beat later on its own event. So the
   * message waits for it, and goes out plain if none came. */
  armStop(sessionId) {
    if (this.pendingStop.has(sessionId)) return;
    this.summaries.delete(sessionId);
    const timer = setTimeout(() => {
      this.pendingStop.delete(sessionId);
      const said = this.summaries.get(sessionId);
      this.summaries.delete(sessionId);
      this.send(sessionId, '✅ ' + this.label(sessionId) + ' finished a turn'
        + (said ? '\n' + said : '')
        + '\n\nReply to this message to send it a prompt.');
    }, SUMMARY_WAIT_MS);
    this.pendingStop.set(sessionId, timer);
  }

  /* A pane that ended. `detached` is the app letting a tmux agent live on at
   * quit — nothing happened to the agent, so nothing is reported. Returns
   * whether the pane should close with it: true only for an exit asked for
   * from the phone within CLOSE_WAIT_MS (see handle). */
  onExit(sessionId, exitCode, detached) {
    if (detached) return false;
    const closeBy = this.closing.get(sessionId);
    this.closing.delete(sessionId);
    this.states.delete(sessionId);
    const timer = this.pendingStop.get(sessionId);
    if (timer) { clearTimeout(timer); this.pendingStop.delete(sessionId); }
    if (this.running && api.validChat(this.chatId())) {
      this.send(null, '⛔ ' + this.label(sessionId) + ' exited'
        + (typeof exitCode === 'number' && exitCode !== 0 ? ' (code ' + exitCode + ')' : ''));
    }
    return !!closeBy && Date.now() <= closeBy;
  }

  /* "Rex · swarmeye" — whatever of it is still known. A session whose
   * metadata has already been dropped (every exit) is named from the last
   * event that saw it, and by its id only if there never was one. */
  label(sessionId) {
    const s = this.sessionInfo ? this.sessionInfo(sessionId) : null;
    if (!s) return this.labels.get(sessionId) || sessionId;
    const name = s.agentName + (s.workspaceName ? ' · ' + s.workspaceName : '');
    this.labels.set(sessionId, name);
    while (this.labels.size > ROUTE_MAX) this.labels.delete(this.labels.keys().next().value);
    return name;
  }

  /* One outbound message, queued behind the last so ordering survives and a
   * burst cannot outrun Telegram's rate limit. `sessionId` is what a reply to
   * it will be routed to; null means the message answers nothing. `markup` is
   * an optional reply_markup (the /ws buttons). */
  send(sessionId, text, markup) {
    this.queue = this.queue.then(async () => {
      try {
        const msg = await api.sendMessage(this.token(), this.chatId(), text, markup);
        if (sessionId && msg && msg.message_id) this.route(msg.message_id, sessionId);
        this.lastError = null;
      } catch (err) {
        this.lastError = String((err && err.message) || err);
        this.debugLog('[telegram] send failed: ' + this.lastError);
      }
    });
    return this.queue;
  }

  route(messageId, sessionId) {
    this.routes.set(messageId, sessionId);
    while (this.routes.size > ROUTE_MAX) this.routes.delete(this.routes.keys().next().value);
  }

  // a message that answers nothing — the commands' replies
  say(text, markup) { return this.send(null, text, markup); }

  async answer(queryId, text) {
    try { await api.answerCallbackQuery(this.token(), queryId, text); } catch (err) {
      this.debugLog('[telegram] answer failed: ' + err.message);
    }
  }

  /* ----------------------------------------------------------------- spawn */

  /* /new: the renderer owns every launch (the cap, the prompt injection), so
   * this asks it and waits for features/telegram/remote.js to say what came of
   * it — { sessionId } or { reason }. */
  spawn(workspaceId, text) {
    const reqId = 'tg_' + (++this.spawnSeq);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.spawns.delete(reqId);
        resolve({ reason: 'timeout' });
      }, SPAWN_WAIT_MS);
      this.spawns.set(reqId, (res) => { clearTimeout(timer); resolve(res); });
      if (!this.toRenderer('telegram:spawn', { reqId, workspaceId, text })) {
        this.onSpawned({ reqId, reason: 'no-window' });
      }
    });
  }

  onSpawned(res) {
    const done = res && this.spawns.get(res.reqId);
    if (!done) return; // answered after its timeout
    this.spawns.delete(res.reqId);
    done({
      sessionId: typeof res.sessionId === 'string' ? res.sessionId : null,
      reason: String(res.reason || ''),
    });
  }

  /* ----------------------------------------------------------------- poll */

  start() {
    if (this.running || !this.configured() || !this.enabled()) return;
    this.running = true;
    // the phone's "/" menu; a failure costs the menu, not the bridge
    api.setMyCommands(this.token(), commands.COMMANDS).catch((err) => {
      this.debugLog('[telegram] setMyCommands failed: ' + err.message);
    });
    this.loop(++this.gen);
  }

  stop() {
    this.running = false;
    this.gen++;
    for (const timer of this.pendingStop.values()) clearTimeout(timer);
    this.pendingStop.clear();
  }

  restart() {
    this.stop();
    // the offset is per-token: a new bot's update ids start again
    this.offset = 0;
    this.start();
  }

  /* A stopped loop can sit in its long poll for 30s more, so `running` alone
   * would let it live on beside the loop a restart began. */
  async loop(gen) {
    while (this.gen === gen) {
      try {
        const updates = await api.getUpdates(this.token(), this.offset);
        for (const u of updates || []) {
          if (this.gen !== gen) return;
          this.offset = Math.max(this.offset, u.update_id + 1);
          try {
            if (u.callback_query) await this.handleTap(u.callback_query);
            else await this.handle(u.message);
          } catch (err) {
            this.debugLog('[telegram] update failed: ' + err.message);
          }
        }
        if (this.gen === gen) this.lastError = null;
      } catch (err) {
        if (this.gen !== gen) return;
        this.lastError = String((err && err.message) || err);
        this.debugLog('[telegram] poll failed: ' + this.lastError);
        await new Promise((r) => setTimeout(r, BACKOFF_MS));
      }
    }
  }

  /* One inbound message. Everything that is not the configured chat ends here,
   * silently: an answer would tell a stranger the bot is live. */
  async handle(msg) {
    if (!msg || !msg.chat || typeof msg.text !== 'string') return;
    const from = String(msg.chat.id);
    const saved = this.chatId();

    if (!api.validChat(saved)) {
      // first contact: the one moment a chat can claim this bridge, and only
      // by asking for it in as many words
      if (msg.text.trim().split(/\s+/)[0] !== '/start') return;
      config.patch({ telegramChatId: from });
      await api.sendMessage(this.token(), from,
        'SwarmEye is connected. Agent events arrive here — reply to one to answer that agent.'
        + ' /ws picks a workspace to start agents in.');
      return;
    }
    if (from !== saved) return;

    // a reply to an agent's message goes to that agent even when it starts
    // with a slash — /compact typed at an agent is the agent's command
    const replyTo = msg.reply_to_message && this.routes.get(msg.reply_to_message.message_id);
    if (!replyTo) {
      await commands.run(this, msg.text);
      return;
    }
    const text = msg.text.replace(/[\r\n]+/g, ' ').trim().slice(0, REPLY_MAX);
    if (!text) return;
    if (!this.sessionInfo || !this.sessionInfo(replyTo)) {
      await api.sendMessage(this.token(), saved, 'That agent is gone — nothing was typed.');
      return;
    }
    // an agent told to quit from the phone takes its pane with it
    if (EXIT_COMMAND.test(text)) this.closing.set(replyTo, Date.now() + CLOSE_WAIT_MS);
    // straight into the pane, exactly as if it had been typed there — the
    // text, a beat, then Enter as its own keystroke (see SUBMIT_DELAY_MS)
    this.write(replyTo, text);
    await new Promise((r) => setTimeout(r, SUBMIT_DELAY_MS));
    this.write(replyTo, '\r');
    await api.sendMessage(this.token(), saved, '➡ sent to ' + this.label(replyTo));
  }

  /* A tap on an inline button. Same gate as a message: the adopted chat or
   * nothing, and no answer at all to anyone else. */
  async handleTap(query) {
    const saved = this.chatId();
    const chat = query && query.message && query.message.chat;
    if (!chat || !api.validChat(saved) || String(chat.id) !== saved) return;
    await commands.tap(this, query);
  }
}

module.exports = { TelegramBridge };

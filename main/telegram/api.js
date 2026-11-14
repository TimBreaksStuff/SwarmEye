/* The Telegram Bot API, as much of it as this app uses: six calls over plain
 * HTTPS, no dependency.
 *
 * The bot token is the whole credential — anyone holding it can read and write
 * that bot's chats — so it never leaves main: it goes into the URL of these
 * requests and nowhere else, and no function here returns it. TOKEN_RE is the
 * shape BotFather issues (`<bot id>:<secret>`); it is checked before the token
 * is ever interpolated into a URL.
 *
 * getUpdates is a *long* poll: the request itself waits up to POLL_SECONDS for
 * something to arrive, so the bridge is one open request rather than a timer,
 * and a reply reaches an agent in about as long as it takes to type it. No
 * webhook, which would mean a public URL pointed at this machine. */

const BASE = 'https://api.telegram.org/bot';
const TOKEN_RE = /^\d{5,20}:[A-Za-z0-9_-]{30,64}$/;
// chats are signed 64-bit ids; groups and channels are the negative ones
const CHAT_RE = /^-?\d{1,20}$/;
const POLL_SECONDS = 30;
// Telegram's own limit is 4096 UTF-16 units per message; leave room for the
// header line the bridge puts above the body
const TEXT_MAX = 3500;

function validToken(token) {
  return TOKEN_RE.test(token || '');
}

function validChat(chatId) {
  return CHAT_RE.test(String(chatId || ''));
}

/* One API call. `timeoutMs` covers the whole round trip — for getUpdates that
 * has to outlast the long poll itself, or every poll would abort on its own
 * timeout. Throws with Telegram's own description when it answers an error,
 * because that text ("Unauthorized", "chat not found") is what the Options row
 * shows the user. */
async function call(token, method, body, timeoutMs = 20000) {
  if (!validToken(token)) throw new Error('no usable bot token');
  const res = await fetch(BASE + token + '/' + method, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await res.json().catch(() => null);
  if (!data || data.ok !== true) {
    throw new Error((data && data.description) || 'Telegram answered HTTP ' + res.status);
  }
  return data.result;
}

/* Who the token belongs to — the one call that says a token is real. */
function getMe(token) {
  return call(token, 'getMe', {});
}

/* `markup` is an optional reply_markup — the inline buttons /ws draws. */
function sendMessage(token, chatId, text, markup) {
  // no parse_mode on purpose: agent output is arbitrary text and Markdown
  // parsing would reject it (or silently eat characters) at the worst moment
  const body = {
    chat_id: String(chatId),
    text: String(text).slice(0, TEXT_MAX),
    disable_notification: false,
  };
  if (markup) body.reply_markup = markup;
  return call(token, 'sendMessage', body);
}

/* A button tap must be answered, or the phone shows it spinning. `text` is
 * the small toast the tap gets. */
function answerCallbackQuery(token, id, text) {
  return call(token, 'answerCallbackQuery', { callback_query_id: String(id), text: String(text || '') });
}

/* The phone's "/" menu: what the bridge's commands are called and what they do. */
function setMyCommands(token, commands) {
  return call(token, 'setMyCommands', { commands });
}

/* The long poll. `offset` is the id after the last update handled: Telegram
 * treats it as an acknowledgement and never sends those again, which is what
 * keeps a restart from replaying old replies into an agent. */
function getUpdates(token, offset) {
  return call(
    token,
    'getUpdates',
    { offset, timeout: POLL_SECONDS, allowed_updates: ['message', 'callback_query'] },
    (POLL_SECONDS + 15) * 1000,
  );
}

module.exports = {
  validToken, validChat, getMe, sendMessage, answerCallbackQuery, setMyCommands, getUpdates,
  POLL_SECONDS, TEXT_MAX,
};

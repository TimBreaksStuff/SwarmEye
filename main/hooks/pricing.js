/* What a transcript's turn cost: the model id's list price per million tokens.
 * The only file here that knows the upstream providers — each one is asked
 * first whether an id is its own, so nothing falls into the Claude tier. */

const openrouter = require('../upstreams/openrouter');
const local = require('../upstreams/local');
const openai = require('../upstreams/openai');
const codex = require('../upstreams/codex');
const grok = require('../upstreams/grok');

/* List price per million tokens, matched against the model id. Cache reads
 * bill at 0.1x input; cache writes at 1.25x (5-minute TTL) or 2x (1-hour) —
 * the transcript reports that split per entry, so the cost is exact rather
 * than an average. An id that matches nothing falls back to Sonnet-tier
 * instead of guessing high. (Sonnet 5's introductory rate is lower than the
 * list price used here, which makes its cost an upper bound until that
 * promotion ends.) */
const MODEL_PRICES = [
  [/fable|mythos/, { input: 10, output: 50 }],
  [/opus/, { input: 5, output: 25 }],
  [/sonnet/, { input: 3, output: 15 }],
  [/haiku/, { input: 1, output: 5 }],
];
const FALLBACK_PRICE = { input: 3, output: 15 };

function priceFor(model) {
  const id = String(model || '');
  // a model on the user's own server costs nothing to run. It has to be asked
  // first: a local id often has no '/' ('qwen3-coder:30b'), so without this it
  // falls past every branch below into the Claude-tier fallback and invents
  // spend at $3/$15 per million tokens.
  if (local.isLocal(id)) return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  // an OpenAI id has no '/' either ('gpt-5.2', 'o4-mini'), so it would fall
  // the same way — into the Claude fallback, billed at Sonnet's rate instead
  // of its own. main/upstreams/openai.js carries the list prices the API will not serve.
  const oai = openai.priceFor(id);
  if (oai) return oai;
  // a Codex agent runs on the ChatGPT subscription, so its turns carry no
  // per-token bill at all — and its ids ('gpt-5.5') would otherwise be priced
  // as a Claude tier for the same reason an OpenAI one would
  if (codex.isOurs(id)) return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  // and a Grok agent runs on the X subscription, for the same reason
  if (grok.isOurs(id)) return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  // an OpenRouter slug ('provider/model') prices from the fetched catalog —
  // exact rates, including the published cache read/write prices (carried as
  // cacheRead/cacheWrite, which the cost formula below prefers over the
  // Anthropic multipliers). A slug the catalog doesn't know bills zero and
  // keeps counting tokens, rather than guessing a Claude-tier price that
  // would be wrong by an order of magnitude.
  if (id.includes('/')) return openrouter.priceFor(id) || { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  for (const [re, price] of MODEL_PRICES) if (re.test(id)) return price;
  return FALLBACK_PRICE;
}

module.exports = { MODEL_PRICES, FALLBACK_PRICE, priceFor };

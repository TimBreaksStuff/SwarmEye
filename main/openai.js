/* OpenAI's own API: one key from platform.openai.com unlocks the GPT models
 * for agent launches, billed per token to that key. Model values are
 * 'oai:<id>' ('oai:gpt-5.2'), decoded by slugOf() — the same scheme
 * providers.js uses for OpenRouter and local.js for the user's own server.
 *
 * This is local.js's shape with a fixed endpoint: agent/clean.js already
 * speaks the OpenAI wire format, so an 'oai:' agent is that same script
 * pointed at api.openai.com by SWARMEYE_API_URL. What it needs that a local
 * server does not is a price table and a model list, and neither can be
 * fetched: GET /v1/models returns *only* {id, object, created, owned_by,
 * shutdown_date} — no prices, no context window, and no field saying which
 * models even work on /v1/chat/completions.
 *
 * So MODELS below is curated, and the catalog is the *intersection* of it
 * with what the key can actually see. That is the honest version of a filter:
 * a model we have no price for is never offered, rather than offered and
 * billed at a guess. The cost is that a new OpenAI model needs a line here —
 * see ./README.md.
 *
 * Not offered on purpose, because the clean agent is a tool-using agent:
 *   · every '-codex' and '-pro' id, and gpt-5.6-cyber — Responses-API only,
 *     so /v1/chat/completions rejects them outright
 *   · gpt-6-astra — chat-completions works, but tool calling there does not
 *     (it needs the Responses API, and it rejects reasoning_effort 'none')
 * From gpt-5.4 on, chat-completions tool calling requires reasoning_effort
 * 'none'; `effort` below carries that, and cmd() puts it on the launch line.
 *
 * The key lives in config.json and never crosses IPC (status() reports counts
 * only); the catalog gets its own file for the reason the other two do
 * (main/config.js). */
const path = require('path');
const config = require('./config');
const providers = require('./providers');
const { toShellPath } = require('./platform');

const PREFIX = 'oai:';
const BASE_URL = 'https://api.openai.com/v1';
/* 'sk-proj-…' today, 'sk-svcacct-…'/'sk-admin-…'/plain 'sk-…' beside it, and
 * the body is base64url — OpenAI documents none of that, so this is
 * deliberately permissive about length and strict only about the charset,
 * which is the load-bearing half: the key is handed to the session over the
 * tmux socket (keyEnv), and a character outside this set could not survive
 * the environment it lands in. Lengths have changed once already (48 -> ~164)
 * and broke every validator that pinned them. */
const KEY_RE = /^sk-[A-Za-z0-9_-]{20,400}$/;
// model ids as OpenAI spells them: 'gpt-5.2', 'o4-mini'. providers.SLUG_RE
// minus the '~' aliases and the vendor slash.
const ID_RE = /^[A-Za-z0-9._-]{1,128}$/;

/* The models this app offers on an OpenAI key, with the two facts the API
 * will not tell us. Prices are USD per *million* tokens as listed on
 * developers.openai.com/api/docs/pricing, read 2026-09-07:
 *
 *   in  — input          cr — cached input
 *   out — output         cw — cache write (5.6-and-later only; 0 = not charged)
 *   ctx — total context window
 *   effort — reasoning_effort the launch must pin, or '' to send none at all
 *
 * `effort: 'none'` is not a preference, it is what makes tools work: from
 * gpt-5.4 on, chat-completions refuses tool calling at any other value. The
 * older models below take tools *with* reasoning, so nothing is pinned for
 * them and the model's own default stands.
 *
 * gpt-5.6-sol's price is promotional (listed as running at least until
 * 2026-11-21) and will rise; the rest are standard tier. */
const MODELS = [
  // id, label, ctx, in, cr, cw, out, effort
  ['gpt-5.6-sol', 'GPT-5.6 Sol', 1050000, 4.0, 0.4, 5.0, 20.0, 'none'],
  ['gpt-5.6-terra', 'GPT-5.6 Terra', 1050000, 2.0, 0.2, 2.5, 12.0, 'none'],
  ['gpt-5.6-luna', 'GPT-5.6 Luna', 1050000, 0.2, 0.02, 0.25, 1.2, 'none'],
  ['gpt-5.5', 'GPT-5.5', 1050000, 5.0, 0.5, 0, 30.0, 'none'],
  ['gpt-5.4', 'GPT-5.4', 1050000, 2.5, 0.25, 0, 15.0, 'none'],
  ['gpt-5.4-mini', 'GPT-5.4 mini', 400000, 0.75, 0.075, 0, 4.5, 'none'],
  ['gpt-5.4-nano', 'GPT-5.4 nano', 400000, 0.2, 0.02, 0, 1.25, 'none'],
  // 5.2 and older take tools and reasoning together — nothing to pin
  ['gpt-5.2', 'GPT-5.2', 400000, 1.75, 0.175, 0, 14.0, ''],
  ['gpt-5.1', 'GPT-5.1', 400000, 1.25, 0.125, 0, 10.0, ''],
  ['gpt-5', 'GPT-5', 400000, 1.25, 0.125, 0, 10.0, ''],
  ['gpt-5-mini', 'GPT-5 mini', 400000, 0.25, 0.025, 0, 2.0, ''],
  ['gpt-5-nano', 'GPT-5 nano', 400000, 0.05, 0.005, 0, 0.4, ''],
  ['o3', 'o3', 200000, 2.0, 0.5, 0, 8.0, ''],
  ['o3-mini', 'o3-mini', 200000, 1.1, 0.55, 0, 4.4, ''],
  ['o4-mini', 'o4-mini', 200000, 1.1, 0.275, 0, 4.4, ''],
  ['gpt-4.1', 'GPT-4.1', 1000000, 2.0, 0.5, 0, 8.0, ''],
  ['gpt-4.1-mini', 'GPT-4.1 mini', 1000000, 0.4, 0.1, 0, 1.6, ''],
  ['gpt-4.1-nano', 'GPT-4.1 nano', 1000000, 0.1, 0.025, 0, 0.4, ''],
  ['gpt-4o', 'GPT-4o', 128000, 2.5, 1.25, 0, 10.0, ''],
  ['gpt-4o-mini', 'GPT-4o mini', 128000, 0.15, 0.075, 0, 0.6, ''],
];
const BY_ID = new Map(MODELS.map((m) => [m[0], m]));

/* 'oai:gpt-5.2' -> 'gpt-5.2'; null for anything that is not one of ours. */
function slugOf(value) {
  if (typeof value !== 'string' || !value.startsWith(PREFIX)) return null;
  const id = value.slice(PREFIX.length);
  return ID_RE.test(id) ? id : null;
}

function key() {
  const k = String(config.load().openaiKey || '');
  return KEY_RE.test(k) ? k : '';
}

function configured() {
  return !!key();
}

function setKey(raw) {
  const k = String(raw || '').trim();
  if (!KEY_RE.test(k)) throw new Error('that does not look like an OpenAI key (sk-…)');
  config.patch({ openaiKey: k });
}

function clearKey() {
  config.patch({ openaiKey: '' });
  config.saveOpenaiCatalog(null);
}

function catalog() {
  const cat = config.loadOpenaiCatalog();
  return cat ? cat.models : [];
}

/* Is this bare model id one of ours? hooks.js asks before pricing a
 * transcript: an OpenAI id has no '/' to mark it as non-Claude, so without
 * this 'gpt-5.2' falls through to the Claude-tier fallback and is billed at
 * Sonnet's $3/$15 instead of its own rate. */
function isOpenAI(id) {
  return catalog().some((m) => m.id === id);
}

function status() {
  const cat = config.loadOpenaiCatalog();
  return {
    configured: configured(),
    models: cat ? cat.models.length : 0,
    fetchedAt: cat ? cat.fetchedAt : null,
  };
}

/* GET /v1/models, kept to the rows MODELS knows and slimmed to the shape the
 * pickers and hooks.js read. The response carries no prices and no context
 * windows, so both come from the table; what the request is actually for is
 * the *account's* view — a key that cannot see a model must not be offered
 * it, and `shutdown_date` retires one the day OpenAI does. */
async function fetchCatalog() {
  const k = key();
  if (!k) throw new Error('no OpenAI key saved');
  let res;
  try {
    res = await fetch(BASE_URL + '/models', {
      headers: { Authorization: 'Bearer ' + k },
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    throw new Error('could not reach api.openai.com');
  }
  if (res.status === 401) throw new Error('OpenAI rejected that key');
  if (!res.ok) throw new Error('OpenAI answered HTTP ' + res.status);
  const data = (await res.json()).data;
  if (!Array.isArray(data)) throw new Error('unexpected /v1/models response');
  const today = new Date().toISOString().slice(0, 10);
  const models = data
    .filter((m) => m && typeof m.id === 'string' && BY_ID.has(m.id))
    // announced shutdowns retire a row on the day, rather than leaving a
    // model in the pickers that has stopped answering
    .filter((m) => !(typeof m.shutdown_date === 'string' && m.shutdown_date <= today))
    .map((m) => {
      const [id, label, ctx, mIn, cr, cw, out] = BY_ID.get(m.id);
      // per-token, as the OpenRouter catalog stores them
      return { id, label, ctx, in: mIn / 1e6, out: out / 1e6, cr: cr / 1e6, cw: cw / 1e6 };
    })
    .sort((a, b) => a.id.localeCompare(b.id));
  if (!models.length) throw new Error('that key can see none of the models SwarmEye offers');
  config.saveOpenaiCatalog({ fetchedAt: Date.now(), models });
  return models.length;
}

/* The launch command for an OpenAI agent: providers.cleanCmd's shape with
 * SWARMEYE_API_URL pointed at api.openai.com, exactly as local.cmd points it
 * at the user's own server — agent/clean.js is the same script either way.
 * Null when no key is saved, node is missing, or a token would break the
 * single-quoted tmux command the whole string lands inside; the caller turns
 * that into a visible "cannot launch" rather than a guess.
 *
 * No key on the command line: keyEnv() hands it to the session over the tmux
 * socket, so it never sits in a string `ps` can read. */
function cmd(slug, { system, yolo, skills } = {}) {
  if (!configured() || !ID_RE.test(slug)) return null;
  const row = BY_ID.get(slug);
  if (!row) return null;
  if (providers.missingBin('clean')) return null;
  const script = toShellPath(path.join(__dirname, '..', 'agent', 'clean.js').replace('app.asar', 'app.asar.unpacked'));
  if (!script || !providers.SAFE_ARG_RE.test(script)) return null;
  if (system && !providers.SAFE_ARG_RE.test(system)) return null;
  let cmdline = `env ${providers.NODE_PATH} SWARMEYE_API_URL="${BASE_URL}/chat/completions"`
    + ` node "${script}" --model ${slug}`;
  // what makes tools work at all on gpt-5.4 and later — see MODELS
  if (row[7]) cmdline += ` --reasoning-effort ${row[7]}`;
  if (system) cmdline += ` --system "${system}"`;
  if (yolo) cmdline += ' --yolo';
  for (const dir of providers.safeSkillDirs(skills)) cmdline += ` --skill "${dir}"`;
  return cmdline;
}

/* The key as a variable handed to the session over the tmux socket, exactly
 * as providers.keyEnv and local.keyEnv do it and for the same reason. Null
 * for any model value that is not ours. */
function keyEnv(model) {
  if (!slugOf(model)) return null;
  const k = key();
  return k ? { name: 'SWARMEYE_API_KEY', value: k } : null;
}

/* Per-million list prices for a transcript-reported id, in the shape
 * hooks.js prices everything else. Null when the id is not one of ours. */
function priceFor(id) {
  const m = catalog().find((entry) => entry.id === id);
  if (!m) return null;
  return { input: m.in * 1e6, output: m.out * 1e6, cacheRead: m.cr * 1e6, cacheWrite: m.cw * 1e6 };
}

module.exports = { slugOf, configured, setKey, clearKey, status, catalog, isOpenAI, fetchCatalog, cmd, keyEnv, priceFor };

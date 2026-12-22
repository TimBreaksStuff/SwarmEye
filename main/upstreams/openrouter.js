/* OpenRouter integration: one API key unlocks the whole model catalog for
 * agent launches. A catalog model runs in one of the three bare harnesses —
 * our own clean agent by default (agent/clean.js), or opencode / pi
 * (main/upstreams/foreign.js builds those) — never inside Claude Code. Spellings:
 * 'oc:<slug>' (and the legacy 'or:'), 'opencode:<slug>', 'pi:<slug>'
 * (main/upstreams/harnesses.js routes them).
 *
 * The key lives in config.json; the slimmed catalog has its own file
 * (main/config.js — it is 45KB that changes twice a month, and every config
 * write was paying for it). The key never crosses IPC: config:get ships the
 * catalog only, and status() reports counts, not key material. */
const config = require('../config');
const { decoder, cleanCommand } = require('./launchkit');

const MODELS_URL = 'https://openrouter.ai/api/v1/models';
// sk-or-v1-<64 hex> today, but only the shell-safety of the charset is
// load-bearing: the key lands inside the single-quoted tmux launch command,
// so quotes, $, backticks, backslashes and whitespace must be impossible.
const KEY_RE = /^[A-Za-z0-9._-]{20,240}$/;
// catalog slugs: 'qwen/qwen3-coder-next', ':free' variants, '~...-latest'
// aliases. Same shell-safety rule as the key.
const SLUG_RE = /^[~A-Za-z0-9._/:-]{1,128}$/;
// 'oc:<slug>' launches the *clean* agent (agent/clean.js): our own CLI
// talking OpenAI format straight to OpenRouter, no Claude Code harness at
// all — see clean-agent-plan.md.
const CLEAN_PREFIX = 'oc:';
/* 'or:' was the other spelling: the same catalog model *inside* Claude Code,
 * behind an ANTHROPIC_BASE_URL env prefix. Nothing has offered it since the
 * pickers went clean-everywhere, so the prefix and its tier-alias machinery
 * are gone; a session persisted with the old spelling launches as a
 * clean agent on the same model rather than failing. */
const LEGACY_PREFIX = 'or:';

/* 'oc:qwen/qwen3-coder-next' -> 'qwen/qwen3-coder-next' (and the legacy 'or:'
 * spelling with it); null for anything that is not a well-formed value. */
function cleanSlugOf(value) {
  if (typeof value !== 'string') return null;
  const prefix = value.startsWith(CLEAN_PREFIX) ? CLEAN_PREFIX
    : value.startsWith(LEGACY_PREFIX) ? LEGACY_PREFIX : null;
  if (!prefix) return null;
  const slug = value.slice(prefix.length);
  return SLUG_RE.test(slug) ? slug : null;
}

function hasKey() {
  return KEY_RE.test(config.load().openrouterKey || '');
}

function setKey(key) {
  if (!KEY_RE.test(key)) throw new Error('that does not look like an OpenRouter key');
  config.patch({ openrouterKey: key });
  spendCache = { at: 0, data: null }; // a new key's spend is a different account's
}

function clearKey() {
  config.patch({ openrouterKey: '' });
  config.saveCatalog(null); // its own file since 2.7.0 — see main/config.js
  spendCache = { at: 0, data: null };
}

function status() {
  const cfg = config.load();
  const cat = config.loadCatalog();
  return {
    configured: KEY_RE.test(cfg.openrouterKey || ''),
    models: cat ? cat.models.length : 0,
    fetchedAt: cat ? cat.fetchedAt : null,
  };
}

/* Every read of the catalog goes through here — the renderer's pickers get it
 * verbatim over config:get, and priceFor resolves against
 * it — so the '~vendor/model-latest' rolling aliases are dropped at this one
 * point rather than at fetch time, which also cleans a catalog already saved.
 * OpenRouter serves them, but the CLI rejects the leading '~' as a malformed
 * model id ("It may not exist or you may not have access to it") before a
 * request is ever made; each one duplicates a concrete model in the list
 * anyway. */
function catalog() {
  const cat = config.loadCatalog();
  return cat ? cat.models.filter((m) => !m.id.startsWith('~')) : [];
}

/* GET /api/v1/models (public, no auth) slimmed to what the app reads: the
 * picker wants id + label + prices, the cost panel wants per-token prices,
 * the launch env wants the context window. ':batch' variants are batch-API
 * endpoints an interactive agent can't use, and models that don't emit text
 * can't drive a CLI — both dropped. */
async function fetchCatalog() {
  const res = await fetch(MODELS_URL, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error('OpenRouter answered HTTP ' + res.status);
  const data = (await res.json()).data;
  if (!Array.isArray(data)) throw new Error('unexpected catalog shape');
  const models = data
    .filter((m) => m && typeof m.id === 'string' && SLUG_RE.test(m.id)
      && !m.id.endsWith(':batch')
      && /->text/.test((m.architecture && m.architecture.modality) || '->text'))
    .map((m) => ({
      id: m.id,
      label: typeof m.name === 'string' ? m.name : m.id,
      ctx: Number(m.context_length) || 0,
      // per-token USD, as OpenRouter reports them
      in: Number(m.pricing && m.pricing.prompt) || 0,
      out: Number(m.pricing && m.pricing.completion) || 0,
      cr: Number(m.pricing && m.pricing.input_cache_read) || 0,
      cw: Number(m.pricing && m.pricing.input_cache_write) || 0,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
  if (!models.length) throw new Error('catalog came back empty');
  config.saveCatalog({ fetchedAt: Date.now(), models });
  return models.length;
}

const OPENCODE_PREFIX = 'opencode:';
const PI_PREFIX = 'pi:';
const opencodeSlugOf = decoder(OPENCODE_PREFIX, SLUG_RE);
const piSlugOf = decoder(PI_PREFIX, SLUG_RE);

/* The launch command for a clean agent: `node agent/clean.js` with the key
 * as an env prefix, in place of any `claude` invocation. It composes under
 * hooks.claudeCmd exactly like a claude launch — the SWARMEYE_* env vars are
 * what the script reports its state through, and the trailing
 * `--settings <path>` claude flag it appends is ignored by the script's arg
 * parser, so hooks/ needs no clean-agent branch. Null when the key is
 * missing or any token would break the single-quoted tmux command the whole
 * string lands inside — the caller treats that as "cannot launch".
 *
 * `system` carries the role prompt (its charset is enforced quote-free by
 * roles.js/sessions.js, and re-checked in launchkit.cleanCommand). */
function cleanCmd(slug, opts) {
  const key = config.load().openrouterKey || '';
  if (!KEY_RE.test(key) || !SLUG_RE.test(slug)) return null;
  // no OPENROUTER_API_KEY here: keyEnv() hands it to the session over the
  // tmux socket, so the key never sits in a command line anyone can read
  return cleanCommand(slug, opts);
}

/* A pane restart gets a fresh session id, so resuming means naming the
 * previous session's conversation. Session ids are main's own ('s_' +
 * base36) but re-checked here — this lands on the same command line. */
function cleanContinueArg(oldSessionId) {
  return /^[A-Za-z0-9_-]{1,64}$/.test(oldSessionId || '') ? ' --continue-from ' + oldSessionId : '';
}

/* The key as a variable to hand the *session*, never a word in the command
 * that starts it. Anything in that command string is world-readable to every
 * process running as this user — `ps -eo args` shows it, and tmux itself
 * republishes it as `#{pane_start_command}`, which is how an agent following
 * this repo's own `ps` advice would print the key into its scrollback and
 * transcript. sessions.js passes this to `tmux new-session -e NAME=value`,
 * which sets it over the socket and keeps it out of both.
 *
 * All three bare-harness spellings read OPENROUTER_API_KEY. Null for a plain
 * Claude model (it must not be handed an OpenRouter key at all) and when no
 * usable key is saved — the command builders above already turn that into a
 * visible "cannot launch" message.
 *
 * KEY_RE has already guaranteed the value is a single shell-safe token — no
 * quotes, $, backticks, backslashes or whitespace — so it survives the shell
 * that expands it there without needing any quoting of its own. */
function keyEnv(model) {
  const key = config.load().openrouterKey || '';
  if (!KEY_RE.test(key)) return null;
  if (cleanSlugOf(model) || opencodeSlugOf(model) || piSlugOf(model)) {
    return { name: 'OPENROUTER_API_KEY', value: key };
  }
  return null;
}

/* Spend on the key, from GET /api/v1/key (usage_daily/weekly/monthly in USD,
 * plus what's left of a per-key credit limit), and the account-wide credit
 * balance from GET /api/v1/credits. The docs call /credits management-key
 * only; a plain sk-or-v1 inference key in fact answers 200, so it is asked
 * for — but treated as optional, since that is undocumented behaviour that
 * could be withdrawn. Cached for a minute so the renderer's pollers and any
 * manual refreshes share one request; null when no key is saved. */
let spendCache = { at: 0, data: null };
async function fetchSpend() {
  const key = config.load().openrouterKey || '';
  if (!KEY_RE.test(key)) return null;
  if (spendCache.data && Date.now() - spendCache.at < 60000) return spendCache.data;
  const opts = { headers: { Authorization: 'Bearer ' + key }, signal: AbortSignal.timeout(15000) };
  const [res, credRes] = await Promise.all([
    fetch('https://openrouter.ai/api/v1/key', opts),
    // never rejects: the balance is a bonus row, not worth failing spend over
    fetch('https://openrouter.ai/api/v1/credits', opts).catch(() => null),
  ]);
  if (!res.ok) throw new Error('OpenRouter answered HTTP ' + res.status);
  const d = (await res.json()).data || {};
  let credits = null;
  if (credRes && credRes.ok) {
    const c = (await credRes.json().catch(() => ({}))).data || {};
    if (typeof c.total_credits === 'number' && typeof c.total_usage === 'number') {
      credits = { total: c.total_credits, used: c.total_usage };
    }
  }
  spendCache = {
    at: Date.now(),
    data: {
      daily: typeof d.usage_daily === 'number' ? d.usage_daily : null,
      weekly: typeof d.usage_weekly === 'number' ? d.usage_weekly : null,
      monthly: typeof d.usage_monthly === 'number' ? d.usage_monthly : null,
      remaining: typeof d.limit_remaining === 'number' ? d.limit_remaining : null,
      limit: typeof d.limit === 'number' ? d.limit : null,
      credits,
    },
  };
  return spendCache.data;
}

/* Per-million-token list prices for a transcript-reported model id, in the
 * shape hooks/ prices Claude models ({input, output} USD/M plus the cache
 * rates OpenRouter publishes). Null when the id isn't in the catalog — the
 * caller shows tokens without a dollar figure rather than a wrong price. */
function priceFor(modelId) {
  const m = catalog().find((entry) => entry.id === modelId);
  if (!m) return null;
  return { input: m.in * 1e6, output: m.out * 1e6, cacheRead: m.cr * 1e6, cacheWrite: m.cw * 1e6 };
}

module.exports = {
  KEY_RE, SLUG_RE, cleanSlugOf, opencodeSlugOf, piSlugOf, cleanCmd, cleanContinueArg, keyEnv,
  hasKey, setKey, clearKey, status, catalog, fetchCatalog, priceFor, fetchSpend,
};

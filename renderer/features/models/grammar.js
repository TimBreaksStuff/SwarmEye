/* renderer/features/models/grammar.js — what a model value means.
 *
 * The table is main's (main/upstreams/harnesses.js SPELLINGS), handed over `models:list`
 * at boot: one row per saved spelling, { prefix, upstream, harness }. A bare
 * value ('opus') is a Claude tier and matches no row. Only the prefix is
 * matched here — main re-checks every slug before it reaches a shell.
 *
 * upstream: who serves the model — 'openrouter' | 'local' | 'openai' |
 *           'codex' | 'grok' | 'kiro' | 'cursor'
 * harness:  what runs it — 'clean' (our agent) | 'opencode' | 'pi', or the
 *           subscription CLI itself ('codex', 'grok', 'kiro', 'cursor')
 *
 * The harness pickers offer three *slots* ('oc:', 'opencode:', 'pi:'). The
 * 'oc:' slot is the upstream's own agent: the clean one on OpenRouter and the
 * local endpoint, the CLI itself on a subscription. */

export const SPELLINGS = [];

export function installSpellings(list) {
  if (!Array.isArray(list) || !list.length) throw new Error('models:list returned no spellings');
  SPELLINGS.length = 0;
  SPELLINGS.push(...list);
}

const SLOT_HARNESS = { 'opencode:': 'opencode', 'pi:': 'pi' };
export const SLOTS = ['oc:', 'opencode:', 'pi:'];

/* { prefix, upstream, harness, slug } for a non-Claude value, else null. */
export function parse(model) {
  const v = String(model || '');
  const s = SPELLINGS.find((x) => v.startsWith(x.prefix));
  return s ? { ...s, slug: v.slice(s.prefix.length) } : null;
}

export const upstreamOf = (model) => (parse(model) || {}).upstream || null;
export const harnessOf = (model) => (parse(model) || {}).harness || null;
/* the slug behind any prefix ('' for a Claude tier) */
export const slugOf = (model) => (parse(model) || {}).slug || '';

/* The prefix of an upstream's spelling for one slot, or null when that
 * upstream has none (OpenAI, Kiro and Cursor fill only the 'oc:' slot). */
export function spelling(upstream, slot = 'oc:') {
  const rows = SPELLINGS.filter((s) => s.upstream === upstream);
  const row = SLOT_HARNESS[slot] ? rows.find((s) => s.harness === SLOT_HARNESS[slot]) : rows[0];
  return row ? row.prefix : null;
}

/* The slot a value sits in ('' for a Claude tier). */
export function slotOf(model) {
  const h = harnessOf(model);
  if (!h) return '';
  return Object.keys(SLOT_HARNESS).find((slot) => SLOT_HARNESS[slot] === h) || 'oc:';
}

/* The same model in another slot, on the server it was already on. A slot
 * the upstream does not have leaves the value alone — rewriting an 'oai:'
 * value would send it to a server that has never heard of the model. */
export function withHarness(model, slot) {
  const p = parse(model);
  if (!p || !p.slug || !SLOTS.includes(slot)) return model;
  const prefix = spelling(p.upstream, slot);
  return prefix ? prefix + p.slug : model;
}

/* CLI *and* upstream in one string, for the callers that must treat a move
 * between the two as a different agent: a conversation lives in the store of
 * one harness talking to one server, and cannot be resumed against another. */
export function harnessKey(model) {
  const p = parse(model);
  if (!p) return null;
  if (p.upstream === 'openrouter' || p.harness === p.upstream) return p.harness;
  return p.upstream + '-' + p.harness;
}

/* Not a Claude Code agent on a Claude tier: no --effort to type, no skill
 * system, no /focus, no permission footer to steer, and a conversation only
 * the same harness can resume. Every gate that used to test for 'oc:' means
 * this. */
export const isBare = (model) => parse(model) !== null;

/* Whether the flat clean/opencode/pi select (the orchestrator's)
 * applies: only an OpenRouter or local value, whose CLIs are exactly those
 * three. Not OpenAI's — rewriting it would send it to a server that has never
 * heard of the model — and not a subscription's, whose 'oc:' slot is its own
 * CLI (model-menu.js subHarnesses), not the clean agent the select names. */
export const canPickHarness = (model) => ['openrouter', 'local'].includes(upstreamOf(model));

/* What main's refusal of a launch (main/upstreams/harnesses.js launchRefusal) means, in
 * words — '' for a reason this doesn't cover, which the caller shows raw. */
const REFUSALS = {
  'openrouter-key': 'no OpenRouter key saved — add one in ⌨ Options',
  'local-endpoint': 'no local endpoint saved — add one in ⌨ Options',
  'openai-key': 'no OpenAI key saved — add one in ⌨ Options',
  'codex-login': 'not signed in to Codex — run `codex login` in a terminal, then Connect in ⌨ Options',
  'cursor-login': 'not signed in to Cursor — run `cursor-agent login` in a terminal, then Connect in ⌨ Options',
  'kiro-login': 'not signed in to Kiro — run `kiro-cli login` in a terminal, then Connect in ⌨ Options',
  'grok-login': 'not signed in to Grok — run `grok login` in a terminal, then Connect in ⌨ Options',
};
export const launchRefusal = (reason) => (Object.prototype.hasOwnProperty.call(REFUSALS, reason) ? REFUSALS[reason] : '');

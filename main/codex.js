/* The OpenAI Codex CLI as a harness: an agent billed to the user's ChatGPT
 * subscription rather than to any API key. Model values are 'codex:<slug>'
 * ('codex:gpt-5.5'), decoded by slugOf().
 *
 * This is the fourth upstream and the third shape. providers.js buys tokens
 * with a key, local.js talks to a server the user runs, openai.js buys tokens
 * from OpenAI — and this one buys nothing: `codex login` has already put a
 * ChatGPT session in ~/.codex/auth.json, and every launch inherits it. So
 * there is no key here to store, validate or hand over. What there is instead
 * is a login to *check*, which is what status() does.
 *
 * The catalog is not fetched over HTTP either: `codex debug models` prints the
 * catalog Codex itself resolved for that login, which is the only authority on
 * what the account may actually run. Rows marked `visibility: "hide"` are
 * Codex's internal ones (auto-review, the cyber models) and are dropped.
 *
 * Prices are zero on purpose, exactly as they are for a local model: a
 * subscription agent has no per-token bill, and isCodex() is what stops
 * hooks.js pricing 'gpt-5.5' at a Claude tier. The pane shows tokens and
 * speed, and no dollar figure that would be fiction.
 *
 * Nothing is ever written into the user's ~/.codex: the launch carries the
 * model, the sandbox mode and the role prompt as `-c` session overrides, which
 * apply to that invocation alone — see agent/codex-agent.js, which is the
 * wrapper that runs the CLI and turns its rollout into SwarmEye's artifacts. */
const path = require('path');
const config = require('./config');
const providers = require('./providers');
const { exec, toShellPath } = require('./platform');

const PREFIX = 'codex:';
// Codex model slugs: 'gpt-5.5', 'gpt-5.6-sol', 'gpt-6-astra'. Same shell-safe
// charset as everything else that lands in the single-quoted tmux command.
const ID_RE = /^[A-Za-z0-9._-]{1,128}$/;
const RESUME_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/* Every codex invocation main makes goes through a *login* shell, for the
 * reason providers.TOOL_PROBE does: the CLI installs itself into ~/.local/bin,
 * which is on a login shell's PATH and not on the one exec() otherwise gets.
 * Probing the wrong shell reported a working install as missing. */
const sh = (cmd) => '${SHELL:-/bin/bash} -lc ' + JSON.stringify(cmd);

/* The same ChatGPT subscription run in one of the two foreign CLIs instead of
 * in Codex. Neither of them reads ~/.codex: opencode carries its own "ChatGPT
 * Pro/Plus" OAuth login (`opencode auth login`) and pi its own `openai-codex`
 * one (`/login` inside pi), so a value has to say which CLI *and* which login
 * — the shape main/local.js already uses for 'lm-opencode:'. Nothing here
 * gates on those logins: SwarmEye cannot see them, and a CLI started without
 * one shows its own sign-in screen in the pane rather than lying about it. */
const OPENCODE_PREFIX = 'codex-opencode:';
const PI_PREFIX = 'codex-pi:';
// what each CLI calls this upstream: opencode names the model
// `openai/<slug>`, pi takes `--provider openai-codex` beside it
const OPENCODE_PROVIDER = 'openai';
const PI_PROVIDER = 'openai-codex';

/* 'codex:gpt-5.5' -> 'gpt-5.5'; null for anything that is not one of ours. */
function slugOf(value) {
  if (typeof value !== 'string' || !value.startsWith(PREFIX)) return null;
  const id = value.slice(PREFIX.length);
  return ID_RE.test(id) ? id : null;
}

function opencodeSlugOf(value) {
  if (typeof value !== 'string' || !value.startsWith(OPENCODE_PREFIX)) return null;
  const id = value.slice(OPENCODE_PREFIX.length);
  return ID_RE.test(id) ? id : null;
}

function piSlugOf(value) {
  if (typeof value !== 'string' || !value.startsWith(PI_PREFIX)) return null;
  const id = value.slice(PI_PREFIX.length);
  return ID_RE.test(id) ? id : null;
}

/* Which CLI a ChatGPT-subscription value names ('codex' | 'opencode' | 'pi'),
 * or null for a value that is not ours at all. Every gate that asked
 * `codex.slugOf(model)` to mean "is this a Codex-upstream agent" asks this. */
function harnessOf(value) {
  if (slugOf(value)) return 'codex';
  return foreignHarness(value);
}

/* This subscription in somebody else's CLI. They share what separates them
 * from the Codex wrapper: their own login, their own conversation store, and
 * the resume id their adapter parks beside the transcript. */
function foreignHarness(value) {
  return opencodeSlugOf(value) ? 'opencode' : piSlugOf(value) ? 'pi' : null;
}

function installed() {
  return !providers.missingBin('codex');
}

/* Is a ChatGPT session actually signed in? `codex login status` exits 0 when
 * one is and 1 when it is not, which is exactly what exec()'s null-on-failure
 * already reports. Cached for a minute: the Options row and every launch gate
 * ask it, and it is a process spawn — on Windows a wsl.exe one. */
let loginCache = { at: 0, ok: false };
async function loggedIn() {
  if (!installed()) return false;
  if (Date.now() - loginCache.at < 60000) return loginCache.ok;
  const out = await exec(sh('codex login status'), 15000);
  loginCache = { at: Date.now(), ok: out !== null };
  return loginCache.ok;
}

function catalog() {
  const cat = config.loadCodexCatalog();
  return cat ? cat.models : [];
}

/* Is this bare model id one of ours? hooks.js asks before pricing a
 * transcript. Codex ids have no '/' either, so without this 'gpt-5.5' lands in
 * the Claude-tier fallback and a subscription agent is billed $3/$15 per
 * million tokens for turns that cost nothing extra. */
function isCodex(id) {
  return catalog().some((m) => m.id === id);
}

async function status() {
  const cat = config.loadCodexCatalog();
  return {
    installed: installed(),
    loggedIn: await loggedIn(),
    models: cat ? cat.models.length : 0,
    fetchedAt: cat ? cat.fetchedAt : null,
  };
}

/* `codex debug models` — the catalog Codex resolved for this login, as JSON.
 * It is half a megabyte (every row carries its own base instructions), hence
 * the raised buffer; what is kept is the four fields a picker and a context
 * meter need. Prices are zero: the subscription has already paid. */
async function fetchCatalog() {
  if (!installed()) throw new Error('the codex CLI is not on PATH in the agent shell');
  const raw = await exec(sh('codex debug models'), 60000, { maxBuffer: 16 * 1024 * 1024 });
  if (raw === null) throw new Error('codex debug models failed — is `codex login` done?');
  let parsed;
  try { parsed = JSON.parse(raw); } catch { throw new Error('codex printed a model list this version cannot read'); }
  const rows = (parsed && parsed.models) || [];
  if (!Array.isArray(rows)) throw new Error('codex printed a model list this version cannot read');
  const models = rows
    // 'hide' is Codex's own marker for the rows it does not offer a user —
    // the auto-review model, the restricted-access ones
    .filter((m) => m && typeof m.slug === 'string' && ID_RE.test(m.slug) && m.visibility === 'list')
    .map((m) => ({
      id: m.slug,
      label: typeof m.display_name === 'string' && m.display_name ? m.display_name : m.slug,
      ctx: Number(m.context_window) || 0,
      in: 0, out: 0, cr: 0, cw: 0,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
  if (!models.length) throw new Error('codex offered no models — is `codex login` done?');
  config.saveCodexCatalog({ fetchedAt: Date.now(), models });
  return models.length;
}

function clearCatalog() {
  config.saveCodexCatalog(null);
  loginCache = { at: 0, ok: false };
}

/* The launch command: `node agent/codex-agent.js`, which runs the CLI as its
 * own child and tails the rollout beside it. Null when codex is missing, or
 * when any token would break the single-quoted tmux command the whole string
 * lands inside — the caller turns that into a visible "cannot launch".
 *
 * No key env of any kind: the CLI reads the ChatGPT session `codex login`
 * saved, which is the entire point of this harness. */
function cmd(slug, { system, yolo, resumeId } = {}) {
  if (!ID_RE.test(slug || '')) return null;
  if (providers.missingBin('codex')) return null;
  const script = toShellPath(path.join(__dirname, '..', 'agent', 'codex-agent.js').replace('app.asar', 'app.asar.unpacked'));
  if (!script || !providers.SAFE_ARG_RE.test(script)) return null;
  if (system && !providers.SAFE_ARG_RE.test(system)) return null;
  let cmdline = `env ${providers.NODE_PATH} node "${script}" --model ${slug}`;
  if (RESUME_ID_RE.test(resumeId || '')) cmdline += ` --resume ${resumeId}`;
  if (system) cmdline += ` --system "${system}"`;
  if (yolo) cmdline += ' --yolo';
  return cmdline;
}

/* The same model in opencode or pi. providers.js builds both commands; this
 * module only says which upstream they are pointed at, the way local.js says
 * which endpoint. No OpenRouter key is needed on either path and none is
 * handed over — the CLI's own subscription login is the credential. */
function opencodeCmd(slug, opts = {}) {
  return ID_RE.test(slug || '') ? providers.opencodeCmd(slug, { ...opts, sub: OPENCODE_PROVIDER }) : null;
}

function piCmd(slug, opts = {}) {
  return ID_RE.test(slug || '') ? providers.piCmd(slug, { ...opts, sub: PI_PROVIDER }) : null;
}

module.exports = { slugOf, opencodeSlugOf, piSlugOf, harnessOf, foreignHarness, installed, loggedIn, status, catalog, isCodex, fetchCatalog, clearCatalog, cmd, opencodeCmd, piCmd };

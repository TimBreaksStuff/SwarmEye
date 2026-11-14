/* AWS's Kiro CLI as a harness: an agent billed to the user's Kiro plan (in
 * credits) rather than to any API key. Model values are 'kiro:<id>'
 * ('kiro:claude-sonnet-5', 'kiro:auto'), decoded by slugOf().
 *
 * main/codex.js's shape: `kiro-cli login` has already put a session in the
 * CLI's own store and every launch inherits it, so there is no key here —
 * only a login to check. The catalog is `kiro-cli chat --list-models`, which
 * answers for that login. One CLI, one upstream: no opencode/pi spellings.
 *
 * Prices stay zero. Kiro's session files carry no token counts at all (it
 * meters credits), so the pane shows context and nothing that would be
 * fiction. Nothing is written into ~/.kiro — see agent/kiro-agent.js. */
const path = require('path');
const config = require('./config');
const providers = require('./providers');
const { exec, toShellPath } = require('./platform');

const PREFIX = 'kiro:';
const ID_RE = /^[A-Za-z0-9._-]{1,128}$/;
const RESUME_ID_RE = /^[A-Za-z0-9-]{1,64}$/;

// a login shell, for the reason main/codex.js gives: ~/.local/bin
const sh = (cmd) => '${SHELL:-/bin/bash} -lc ' + JSON.stringify(cmd);

/* 'kiro:auto' -> 'auto'; null for anything that is not one of ours. */
function slugOf(value) {
  if (typeof value !== 'string' || !value.startsWith(PREFIX)) return null;
  const id = value.slice(PREFIX.length);
  return ID_RE.test(id) ? id : null;
}

function installed() {
  return !providers.missingBin('kiro');
}

/* `kiro-cli whoami` exits non-zero without a login. Cached for a minute: the
 * Options row and every launch gate ask it. */
let loginCache = { at: 0, ok: false };
async function loggedIn() {
  if (!installed()) return false;
  if (Date.now() - loginCache.at < 60000) return loginCache.ok;
  const out = await exec(sh('kiro-cli whoami'), 15000);
  loginCache = { at: Date.now(), ok: out !== null };
  return loginCache.ok;
}

function catalog() {
  const cat = config.loadKiroCatalog();
  return cat ? cat.models : [];
}

async function status() {
  const cat = config.loadKiroCatalog();
  return {
    installed: installed(),
    loggedIn: await loggedIn(),
    models: cat ? cat.models.length : 0,
    fetchedAt: cat ? cat.fetchedAt : null,
  };
}

/* `kiro-cli chat --list-models -f json` → { models: [{ model_id,
 * description, context_window_tokens, rate_multiplier }] }. The credit
 * multiplier goes into the label, since it is the only price there is. */
async function fetchCatalog() {
  if (!installed()) throw new Error('kiro-cli is not on PATH in the agent shell');
  const raw = await exec(sh('kiro-cli chat --list-models -f json'), 60000);
  if (raw === null) throw new Error('kiro-cli --list-models failed — is `kiro-cli login` done?');
  let parsed;
  try { parsed = JSON.parse(raw); } catch { throw new Error('kiro-cli printed a model list this version cannot read'); }
  const rows = parsed && Array.isArray(parsed.models) ? parsed.models : [];
  const models = rows
    .filter((m) => m && typeof m.model_id === 'string' && ID_RE.test(m.model_id))
    .map((m) => ({
      id: m.model_id,
      label: (m.description || m.model_id) + (m.rate_multiplier ? ` · ${m.rate_multiplier}x credits` : ''),
      ctx: Number(m.context_window_tokens) || 0,
      in: 0, out: 0, cr: 0, cw: 0,
    }));
  if (!models.length) throw new Error('kiro-cli offered no models — is `kiro-cli login` done?');
  config.saveKiroCatalog({ fetchedAt: Date.now(), models });
  return models.length;
}

function clearCatalog() {
  config.saveKiroCatalog(null);
  loginCache = { at: 0, ok: false };
}

/* `node agent/kiro-agent.js`, which runs the CLI and tails its session. Null
 * when kiro-cli is missing or a token would break the single-quoted tmux
 * command — the caller turns that into a visible "cannot launch". Kiro has no
 * flag to append a system prompt, so a role preset does not reach it. */
function cmd(slug, { yolo, resumeId } = {}) {
  if (!ID_RE.test(slug || '')) return null;
  if (providers.missingBin('kiro')) return null;
  const script = toShellPath(path.join(__dirname, '..', 'agent', 'kiro-agent.js').replace('app.asar', 'app.asar.unpacked'));
  if (!script || !providers.SAFE_ARG_RE.test(script)) return null;
  let cmdline = `env ${providers.NODE_PATH} node "${script}" --model ${slug}`;
  if (RESUME_ID_RE.test(resumeId || '')) cmdline += ` --resume ${resumeId}`;
  if (yolo) cmdline += ' --yolo';
  return cmdline;
}

module.exports = { slugOf, installed, loggedIn, status, catalog, fetchCatalog, clearCatalog, cmd };

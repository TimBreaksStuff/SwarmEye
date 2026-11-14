/* Local models: one OpenAI-compatible endpoint of the user's own (vLLM,
 * Ollama, llama.cpp) whose models launch a bare harness pointed at it instead
 * of at openrouter.ai — see docs/local-models-plan.md.
 *
 * Model values carry the harness with them, as they do for an OpenRouter
 * model: 'lm:<id>' is the clean agent (agent/clean.js), 'lm-opencode:<id>'
 * and 'lm-pi:<id>' are the two foreign CLIs providers.js knows how to launch,
 * each handed this endpoint instead of OpenRouter's. harnessOf() is the one
 * decoder; the three slugOf's behind it are what the command builders take.
 *
 * This is providers.js in miniature and deliberately so: one base URL, an
 * optional key, a catalog fetched from <base>/models. What it does not have
 * is prices — a local model costs nothing, and isLocal() is what stops
 * hooks.js inventing a bill for it.
 *
 * The base URL lives in config.json and does cross IPC (the Options row shows
 * it); the key never does. The catalog gets its own file for the same reason
 * the OpenRouter one does (main/config.js). */
const path = require('path');
const { execFile } = require('child_process');
const config = require('./config');
const providers = require('./providers');
const { toShellPath, IS_WIN } = require('./platform');

/* Three spellings, one endpoint: which CLI the model runs in. 'lm:' is the
 * clean agent (agent/clean.js, the only harness this had until 3.3.0) and the
 * other two are the same foreign CLIs providers.js launches on an OpenRouter
 * model, each pointed at the user's server instead — see harnessOf(). */
const PREFIX = 'lm:';
const OPENCODE_PREFIX = 'lm-opencode:';
const PI_PREFIX = 'lm-pi:';
/* http(s)://host[:port][/path], and the same shell-safety rule as
 * providers.js's KEY_RE/SLUG_RE: the URL lands inside the single-quoted tmux
 * launch command, so quotes, $, backticks, backslashes and whitespace must be
 * impossible. */
const URL_RE = /^https?:\/\/[A-Za-z0-9._-]+(:\d{1,5})?(\/[A-Za-z0-9._~/-]*)?$/;
// a local server's token, when it wants one at all. Deliberately laxer than
// providers.KEY_RE's 20-char floor (a homelab token is often a word) and the
// same shell-safe charset.
const KEY_RE = /^[A-Za-z0-9._-]{1,240}$/;
// bare ids as a local server reports them: 'qwen3-coder', 'qwen3-coder:30b',
// 'Qwen/Qwen3-Coder-30B'. providers.SLUG_RE minus the '~' aliases.
const ID_RE = /^[A-Za-z0-9._/:-]{1,128}$/;

/* The id the app can use for a row the server names by file path. llama.cpp
 * reports the .gguf it loaded, backslashes and all
 * ('C:\LocalAI\models\Qwen3-27B-UD-Q3_K_XL.gguf'), which ID_RE refuses — it
 * would break the single-quoted tmux command every id lands inside. The bare
 * file name passes, and llama.cpp ignores a request's `model` field (it serves
 * the one model it was started with), so such a row is worth keeping under
 * that name rather than dropping. An id ID_RE already accepts is never
 * rewritten: on vLLM or Ollama the name is what selects the model. Null when
 * even the file name is unusable. */
function safeId(raw) {
  if (ID_RE.test(raw)) return raw;
  const base = raw.split(/[\\/]/).pop().replace(/\.[A-Za-z0-9]{1,8}$/, '');
  return ID_RE.test(base) ? base : null;
}

/* 'lm:qwen3-coder' -> 'qwen3-coder'; null for anything that is not a
 * well-formed local model value. */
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

/* Which CLI a local model value names ('clean' | 'opencode' | 'pi'), or null
 * for a value that is not ours at all. Every gate that used to ask
 * `local.slugOf(model)` to mean "is this a local agent" asks this instead. */
function harnessOf(value) {
  if (slugOf(value)) return 'clean';
  if (opencodeSlugOf(value)) return 'opencode';
  if (piSlugOf(value)) return 'pi';
  return null;
}

/* A local agent in one of the two foreign CLIs. They share what separates
 * them from the clean agent: claude's `--settings` flag would stop them
 * starting, and a restart resumes by the harness's own conversation id. */
function foreignHarness(value) {
  return opencodeSlugOf(value) ? 'opencode' : piSlugOf(value) ? 'pi' : null;
}

/* The saved base URL with any trailing slash gone, or '' when none is saved or
 * what is saved would not survive the launch command. */
function baseUrl() {
  const raw = String(config.load().localBaseUrl || '').replace(/\/+$/, '');
  return URL_RE.test(raw) ? raw : '';
}

function configured() {
  return !!baseUrl();
}

function key() {
  const k = String(config.load().localKey || '');
  return KEY_RE.test(k) ? k : '';
}

function setEndpoint(url, rawKey, rawCtx) {
  const clean = String(url || '').trim().replace(/\/+$/, '');
  if (!URL_RE.test(clean)) throw new Error('that does not look like an endpoint URL (http://host:port/v1)');
  const k = String(rawKey || '').trim();
  if (k && !KEY_RE.test(k)) throw new Error('that key has characters the launch command cannot carry');
  const n = Math.round(Number(rawCtx));
  config.patch({
    localBaseUrl: clean,
    localKey: k,
    localCtx: Number.isFinite(n) && n > 0 ? n : 0,
  });
}

function clearEndpoint() {
  config.patch({ localBaseUrl: '', localKey: '', localCtx: 0 });
  config.saveLocalCatalog(null);
}

function catalog() {
  const cat = config.loadLocalCatalog();
  return cat ? cat.models : [];
}

/* Is this bare model id one of ours? hooks.js asks before pricing a
 * transcript: a local id has no '/' to mark it as non-Claude, so without this
 * 'qwen3-coder:30b' falls through to the $3/$15 fallback and invents spend.
 *
 * The id in a transcript is the one the *server* answered with, which is not
 * always the one the catalog holds: llama.cpp answers with the .gguf it
 * loaded, path and all, while the catalog carries what safeId() made of it.
 * So the file-name form is asked as well — without it a llama.cpp agent was
 * billed at the Claude fallback rate for a model that costs nothing. */
function isLocal(id) {
  const bare = safeId(String(id || ''));
  return catalog().some((m) => m.id === id || (bare && m.id === bare));
}

function status() {
  const cat = config.loadLocalCatalog();
  return {
    configured: configured(),
    baseUrl: baseUrl(), // shown in Options; the key never leaves main
    hasKey: !!key(),
    ctx: Number(config.load().localCtx) || 0,
    models: cat ? cat.models.length : 0,
    fetchedAt: cat ? cat.fetchedAt : null,
  };
}

/* GET <base>/models via Node fetch. macOS Sequoia+ often returns EHOSTUNREACH
 * here for LAN hosts (Local Network TCC) even when curl can reach them — the
 * caller falls back to curlGet(). */
async function fetchGet(url, k) {
  const res = await fetch(url, {
    headers: k ? { Authorization: 'Bearer ' + k } : {},
    signal: AbortSignal.timeout(20000),
  });
  const text = await res.text();
  return { status: res.status, text };
}

/* Same GET through system curl. URL and key already passed URL_RE / KEY_RE, so
 * argv is shell-safe. Used when Electron's stack cannot open a LAN socket. */
function curlGet(url, k) {
  const bin = IS_WIN ? 'curl.exe' : '/usr/bin/curl';
  const args = ['-sS', '-m', '20', '-w', '\n__SWARM_HTTP__%{http_code}'];
  if (k) args.push('-H', 'Authorization: Bearer ' + k);
  args.push(url);
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: 25000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
      const out = String(stdout || '');
      const m = out.match(/\n__SWARM_HTTP__(\d+)\s*$/);
      if (!m) {
        reject(err || new Error('curl produced no status'));
        return;
      }
      resolve({ status: Number(m[1]), text: out.slice(0, m.index) });
    });
  });
}

async function getModels(base, k) {
  const url = base + '/models';
  // macOS Sequoia+ blocks Electron's own sockets to LAN hosts
  // (EHOSTUNREACH) while system curl still works — try curl first there.
  const order = IS_WIN ? [fetchGet, curlGet] : [curlGet, fetchGet];
  let last = null;
  for (const fn of order) {
    try {
      return await fn(url, k);
    } catch (err) {
      last = err;
    }
  }
  const detail = last && last.message ? String(last.message).slice(0, 120) : '';
  throw new Error('could not reach ' + base + (detail ? ' (' + detail + ')' : ''));
}

/* GET <base>/models, in the same slimmed shape as the OpenRouter catalog so
 * the renderer's pickers and hooks.js read one kind of row. Prices are zero on
 * purpose. The context window: whatever the server reports, else the manual
 * override from Options, else 0 (the meter then shows tokens without a
 * denominator rather than a wrong one). */
async function fetchCatalog() {
  const base = baseUrl();
  if (!base) throw new Error('no endpoint saved');
  const k = key();
  const res = await getModels(base, k);
  if (!res.status) throw new Error('could not reach ' + base);
  if (res.status < 200 || res.status >= 300) throw new Error('the endpoint answered HTTP ' + res.status);
  let body;
  try { body = JSON.parse(res.text); } catch { throw new Error('that is not an OpenAI-compatible /models response'); }
  const data = body && body.data;
  if (!Array.isArray(data)) throw new Error('that is not an OpenAI-compatible /models response');
  const fallbackCtx = Number(config.load().localCtx) || 0;
  const seen = new Set();
  const models = data
    .filter((m) => m && typeof m.id === 'string')
    .map((m) => ({ row: m, id: safeId(m.id) }))
    // two files in one folder can share a name once the path is gone; the
    // first wins rather than the picker showing the id twice
    .filter(({ id }) => {
      if (!id || seen.has(id)) return false;
      seen.add(id);
      return true;
    })
    .map(({ row, id }) => ({
      id,
      label: id,
      // vLLM reports max_model_len, Ollama context_length; llama.cpp puts its
      // n_ctx under meta. None of the three is required
      ctx: Number(row.context_length) || Number(row.max_model_len) || Number(row.meta && row.meta.n_ctx) || fallbackCtx,
      in: 0, out: 0, cr: 0, cw: 0,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
  if (!models.length) throw new Error('the endpoint serves no models');
  config.saveLocalCatalog({ fetchedAt: Date.now(), models });
  return models.length;
}

/* The launch command for a local agent: providers.cleanCmd with the endpoint
 * added, since agent/clean.js is the same script either way. Null when no
 * endpoint is saved, node is missing, or any token would break the
 * single-quoted tmux command the whole string lands inside — the caller turns
 * that into a visible "cannot launch", never a guess.
 *
 * No key here: keyEnv() hands it to the session over the tmux socket, so it
 * stays out of a command line every process on the box can read. */
function cmd(slug, { system, yolo, skills } = {}) {
  const base = baseUrl();
  if (!base || !ID_RE.test(slug)) return null;
  if (providers.missingBin('clean')) return null;
  const script = toShellPath(path.join(__dirname, '..', 'agent', 'clean.js').replace('app.asar', 'app.asar.unpacked'));
  if (!script || !providers.SAFE_ARG_RE.test(script)) return null;
  if (system && !providers.SAFE_ARG_RE.test(system)) return null;
  let cmdline = `env ${providers.NODE_PATH} SWARMEYE_API_URL="${base}/chat/completions" node "${script}" --model ${slug}`;
  if (system) cmdline += ` --system "${system}"`;
  if (yolo) cmdline += ' --yolo';
  for (const dir of providers.safeSkillDirs(skills)) cmdline += ` --skill "${dir}"`;
  return cmdline;
}

/* What a foreign CLI has to be told to reach the endpoint: its URL, whether
 * a key will be in the environment, and the whole catalog — providers.js
 * writes all of it into that CLI's own config (writeOpencodeConfig,
 * writePiConfig). Null when no usable endpoint is saved. */
function endpoint() {
  const base = baseUrl();
  return base ? { baseUrl: base, hasKey: !!key(), models: catalog() } : null;
}

/* The launch command for a local agent in opencode / in pi. Same builders
 * providers.js uses for an OpenRouter model — only the endpoint is added, and
 * with it the provider the model is named under. Null (a visible "cannot
 * launch" at the caller) when no endpoint is saved, the CLI is missing, or a
 * token would break the single-quoted tmux command. */
function opencodeCmd(slug, opts = {}) {
  const ep = endpoint();
  return ep && ID_RE.test(slug) ? providers.opencodeCmd(slug, { ...opts, endpoint: ep }) : null;
}

function piCmd(slug, opts = {}) {
  const ep = endpoint();
  return ep && ID_RE.test(slug) ? providers.piCmd(slug, { ...opts, endpoint: ep }) : null;
}

/* The key as a variable handed to the session over the tmux socket, exactly as
 * providers.keyEnv does it and for the same reason. Null for any model value
 * that is not ours, and for an endpoint that needs no key — clean.js then
 * sends no Authorization header at all. */
function keyEnv(model) {
  if (!harnessOf(model)) return null;
  const k = key();
  return k ? { name: 'SWARMEYE_API_KEY', value: k } : null;
}

function warmLanProxy() {
  const b = baseUrl();
  if (b) require('./lanproxy').ensure(b);
}

module.exports = { slugOf, opencodeSlugOf, piSlugOf, harnessOf, foreignHarness, configured, baseUrl, setEndpoint, clearEndpoint, status, catalog, isLocal, fetchCatalog, cmd, opencodeCmd, piCmd, keyEnv, warmLanProxy };

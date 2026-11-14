/* The xAI Grok Build CLI as a harness: an agent billed to the user's
 * SuperGrok / X Premium+ subscription rather than to any API key. Model values
 * are 'grok:<slug>' ('grok:grok-4.6'), decoded by slugOf().
 *
 * This is the fifth upstream and the second of the subscription shape — read
 * main/codex.js first, because this module is its sibling: nothing is bought
 * here either. `grok login` has already put an x.ai session in
 * ~/.grok/auth.json, and every launch inherits it. So there is no key to
 * store, validate or hand over, and what there is instead is a login to
 * *check*.
 *
 * Checking it is where Grok differs from Codex. Codex answers `codex login
 * status` with an exit code; Grok has no status command at all. What it has is
 * `grok agent stdio`, its ACP mode — the JSON-RPC pipe an IDE integration
 * speaks — and three extension methods on it answer everything at once:
 * whether this login is authenticated and on which tier, the catalog *with*
 * each model's context window, and the account's current usage period. See
 * acpProbe() below. `grok models`, the printed list this module used to parse,
 * stays as the fallback for a CLI too old to answer them; it names no context
 * window, which is why it is no longer the first choice.
 *
 * Prices are zero on purpose, exactly as they are for a Codex or a local
 * model: a subscription agent has no per-token bill, and isGrok() is what
 * stops hooks.js pricing 'grok-4.6' at a Claude tier.
 *
 * Nothing is ever written into the user's ~/.grok: the model, the sandbox
 * profile and the role prompt ride ordinary flags that apply to that one
 * invocation — see agent/grok-agent.js, the wrapper that runs the CLI and
 * turns its session log into SwarmEye's artifacts. */
const path = require('path');
const config = require('./config');
const providers = require('./providers');
const { exec, spawnShell, toShellPath } = require('./platform');

const PREFIX = 'grok:';
// Grok model slugs: 'grok-4.6', 'grok-4.5', 'grok-code-fast-1'. Same shell-safe
// charset as everything else that lands in the single-quoted tmux command.
const ID_RE = /^[A-Za-z0-9._-]{1,128}$/;
// its session ids are UUIDv7 — the resume argument is checked against the
// shape rather than trusted from the file it was read out of
const RESUME_ID_RE = /^[A-Za-z0-9-]{1,64}$/;

/* Every grok invocation main makes goes through a *login* shell, for the
 * reason providers.TOOL_PROBE does: the CLI installs itself into ~/.grok/bin
 * and symlinks ~/.local/bin, both of which are on a login shell's PATH and
 * neither on the one exec() otherwise gets. */
const sh = (cmd) => '${SHELL:-/bin/bash} -lc ' + JSON.stringify(cmd);

/* The same SuperGrok / X Premium+ subscription run in one of the two foreign
 * CLIs instead of in Grok — main/codex.js's sibling here too. Neither reads
 * ~/.grok: opencode carries its own "SuperGrok Subscription" OAuth login
 * (`opencode auth login`) and pi its own `xai` one (`/login` inside pi), so
 * the spelling names the CLI as well as the upstream. Nothing here gates on
 * those logins — a CLI started without one shows its own sign-in screen. */
const OPENCODE_PREFIX = 'grok-opencode:';
const PI_PREFIX = 'grok-pi:';
// what each CLI calls this upstream: opencode names the model `xai/<slug>`,
// pi takes `--provider xai` beside it
const OPENCODE_PROVIDER = 'xai';
const PI_PROVIDER = 'xai';

/* 'grok:grok-4.6' -> 'grok-4.6'; null for anything that is not one of ours. */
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

/* Which CLI an X-subscription value names ('grok' | 'opencode' | 'pi'), or
 * null for a value that is not ours — the question every gate that asked
 * `grok.slugOf(model)` was really asking. */
function harnessOf(value) {
  if (slugOf(value)) return 'grok';
  return foreignHarness(value);
}

/* This subscription in somebody else's CLI: its own login, its own
 * conversation store, its own resume id. */
function foreignHarness(value) {
  return opencodeSlugOf(value) ? 'opencode' : piSlugOf(value) ? 'pi' : null;
}

function installed() {
  return !providers.missingBin('grok');
}

/* `grok models` — the one call that answers both questions. Signed out it
 * still exits 0 and still prints a list (the models a signed-out CLI would
 * offer), with "You are not authenticated." above it; that sentence is the
 * only signal there is, so it is the one this reads.
 *
 * Cached for a minute: the Options row and every launch gate ask, and it is a
 * process spawn — on Windows a wsl.exe one. */
let probeCache = { at: 0, out: null };
async function probe() {
  if (Date.now() - probeCache.at < 60000) return probeCache.out;
  const out = installed() ? await exec(sh('grok models'), 30000) : null;
  probeCache = { at: Date.now(), out };
  return out;
}

const AUTHED_RE = /you are not authenticated/i;

/* ---------------------------------------------------------- the ACP probe
 * `grok agent --no-leader stdio` is the CLI's own integration surface: JSON-RPC
 * on a pipe. After the ACP `initialize` handshake it answers three x.ai
 * extension methods, and those three are everything SwarmEye needs to know
 * about a login:
 *
 *   _x.ai/models/list             the catalog this account may run, each model
 *                                 carrying `_meta.totalContextTokens` — the
 *                                 window the pane's context meter scales against
 *   _x.ai/auth/check_subscription `authenticated` plus the tier name
 *   _x.ai/billing                 the current usage period (weekly on a
 *                                 subscription) with its start and end, the
 *                                 on-demand cap and the prepaid balance
 *
 * `--no-leader` keeps it a private process: the shared leader the TUI talks to
 * is never started, joined or disturbed by a status check. Nothing here creates
 * a session or sends a prompt, so no turn is billed.
 *
 * Resolves null when the CLI is missing, when the handshake fails, or when the
 * whole exchange outruns its timeout — every caller treats that as "could not
 * tell" and falls back to the printed list. A method that answers with a
 * JSON-RPC error resolves as null *for that method alone*: an older CLI can
 * know models and not billing. */
const ACP_METHODS = {
  models: '_x.ai/models/list',
  auth: '_x.ai/auth/check_subscription',
  billing: '_x.ai/billing',
};
// the models list is ~10KB and the rest are small; anything past this is not a
// reply this understands, and buffering it would be the only way to be hurt
const ACP_MAX_BYTES = 4 * 1024 * 1024;

function acpProbe(timeout = 20000) {
  return new Promise((resolve) => {
    let child;
    try { child = spawnShell('grok agent --no-leader stdio'); } catch { resolve(null); return; }

    const ids = Object.keys(ACP_METHODS); // request id = index + 2; 1 is initialize
    const got = {};
    let buf = '';
    let settled = false;
    const done = (val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { child.kill(); } catch { /* already gone */ }
      resolve(val);
    };
    const timer = setTimeout(() => done(Object.keys(got).length ? got : null), timeout);
    const write = (msg) => {
      try { child.stdin.write(JSON.stringify(msg) + '\n'); } catch { done(null); }
    };

    child.on('error', () => done(null));
    // the CLI exiting on its own (not installed, refused to start) is an answer
    child.on('exit', () => done(Object.keys(got).length ? got : null));
    child.stdout.on('data', (chunk) => {
      buf += chunk;
      if (buf.length > ACP_MAX_BYTES) { done(null); return; }
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        let msg;
        // the stream also carries notifications (announcements, MCP state) and
        // whatever the shell's own rc files printed — neither parses as ours
        try { msg = JSON.parse(line); } catch { continue; }
        if (!msg || typeof msg !== 'object') continue;
        if (msg.id === 1) {
          if (msg.error) { done(null); return; }
          ids.forEach((name, i) => write({ jsonrpc: '2.0', id: i + 2, method: ACP_METHODS[name], params: {} }));
          continue;
        }
        const name = ids[msg.id - 2];
        if (!name || name in got) continue;
        got[name] = msg.result || null;
        if (Object.keys(got).length === ids.length) done(got);
      }
    });
    // stderr is the CLI's own logging; reading and dropping it keeps the pipe
    // from filling and stalling the child
    child.stderr.on('data', () => {});

    write({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: 1,
        clientCapabilities: {},
        clientInfo: { name: 'swarmeye', version: '1' },
      },
    });
  });
}

/* Cached for a minute, like probe(): the Options row, every launch gate and
 * the rail's usage section all ask, and each miss is a process spawn. */
let acpCache = { at: 0, out: null };
async function acp() {
  if (Date.now() - acpCache.at < 60000) return acpCache.out;
  const out = installed() ? await acpProbe() : null;
  acpCache = { at: Date.now(), out };
  return out;
}

async function loggedIn() {
  const rpc = await acp();
  if (rpc && rpc.auth) return rpc.auth.authenticated === true;
  const out = await probe();
  return typeof out === 'string' && !AUTHED_RE.test(out);
}

/* The catalog as ACP hands it over. `_meta.totalContextTokens` is the whole
 * point of asking this way — 500k on grok-4.6, where the printed list gives
 * nothing and the meter has to guess. Labels are the CLI's display names
 * ('Grok 4.6'), narrowed to the charset the rest of the app already draws;
 * only the id ever reaches a shell command, and ID_RE guards that. */
function parseAcpModels(state) {
  const models = [];
  // _x.ai/models/list wraps its payload in one more `result` than the two
  // other methods do; initialize hands the same object over bare
  const list = (state && state.result) || state;
  for (const m of (list && list.availableModels) || []) {
    const id = m && m.modelId;
    if (typeof id !== 'string' || !ID_RE.test(id)) continue;
    if (models.some((x) => x.id === id)) continue;
    const meta = (m && m._meta) || {};
    const ctx = Number(meta.totalContextTokens);
    const name = typeof m.name === 'string' ? m.name.replace(/[^\x20-\x7e]/g, '').trim() : '';
    models.push({ id, label: name || id, ctx: ctx > 0 ? Math.round(ctx) : 0, in: 0, out: 0, cr: 0, cw: 0 });
  }
  return models;
}

/* The list `grok models` prints, one model per line:
 *
 *   Available models:
 *     * grok-4.6 (default)
 *     - grok-4.5
 *
 * The star marks the default and carries no other meaning. Nothing in that
 * output names a context window, so ctx stays 0 and the pane's context meter
 * has nothing to scale against — the honest reading rather than an invented
 * ceiling, and the reason acpProbe() is asked first. */
function parseModels(out) {
  const models = [];
  for (const raw of String(out || '').split('\n')) {
    const m = /^\s*[*-]\s+([A-Za-z0-9._-]+)(\s+\(default\))?\s*$/.exec(raw);
    if (!m || !ID_RE.test(m[1])) continue;
    if (models.some((x) => x.id === m[1])) continue;
    models.push({ id: m[1], label: m[1], ctx: 0, in: 0, out: 0, cr: 0, cw: 0 });
  }
  return models;
}

function catalog() {
  const cat = config.loadGrokCatalog();
  return cat ? cat.models : [];
}

/* Is this bare model id one of ours? hooks.js asks before pricing a
 * transcript. Grok ids have no '/' either, so without this 'grok-4.6' lands in
 * the Claude-tier fallback and a subscription agent is billed $3/$15 per
 * million tokens for turns that cost nothing extra. */
function isGrok(id) {
  return catalog().some((m) => m.id === id);
}

async function status() {
  const cat = config.loadGrokCatalog();
  return {
    installed: installed(),
    loggedIn: await loggedIn(),
    models: cat ? cat.models.length : 0,
    fetchedAt: cat ? cat.fetchedAt : null,
  };
}

/* Ask the CLI what this login may run. Refuses to save the signed-out list:
 * those two public defaults are not the account's catalog, and storing them
 * would make the Options row read "2 models" for someone who is not signed in
 * at all. */
async function fetchCatalog() {
  if (!installed()) throw new Error('the grok CLI is not on PATH in the agent shell');
  acpCache = { at: 0, out: null }; // Connect always asks afresh
  probeCache = { at: 0, out: null };
  const rpc = await acp();
  if (rpc && rpc.auth && rpc.auth.authenticated === false) {
    throw new Error('not signed in — run `grok login` in a terminal, then Connect');
  }
  let models = rpc ? parseAcpModels(rpc.models) : [];
  if (!models.length) {
    // ACP mode did not start, or this CLI does not know the extension method:
    // the printed list still names the models, only without their windows
    const out = await probe();
    if (out === null) throw new Error('grok models failed — is the grok CLI installed?');
    if (AUTHED_RE.test(out)) throw new Error('not signed in — run `grok login` in a terminal, then Connect');
    models = parseModels(out);
  }
  if (!models.length) throw new Error('grok printed a model list this version cannot read');
  models.sort((a, b) => a.id.localeCompare(b.id));
  config.saveGrokCatalog({ fetchedAt: Date.now(), models });
  return models.length;
}

function clearCatalog() {
  config.saveGrokCatalog(null);
  acpCache = { at: 0, out: null };
  probeCache = { at: 0, out: null };
  usageCache = { at: 0, out: null };
}

/* ------------------------------------------------------- the usage section
 * What the rail draws under "Grok". Two halves, and they come from opposite
 * places for a reason:
 *
 * - the *period* is the account's, and only x.ai knows it: `_x.ai/billing`
 *   gives the window (weekly on a SuperGrok subscription) with its start and
 *   end, the on-demand cap and the prepaid balance.
 * - the *spend* is not on that response. x.ai reports no allowance figure for
 *   a consumer subscription — no percentage used, no included limit, which is
 *   why this section carries no bar the way the Anthropic one does. What can
 *   be counted honestly is what the CLI itself wrote down: every session keeps
 *   a usage.json, every turn in it carries costUsdTicks, and those are Grok's
 *   own numbers, not an estimate of ours.
 *
 * So the figure is what this machine's grok sessions spent inside the current
 * period — SwarmEye's agents and any bare `grok` run alike, but nothing from
 * another device. renderGrokUsage's tooltip says exactly that. */
const TICKS_PER_USD = 1e10; // documented: `grok usage` prints ticks, 10^10 per USD

/* Every usage.json touched since the window opened, in one shell round trip.
 * Windows reaches ~/.grok through WSL, so this cannot be an fs walk; and every
 * exec there is a wsl.exe spawn, so it is one find and one `sh -c` for the
 * whole set rather than a spawn per file. Each file is prefixed with a record
 * separator, which is the one byte JSON can never contain. */
async function readTurns(sinceMs) {
  const days = Math.max(1, Math.ceil((Date.now() - sinceMs) / 86400000) + 1);
  const cmd = 'find "$HOME/.grok/sessions" -name usage.json -mtime -' + days
    + ' -exec sh -c \'for f; do printf "\\036"; cat "$f"; done\' sh {} + 2>/dev/null';
  const out = await exec(cmd, 30000, { maxBuffer: 32 * 1024 * 1024 });
  if (out === null) return [];
  const turns = [];
  for (const blob of out.split('\x1e')) {
    if (!blob.trim()) continue;
    let doc;
    try { doc = JSON.parse(blob); } catch { continue; } // a file mid-write
    for (const t of (doc && doc.turns) || []) {
      const at = Date.parse((t && t.endedAt) || '');
      const ticks = Number(t && t.costUsdTicks);
      if (!at || !(ticks > 0)) continue;
      turns.push({ at, usd: ticks / TICKS_PER_USD });
    }
  }
  return turns;
}

let usageCache = { at: 0, out: null };

async function usage() {
  if (Date.now() - usageCache.at < 60000) return usageCache.out;
  const cat = config.loadGrokCatalog();
  if (!cat) { usageCache = { at: Date.now(), out: null }; return null; }

  const rpc = await acp();
  const bill = (rpc && rpc.billing) || null;
  const cfg = (bill && bill.config) || {};
  const period = cfg.currentPeriod || {};
  // 'USAGE_PERIOD_TYPE_WEEKLY' -> 'Week': the row's label is the period x.ai
  // says this account is on, not a guess about which one that is
  const type = /MONTHLY/.test(String(period.type || '')) ? 'Month'
    : (/WEEKLY/.test(String(period.type || '')) ? 'Week' : '');
  const start = Date.parse(period.start || cfg.billingPeriodStart || '') || 0;
  const end = Date.parse(period.end || cfg.billingPeriodEnd || '') || 0;
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  const since = Math.min(start || midnight.getTime(), midnight.getTime());
  const turns = await readTurns(since);
  const sum = (from) => turns.reduce((n, t) => (t.at >= from ? n + t.usd : n), 0);
  // an amount x.ai reports as { val }; 0 is a real figure there, so the bar is
  // drawn only when there is a cap to draw it against
  const amount = (v) => (v && typeof v.val === 'number' ? v.val : null);

  const out = {
    tier: (bill && typeof bill.subscription_tier === 'string' ? bill.subscription_tier : '')
      || ((rpc && rpc.auth && rpc.auth.meta && rpc.auth.meta.subscription_tier) || ''),
    periodLabel: type,
    periodStart: start || null,
    resetsAt: end || null,
    periodSpend: start ? sum(start) : null,
    todaySpend: sum(midnight.getTime()),
    onDemandUsed: amount(cfg.onDemandUsed),
    onDemandCap: amount(cfg.onDemandCap),
    prepaid: amount(cfg.prepaidBalance),
  };
  usageCache = { at: Date.now(), out };
  return out;
}

/* The launch command: `node agent/grok-agent.js`, which runs the CLI as its
 * own child and tails the session log beside it. Null when grok is missing, or
 * when any token would break the single-quoted tmux command the whole string
 * lands inside — the caller turns that into a visible "cannot launch".
 *
 * No key env of any kind: the CLI reads the x.ai session `grok login` saved,
 * which is the entire point of this harness. */
function cmd(slug, { system, yolo, resumeId } = {}) {
  if (!ID_RE.test(slug || '')) return null;
  if (providers.missingBin('grok')) return null;
  const script = toShellPath(path.join(__dirname, '..', 'agent', 'grok-agent.js').replace('app.asar', 'app.asar.unpacked'));
  if (!script || !providers.SAFE_ARG_RE.test(script)) return null;
  if (system && !providers.SAFE_ARG_RE.test(system)) return null;
  let cmdline = `env ${providers.NODE_PATH} node "${script}" --model ${slug}`;
  if (RESUME_ID_RE.test(resumeId || '')) cmdline += ` --resume ${resumeId}`;
  if (system) cmdline += ` --system "${system}"`;
  if (yolo) cmdline += ' --yolo';
  return cmdline;
}

/* The same model in opencode or pi — providers.js builds both commands, this
 * module only names the upstream they are pointed at. No OpenRouter key is
 * needed and none is handed over: the CLI's own x.ai login is the credential. */
function opencodeCmd(slug, opts = {}) {
  return ID_RE.test(slug || '') ? providers.opencodeCmd(slug, { ...opts, sub: OPENCODE_PROVIDER }) : null;
}

function piCmd(slug, opts = {}) {
  return ID_RE.test(slug || '') ? providers.piCmd(slug, { ...opts, sub: PI_PROVIDER }) : null;
}

module.exports = { slugOf, opencodeSlugOf, piSlugOf, harnessOf, foreignHarness, installed, loggedIn, status, catalog, isGrok, fetchCatalog, clearCatalog, usage, cmd, opencodeCmd, piCmd, parseModels, parseAcpModels };

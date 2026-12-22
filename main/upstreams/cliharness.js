/* A CLI that owns its own login, as a harness: an agent billed to the user's
 * subscription or plan rather than to any key of ours. Codex, Grok, Kiro and
 * Cursor all have this shape — `<cli> login` has already put a session on
 * disk and every launch inherits it — so there is nothing here to store,
 * validate or hand over. What there is instead:
 *
 *   - a login to *check* (cached for a minute: the Options row and every
 *     launch gate ask, and it is a process spawn — on Windows a wsl.exe one);
 *   - a catalog the CLI itself resolves for that login, saved in its own file;
 *   - the launch: `node agent/<id>-agent.js`, the wrapper that runs the CLI as
 *     its child and turns its session file into SwarmEye's two artifacts.
 *
 * cliHarness(spec) builds that once. Kiro and Cursor are nothing but a spec
 * and live at the bottom of this file; codex.js and grok.js build on it and
 * add what only they have (the opencode/pi spellings, Grok's ACP probe and
 * usage section).
 *
 * Prices stay zero: a subscription agent has no per-token bill, and isOurs()
 * is what stops hooks/ pricing a bare id like 'gpt-5.5' at a Claude tier.
 * Nothing is ever written into the CLI's own config folder — the model, the
 * sandbox mode and the role prompt ride flags that apply to that one
 * invocation (see the wrappers in agent/). */
const path = require('path');
const config = require('../config');
const launchkit = require('./launchkit');
const foreign = require('./foreign');
const { exec, toShellPath } = require('../platform');

// slugs land in the single-quoted tmux command: same shell-safe charset as everything else
const ID_RE = /^[A-Za-z0-9._-]{1,128}$/;

/* Every invocation goes through a *login* shell, for the reason
 * launchkit.TOOL_PROBE does: these CLIs install into ~/.local/bin (or their
 * own folder symlinked there), which is on a login shell's PATH and not on
 * the one exec() otherwise gets. Probing the wrong shell reported a working
 * install as missing. */
const sh = (cmd) => '${SHELL:-/bin/bash} -lc ' + JSON.stringify(cmd);

/* spec:
 *   id            'kiro' — the model prefix ('kiro:'), the launchkit.missingBin
 *                 key, the agent/<id>-agent.js wrapper and the catalog name
 *   store         [load, save] for the saved catalog (config.js)
 *   loginCmd      exits 0 when signed in; loginOk(out) reads the text when the
 *                 exit code says nothing
 *   fetchModels   async () => models[] — the CLI asked, its answer parsed;
 *                 throws the message the Options row shows
 *   system        the CLI takes a role prompt (`--system`)
 *   resumeRe      the shape of the CLI's own conversation id
 *   sub           { opencode, pi }: what each foreign CLI calls this upstream,
 *                 for the '<id>-opencode:' / '<id>-pi:' spellings */
function cliHarness(spec) {
  const PREFIX = spec.id + ':';
  const [loadCatalog, saveCatalog] = spec.store;

  const decode = (prefix) => launchkit.decoder(prefix, ID_RE);
  const slugOf = decode(PREFIX);

  const installed = () => !launchkit.missingBin(spec.id);

  let loginCache = { at: 0, ok: false };
  async function loggedIn() {
    if (!installed()) return false;
    if (Date.now() - loginCache.at < 60000) return loginCache.ok;
    const out = await exec(sh(spec.loginCmd), 15000);
    loginCache = { at: Date.now(), ok: out !== null && (!spec.loginOk || spec.loginOk(out)) };
    return loginCache.ok;
  }

  function catalog() {
    const cat = loadCatalog();
    return cat ? cat.models : [];
  }

  async function fetchCatalog() {
    const models = await spec.fetchModels();
    saveCatalog({ fetchedAt: Date.now(), models });
    return models.length;
  }

  function clearCatalog() {
    saveCatalog(null);
    loginCache = { at: 0, ok: false };
  }

  const h = {
    id: spec.id,
    slugOf,
    installed,
    loggedIn,
    catalog,
    // is this bare model id one of ours? hooks/ asks before pricing a transcript
    isOurs: (id) => catalog().some((m) => m.id === id),
    async status() {
      const cat = loadCatalog();
      return {
        installed: installed(),
        loggedIn: await h.loggedIn(),
        models: cat ? cat.models.length : 0,
        fetchedAt: cat ? cat.fetchedAt : null,
      };
    },
    fetchCatalog,
    clearCatalog,
    /* Null when the CLI is missing, or when any token would break the
     * single-quoted tmux command the whole string lands inside — the caller
     * turns that into a visible "cannot launch". No key env of any kind. */
    cmd(slug, { system, yolo, resumeId } = {}) {
      if (!ID_RE.test(slug || '')) return null;
      if (launchkit.missingBin(spec.id)) return null;
      const script = toShellPath(path.join(__dirname, '..', '..', 'agent', spec.id + '-agent.js').replace('app.asar', 'app.asar.unpacked'));
      if (!script || !launchkit.SAFE_ARG_RE.test(script)) return null;
      if (spec.system && system && !launchkit.SAFE_ARG_RE.test(system)) return null;
      let cmdline = `env ${launchkit.NODE_PATH} node "${script}" --model ${slug}`;
      if (spec.resumeRe.test(resumeId || '')) cmdline += ` --resume ${resumeId}`;
      if (spec.system && system) cmdline += ` --system "${system}"`;
      if (yolo) cmdline += ' --yolo';
      return cmdline;
    },
  };

  /* The same subscription in opencode or pi. foreign.js builds both
   * commands; this only names the upstream they are pointed at. Neither CLI
   * reads this one's login — each carries its own (`opencode auth login`,
   * /login inside pi), which SwarmEye cannot see, so nothing gates on it: a
   * CLI started without one shows its own sign-in screen in the pane. */
  if (spec.sub) {
    h.opencodeSlugOf = decode(spec.id + '-opencode:');
    h.piSlugOf = decode(spec.id + '-pi:');
    h.opencodeCmd = (slug, opts = {}) => (ID_RE.test(slug || '') ? foreign.opencodeCmd(slug, { ...opts, sub: spec.sub.opencode }) : null);
    h.piCmd = (slug, opts = {}) => (ID_RE.test(slug || '') ? foreign.piCmd(slug, { ...opts, sub: spec.sub.pi }) : null);
  }
  return h;
}

/* AWS's Kiro CLI, billed to the user's Kiro plan in credits. Kiro's session
 * files carry no token counts at all, so the pane shows context and nothing
 * that would be fiction. No role prompt: Kiro has no flag for one. */
const kiro = cliHarness({
  id: 'kiro',
  store: [config.loadKiroCatalog, config.saveKiroCatalog],
  loginCmd: 'kiro-cli whoami',
  resumeRe: /^[A-Za-z0-9-]{1,64}$/,
  /* `kiro-cli chat --list-models -f json` → { models: [{ model_id,
   * description, context_window_tokens, rate_multiplier }] }. The credit
   * multiplier goes into the label, since it is the only price there is. */
  async fetchModels() {
    if (launchkit.missingBin('kiro')) throw new Error('kiro-cli is not on PATH in the agent shell');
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
    return models;
  },
});

/* The Cursor CLI (`cursor-agent`), billed to the user's Cursor plan. No
 * context window either: Cursor writes no token counts anywhere it can be
 * read (its store.db is encrypted). No role prompt: it has no flag for one. */
const cursor = cliHarness({
  id: 'cursor',
  store: [config.loadCursorCatalog, config.saveCursorCatalog],
  // exits 0 either way, so the answer is read from its text
  // ("✓ Logged in as …" vs "Not logged in")
  loginCmd: 'cursor-agent status </dev/null',
  loginOk: (out) => /Logged in as/.test(out),
  resumeRe: /^[A-Za-z0-9-]{1,64}$/,
  /* `cursor-agent models` prints one `<id> - <name>` line per model between a
   * heading and a tip. Every model is kept, the -fast and effort variants too.
   * Names can carry zero-width characters; those go. */
  async fetchModels() {
    if (launchkit.missingBin('cursor')) throw new Error('cursor-agent is not on PATH in the agent shell');
    const raw = await exec(sh('cursor-agent models </dev/null'), 60000);
    if (raw === null) throw new Error('cursor-agent models failed — is `cursor-agent login` done?');
    const models = [];
    for (const line of raw.replace(/\x1b\[[0-9;]*m/g, '').split('\n')) {
      const m = /^([A-Za-z0-9._-]+) - (.+)$/.exec(line.trim());
      if (!m || !ID_RE.test(m[1])) continue;
      const label = m[2].replace(/[​-‍﻿]/g, '').replace(/\s+/g, ' ').trim();
      models.push({ id: m[1], label, ctx: 0, in: 0, out: 0, cr: 0, cw: 0 });
    }
    if (!models.length) throw new Error('cursor-agent offered no models — is `cursor-agent login` done?');
    return models;
  },
});

module.exports = { cliHarness, sh, ID_RE, kiro, cursor };

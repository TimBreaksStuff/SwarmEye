/* The OpenAI Codex CLI as a harness: an agent billed to the user's ChatGPT
 * subscription rather than to any API key. Model values are 'codex:<slug>'
 * ('codex:gpt-5.5'), and 'codex-opencode:' / 'codex-pi:' for the same
 * subscription in those CLIs. The login-owned shape is main/upstreams/cliharness.js's:
 * `codex login` has put a ChatGPT session in ~/.codex/auth.json and every
 * launch inherits it.
 *
 * The catalog is `codex debug models`: what Codex itself resolved for that
 * login, the only authority on what the account may run. Nothing is written
 * into ~/.codex: the launch carries model, sandbox mode and role prompt as
 * `-c` session overrides (agent/codex-agent.js). */
const config = require('../config');
const launchkit = require('./launchkit');
const { exec } = require('../platform');
const { cliHarness, sh, ID_RE } = require('./cliharness');

module.exports = cliHarness({
  id: 'codex',
  store: [config.loadCodexCatalog, config.saveCodexCatalog],
  // exits 0 signed in and 1 signed out — exactly exec()'s null-on-failure
  loginCmd: 'codex login status',
  system: true,
  resumeRe: /^[A-Za-z0-9_-]{1,64}$/,
  // opencode names the model `openai/<slug>`, pi takes `--provider openai-codex`
  sub: { opencode: 'openai', pi: 'openai-codex' },
  /* Half a megabyte of JSON (every row carries its own base instructions),
   * hence the raised buffer; what is kept is the four fields a picker and a
   * context meter need. */
  async fetchModels() {
    if (launchkit.missingBin('codex')) throw new Error('the codex CLI is not on PATH in the agent shell');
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
    return models;
  },
});

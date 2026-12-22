/* Somebody else's coding CLI in place of claude: opencode and pi, each
 * carrying a SwarmEye adapter (agent/opencode-plugin.js,
 * agent/pi-extension.ts) that emits the same hook-state files and
 * Claude-format transcript the pipeline already reads — so status, cost and
 * summaries work without touching hooks/. See agent/README.md.
 *
 * One builder per CLI, whoever serves the model: OpenRouter (the default),
 * the user's own endpoint (`endpoint`, from main/upstreams/local.js) or a subscription
 * (`sub`, the provider name main/upstreams/codex.js or main/upstreams/grok.js gives). Same shell-
 * safety rules as everything else: a token that fails a regex means "cannot
 * launch" and the caller shows that, never a guess. */
const { app } = require('electron');
const fs = require('fs');
const path = require('path');
const { toShellPath } = require('../platform');
const lanproxy = require('./lanproxy');
const openrouter = require('./openrouter');
const { SAFE_ARG_RE, RESUME_ID_RE, missingBin, hasOpencodeMini, safeSkillDirs, adapterPath } = require('./launchkit');

/* Neither foreign CLI knows about the user's own endpoint, so a local launch
 * declares one provider under this id in the config each of them reads —
 * opencode's `provider` map, pi's models.json — and names its model
 * `<this>/<id>`. main/upstreams/local.js owns the endpoint; this is only what the two
 * config writers below call it. */
const LOCAL_PROVIDER = 'swarmeye-local';
/* A subscription upstream, as the CLI being launched names it: 'openai' /
 * 'xai' for opencode's `--model <provider>/<slug>`, 'openai-codex' / 'xai'
 * for pi's `--provider`. main/upstreams/codex.js and main/upstreams/grok.js own that mapping;
 * this is only the charset check, since the name lands in the single-quoted
 * tmux command like everything else here. */
const SUB_PROVIDER_RE = /^[a-z][a-z0-9-]{0,40}$/;

/* opencode reads its plugin list and permission defaults from a config file,
 * which is how the adapter is loaded without touching the config the user
 * runs opencode with themselves: OPENCODE_CONFIG names this one, and it sits
 * above their project config in opencode's precedence while still merging
 * with it. Rewritten at every launch, so the Options toggle takes effect on
 * the next agent rather than at whatever it was when the app booted.
 *
 * `yolo` (SwarmEye's skipPermissions) becomes --auto on the command line
 * instead of a config key, because --auto also overrides whatever the user's
 * own config says. Without it we have to ask explicitly: opencode's built-in
 * default for edit and bash is "allow".
 *
 * Two different skill contracts, and they are not interchangeable. `skills`
 * (a list of folders) is discovery: opencode advertises each skill's name and
 * description and loads the body only when the task matches — the same thing
 * an enabled skill in ~/.claude/skills already is, which is why the folders
 * handed in here are those symlinks when they exist (skills.js
 * harnessSkillDirs). `instructions` is the full text on every turn, which is
 * what the "In OpenRouter agents" toggle promises and nothing else. */
function writeOpencodeConfig(pluginPath, yolo, skills, endpoint, skillDirs) {
  const file = path.join(app.getPath('userData'),
    endpoint ? 'opencode-local-config.json' : 'opencode-config.json');
  const body = { plugin: ['file://' + pluginPath] };
  // the user's own OpenAI-compatible server, declared as a provider of its
  // own so `--model swarmeye-local/<id>` reaches it (main/upstreams/local.js hands the
  // endpoint down). The *whole* local catalog goes in the map rather than the
  // model being launched: this file is rewritten per launch, and two local
  // panes started back to back would otherwise race, the second one's map
  // hiding the model the first is still starting on. The key is read from the
  // environment the session gets over the tmux socket (keyEnv) — never
  // written into this file; a keyless server still needs a placeholder.
  if (endpoint) {
    body.provider = {
      [LOCAL_PROVIDER]: {
        npm: '@ai-sdk/openai-compatible',
        name: 'Local endpoint',
        options: {
          baseURL: lanproxy.ensure(endpoint.baseUrl),
          apiKey: endpoint.hasKey ? '{env:SWARMEYE_API_KEY}' : 'local',
        },
        // `limit` is all-or-nothing in opencode's schema — a `context`
        // without an `output` is rejected outright — so a model whose context
        // the endpoint never reported (and Options never overrode) is left
        // for opencode to size itself rather than given a made-up pair.
        // `attachment` / `modalities` are how opencode decides a paste of an
        // image is allowed: a local catalog has no modality field, and without
        // these it refuses even when the HTTP endpoint accepts images.
        models: Object.fromEntries(endpoint.models.map((m) => {
          const entry = {
            name: m.id,
            attachment: true,
            modalities: { input: ['text', 'image'], output: ['text'] },
          };
          if (m.ctx) {
            const output = Math.min(8192, m.ctx);
            entry.limit = { context: m.ctx, output };
            // `input` is the prompt budget opencode compacts against, the
            // field Strata's own opencode setup asks for. opencode 2.4.3 also
            // compacts without it (verified), from context - output instead
            if (m.ctx > output) entry.limit.input = m.ctx - output;
          }
          return [m.id, entry];
        })),
      },
    };
  }
  const discovered = safeSkillDirs(skillDirs);
  if (discovered.length) body.skills = discovered;
  const instructions = safeSkillDirs(skills).map((d) => d + '/SKILL.md');
  if (instructions.length) body.instructions = instructions;
  if (!yolo) body.permission = { edit: 'ask', bash: 'ask' };
  // a pane must not upgrade the CLI under itself — v2 already broke the TUI
  // entrypoint this launch string is built against
  body.autoupdate = false;
  try {
    fs.writeFileSync(file + '.tmp', JSON.stringify(body, null, 2));
    fs.renameSync(file + '.tmp', file);
  } catch { return null; }
  const shell = toShellPath(file);
  return shell && SAFE_ARG_RE.test(shell) ? shell : null;
}

/* The launch command for an opencode agent. Null when the key is missing or
 * any token would break the single-quoted tmux command — "cannot launch". */
/* A restart resumes two different things at once, and they are not the same
 * id. `continueFrom` is the *pane's* previous session id: it tells the adapter
 * to keep writing the old conversation's transcript, so the cost tally carries
 * on rather than starting from zero. `resumeId` is the *harness's* own id,
 * which its adapter recorded and only it can reopen. Both are re-validated
 * here because both land on a shell command line. */
function continueEnv(continueFrom) {
  return RESUME_ID_RE.test(continueFrom || '') ? `SWARMEYE_CONTINUE_FROM=${continueFrom} ` : '';
}

function opencodeCmd(slug, { yolo, continueFrom, resumeId, skills, skillDirs, endpoint, sub } = {}) {
  // a local endpoint is nobody's customer: it needs no OpenRouter key, and
  // its models sit under a provider of our own rather than openrouter/
  // a subscription upstream is nobody's customer either — opencode reaches it
  // on the OAuth login `opencode auth login` saved, so no key is required
  // here and none is handed over (keyEnv answers null for those spellings)
  if (!openrouter.SLUG_RE.test(slug)) return null;
  if (sub && !SUB_PROVIDER_RE.test(sub)) return null;
  if (!endpoint && !sub && !openrouter.hasKey()) return null;
  if (missingBin('opencode')) return null;
  const plugin = adapterPath('opencode-plugin.js');
  if (!plugin) return null;
  const cfg = writeOpencodeConfig(plugin, yolo, skills, endpoint, skillDirs);
  if (!cfg) return null;
  // skills go in through that config's `instructions`; there is still no
  // system-prompt *flag* here, so role prompts do not reach an opencode agent
  // OPENROUTER_API_KEY comes in over the tmux socket instead (keyEnv)
  //
  // v2 (`opencode mini`): the TUI is a subcommand, `--auto` is gone (yolo is
  // the config's permission omit), and `--standalone` is what makes
  // OPENCODE_CONFIG reach this pane rather than a background service that
  // never saw it.
  const model = `${endpoint ? LOCAL_PROVIDER : (sub || 'openrouter')}/${slug}`;
  const bin = hasOpencodeMini()
    ? `opencode mini --standalone --model ${model}`
    : `opencode --model ${model}${yolo ? ' --auto' : ''}`;
  return `env OPENCODE_CONFIG="${cfg}" ${continueEnv(continueFrom)}`
    + bin
    + (RESUME_ID_RE.test(resumeId || '') ? ` --session ${resumeId}` : '');
}

/* pi reads custom providers from models.json in its config directory, which
 * PI_CODING_AGENT_DIR moves — so a local launch gets a directory of ours and
 * the user's own ~/.pi/agent is left alone (the price is that such a pane
 * does not see their pi settings, extensions or logins either; the adapter
 * and the skills ride explicit flags, so it needs none of them). The whole
 * local catalog goes in for the same reason opencode's map takes it: this
 * file is rewritten per launch and two local panes must not race.
 *
 * `apiKey` is pi's `$VAR` interpolation, resolved against the environment the
 * session gets over the tmux socket (keyEnv) — the key is never written here.
 * A keyless server still needs a placeholder: pi hides models it considers
 * unauthenticated. `compat` turns off the two things an OpenAI-compatible
 * server usually does not implement (the `developer` role and
 * `reasoning_effort`), which is what pi's own docs prescribe for
 * Ollama/vLLM/SGLang.
 *
 * Returns the directory as the agent's shell sees it, or null when it cannot
 * be written or would not survive the single-quoted tmux command. */
function writePiConfig(endpoint) {
  const dir = path.join(app.getPath('userData'), 'pi-local');
  const body = {
    providers: {
      [LOCAL_PROVIDER]: {
        name: 'Local endpoint',
        baseUrl: endpoint.baseUrl,
        api: 'openai-completions',
        apiKey: endpoint.hasKey ? '$SWARMEYE_API_KEY' : 'local',
        compat: { supportsDeveloperRole: false, supportsReasoningEffort: false },
        models: endpoint.models.map((m) => (m.ctx ? { id: m.id, contextWindow: m.ctx } : { id: m.id })),
      },
    },
  };
  const file = path.join(dir, 'models.json');
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file + '.tmp', JSON.stringify(body, null, 2));
    fs.renameSync(file + '.tmp', file);
  } catch { return null; }
  const shell = toShellPath(dir);
  return shell && SAFE_ARG_RE.test(shell) ? shell : null;
}

/* The launch command for a pi agent. pi gates nothing behind a confirmation
 * by design — there is no flag that adds one — so a pi pane is always in auto
 * mode whatever skipPermissions says, and the UI labels it. Unlike opencode
 * it does take a system prompt, so the role preset rides along (same
 * quote-free charset the clean agent enforces). */
function piCmd(slug, { system, continueFrom, resumeId, skills, skillDirs, endpoint, sub } = {}) {
  // as in opencodeCmd: a local endpoint needs no OpenRouter key, and its
  // models live under a provider of ours in a config directory of ours
  // a subscription upstream needs none either, and — unlike the local one —
  // must keep the user's own PI_CODING_AGENT_DIR: the OAuth credential pi's
  // /login saved lives in ~/.pi/agent/auth.json, and a directory of ours
  // would hide the very login this launch runs on
  if (!openrouter.SLUG_RE.test(slug)) return null;
  if (sub && !SUB_PROVIDER_RE.test(sub)) return null;
  if (!endpoint && !sub && !openrouter.hasKey()) return null;
  if (missingBin('pi')) return null;
  const ext = adapterPath('pi-extension.ts');
  if (!ext) return null;
  if (system && !SAFE_ARG_RE.test(system)) return null;
  let dir = null;
  if (endpoint) {
    dir = writePiConfig(endpoint);
    if (!dir) return null;
  }
  // same as the other two: the key arrives over the tmux socket (keyEnv), so
  // the only env left here is the optional continue marker and, for a local
  // agent, the config directory its provider is declared in
  const env = (dir ? `PI_CODING_AGENT_DIR="${dir}" ` : '') + continueEnv(continueFrom);
  let cmd = (env ? `env ${env}` : '')
    + `pi --provider ${endpoint ? LOCAL_PROVIDER : (sub || 'openrouter')} --model ${slug} -e "${ext}"`;
  if (system) cmd += ` --append-system-prompt "${system}"`;
  // --append-system-prompt takes text *or a file's contents* and repeats, so a
  // skill marked "In OpenRouter agents" goes in as its SKILL.md — full text,
  // every turn. --skill is the other contract: pi advertises the skill and
  // loads the body only when the task matches, which is what an *enabled*
  // skill means. pi does not scan ~/.claude/skills, so without this flag an
  // enabled skill never reaches a pi pane.
  for (const dir of safeSkillDirs(skillDirs)) cmd += ` --skill "${dir}"`;
  for (const dir of safeSkillDirs(skills)) cmd += ` --append-system-prompt "${dir}/SKILL.md"`;
  // pi takes a session file or a partial uuid; the adapter stored the uuid
  if (RESUME_ID_RE.test(resumeId || '')) cmd += ` --session ${resumeId}`;
  return cmd;
}

module.exports = { opencodeCmd, piCmd };

/* OpenRouter integration: one API key unlocks the whole model catalog for
 * agent launches. A catalog model runs in one of the three bare harnesses —
 * our own clean agent by default (agent/clean.js) — never inside Claude Code.
 *
 * Model values are encoded 'oc:<slug>' ('oc:qwen/qwen3-coder-next') wherever
 * the app passes a model around; bare tier names ('opus') keep meaning
 * Claude. cleanSlugOf() is the one decoder.
 *
 * The key lives in config.json; the slimmed catalog has its own file
 * (main/config.js — it is 45KB that changes twice a month, and every config
 * write was paying for it). The key never crosses IPC: config:get ships the
 * catalog only, and status() reports counts, not key material. */
const { app } = require('electron');
const fs = require('fs');
const path = require('path');
const config = require('./config');
const { toShellPath } = require('./platform');
const lanproxy = require('./lanproxy');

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
 * are gone; a session or task persisted with the old spelling launches as a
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

/* The launch command for a clean agent: `node agent/clean.js` with the key
 * as an env prefix, in place of any `claude` invocation. It composes under
 * hooks.claudeCmd exactly like a claude launch — the SWARMEYE_* env vars are
 * what the script reports its state through, and the trailing
 * `--settings <path>` claude flag it appends is ignored by the script's arg
 * parser, so hooks.js needs no clean-agent branch. Null when the key is
 * missing or any token would break the single-quoted tmux command the whole
 * string lands inside — the caller treats that as "cannot launch".
 *
 * `system` carries the role prompt (its charset is enforced quote-free by
 * roles.js/sessions.js, and re-checked here). The
 * script path is the one machine-derived token: packaged builds must run it
 * out of app.asar.unpacked — shell node cannot read inside the asar — hence
 * the substitution, a no-op in dev where the path has no app.asar segment. */
const SAFE_ARG_RE = /^[^"'$`\\]+$/;

/* `node` is not reliably on PATH for the shell a launch command runs in. A
 * launch is a login shell, but not an interactive one, so it never reads
 * .bashrc — which is the only place nvm puts its node. The pane then died on
 * "node: command not found" the instant it opened, and tmux took the session
 * (and the message) down with it, so it just read [exited]. Hand the command
 * nvm's newest install as a PATH *suffix*: anything the shell already found
 * still wins, and the whole thing stays one `env`-prefixed command, which is
 * what the no-tmux `exec <cmd>` path needs. */
const NODE_PATH = 'PATH="$PATH:$(ls -d $HOME/.nvm/versions/node/*/bin 2>/dev/null | sort -V | tail -1)"';

/* Which CLI each bare harness actually runs. A missing one was invisible: the
 * launch died on "not found" before the pane drew a character, and tmux took
 * the session — and the message — down with it, so the pane just read
 * [exited]. The builders below ask this and return null instead, which
 * sessions.js already turns into a one-line explanation in the pane. */
const HARNESS_BIN = { clean: 'node', opencode: 'opencode', pi: 'pi', codex: 'codex', grok: 'grok', kiro: 'kiro-cli', cursor: 'cursor-agent' };

/* One shell line naming the harness binaries a launch would find (PtyManager
 * .init folds it into the tmux probe's round trip). It re-enters a *login*
 * shell first, because that is what a launch gets and exec() on Windows is a
 * plain `bash -c`: ~/.local/bin, where these CLIs install themselves, is on
 * one PATH and not the other, and probing the wrong shell reported both as
 * missing. node is looked up the way NODE_PATH resolves it, nvm install
 * included; the answers carry no digits, so the caller's tmux-version regex
 * can share the output. */
const TOOL_PROBE = '${SHELL:-/bin/bash} -lc \''
  + 'for b in opencode pi codex grok kiro-cli cursor-agent; do command -v $b >/dev/null 2>&1 && echo have:$b; done; '
  + 'command -v opencode >/dev/null 2>&1 && opencode mini -h >/dev/null 2>&1 && echo have:opencode-mini; '
  + '{ command -v node >/dev/null 2>&1 || ls -d $HOME/.nvm/versions/node/*/bin/node >/dev/null 2>&1; }'
  + ' && echo have:node; true\'';

/* What that probe found, from its raw output. Until it has run — and whenever
 * the shell doesn't answer at all — every binary counts as present: a probe
 * that failed must never block a launch that would have worked. */
let found = null;
let opencodeMini = false;
function setTools(out) {
  found = typeof out === 'string' && out
    ? new Set(Object.values(HARNESS_BIN).filter((b) => out.includes('have:' + b)))
    : null;
  // v2 moved the TUI to `opencode mini`; bare `opencode --model` prints help and exits 0
  opencodeMini = !!(typeof out === 'string' && out.includes('have:opencode-mini'));
}

/* The binary this harness needs and the agent's shell cannot find, else null. */
function missingBin(harness) {
  const bin = HARNESS_BIN[harness];
  return bin && found && !found.has(bin) ? bin : null;
}

/* The skill folders a bare-harness launch carries (skills.js orSkillDirs),
 * narrowed to the ones every builder below can express — paths only, never
 * content, so the no-quotes rule stays satisfiable and a path it can't satisfy
 * is dropped rather than risked. Shared by all three so one toggle cannot mean
 * "loaded" in one harness and "missing" in another. */
function safeSkillDirs(skills) {
  return (skills || []).filter((d) => typeof d === 'string' && SAFE_ARG_RE.test(d));
}

function cleanCmd(slug, { system, yolo, skills } = {}) {
  const key = config.load().openrouterKey || '';
  if (!KEY_RE.test(key) || !SLUG_RE.test(slug)) return null;
  if (missingBin('clean')) return null;
  const script = toShellPath(path.join(__dirname, '..', 'agent', 'clean.js').replace('app.asar', 'app.asar.unpacked'));
  if (!script || !SAFE_ARG_RE.test(script)) return null;
  if (system && !SAFE_ARG_RE.test(system)) return null;
  // no OPENROUTER_API_KEY here: keyEnv() hands it to the session over the
  // tmux socket, so the key never sits in a command line anyone can read
  let cmd = `env ${NODE_PATH} node "${script}" --model ${slug}`;
  if (system) cmd += ` --system "${system}"`;
  if (yolo) cmd += ' --yolo';
  // skill folders the script loads into its system prompt
  for (const dir of safeSkillDirs(skills)) cmd += ` --skill "${dir}"`;
  return cmd;
}

/* A pane restart gets a fresh session id, so resuming means naming the
 * previous session's conversation. Session ids are main's own ('s_' +
 * base36) but re-checked here — this lands on the same command line. */
function cleanContinueArg(oldSessionId) {
  return /^[A-Za-z0-9_-]{1,64}$/.test(oldSessionId || '') ? ' --continue-from ' + oldSessionId : '';
}

/* ------------------------------------------- third-party harnesses (v1: manual panes)
 * 'opencode:<slug>' and 'pi:<slug>' run somebody else's coding CLI in place
 * of claude, each carrying a SwarmEye adapter (agent/opencode-plugin.js,
 * agent/pi-extension.ts) that emits the same hook-state files and
 * Claude-format transcript the pipeline already reads — so status, cost and
 * summaries work without touching hooks.js. See agent/README.md.
 *
 * The slug is the plain OpenRouter catalog id in both spellings; only the
 * flag that carries it differs (opencode wants the provider glued on as
 * `openrouter/<slug>`, pi takes --provider separately). Same shell-safety
 * rules as everything else here: the whole command lands inside a
 * single-quoted tmux launch line, so a token that fails a regex means "cannot
 * launch" and the caller shows that, never a guess. */
const OPENCODE_PREFIX = 'opencode:';
const PI_PREFIX = 'pi:';
/* Neither foreign CLI knows about the user's own endpoint, so a local launch
 * declares one provider under this id in the config each of them reads —
 * opencode's `provider` map, pi's models.json — and names its model
 * `<this>/<id>`. main/local.js owns the endpoint; this is only what the two
 * config writers below call it. */
const LOCAL_PROVIDER = 'swarmeye-local';
/* A subscription upstream, as the CLI being launched names it: 'openai' /
 * 'xai' for opencode's `--model <provider>/<slug>`, 'openai-codex' / 'xai'
 * for pi's `--provider`. main/codex.js and main/grok.js own that mapping;
 * this is only the charset check, since the name lands in the single-quoted
 * tmux command like everything else here. */
const SUB_PROVIDER_RE = /^[a-z][a-z0-9-]{0,40}$/;

function opencodeSlugOf(value) {
  if (typeof value !== 'string' || !value.startsWith(OPENCODE_PREFIX)) return null;
  const slug = value.slice(OPENCODE_PREFIX.length);
  return SLUG_RE.test(slug) ? slug : null;
}

function piSlugOf(value) {
  if (typeof value !== 'string' || !value.startsWith(PI_PREFIX)) return null;
  const slug = value.slice(PI_PREFIX.length);
  return SLUG_RE.test(slug) ? slug : null;
}

/* Both foreign CLIs reject claude's flags — a trailing `--settings <path>`
 * makes opencode print its usage and exit 1, and pi answer "Unknown option"
 * — so hooks.claudeCmd has to leave that suffix off for them. This is the
 * predicate its callers ask. */
function isForeign(value) {
  return !!(opencodeSlugOf(value) || piSlugOf(value));
}

/* An adapter's path as the agent's shell sees it. Packaged builds must run it
 * out of app.asar.unpacked (`agent/**` is already in build.asarUnpack) — the
 * substitution is a no-op in dev. Null when the path can't be expressed or
 * carries a character the tmux quoting can't survive. */
function adapterPath(file) {
  const p = toShellPath(path.join(__dirname, '..', 'agent', file).replace('app.asar', 'app.asar.unpacked'));
  return p && SAFE_ARG_RE.test(p) ? p : null;
}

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
 * Skills ride `instructions`, a list of *files* whose text opencode carries in
 * every turn — the same "full text at launch" the clean agent's --skill means,
 * which is what the toggle promises. (opencode 1.18 also has `skills.paths`,
 * but that only offers a skill for the model to pull in later; verified
 * against 1.18.17, a SKILL.md named in `instructions` is answered from and is
 * absent without it.) */
function writeOpencodeConfig(pluginPath, yolo, skills, endpoint) {
  const file = path.join(app.getPath('userData'),
    endpoint ? 'opencode-local-config.json' : 'opencode-config.json');
  const body = { plugin: ['file://' + pluginPath] };
  // the user's own OpenAI-compatible server, declared as a provider of its
  // own so `--model swarmeye-local/<id>` reaches it (main/local.js hands the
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
          if (m.ctx) entry.limit = { context: m.ctx, output: Math.min(8192, m.ctx) };
          return [m.id, entry];
        })),
      },
    };
  }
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
const RESUME_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
function continueEnv(continueFrom) {
  return RESUME_ID_RE.test(continueFrom || '') ? `SWARMEYE_CONTINUE_FROM=${continueFrom} ` : '';
}

function opencodeCmd(slug, { yolo, continueFrom, resumeId, skills, endpoint, sub } = {}) {
  // a local endpoint is nobody's customer: it needs no OpenRouter key, and
  // its models sit under a provider of our own rather than openrouter/
  // a subscription upstream is nobody's customer either — opencode reaches it
  // on the OAuth login `opencode auth login` saved, so no key is required
  // here and none is handed over (keyEnv answers null for those spellings)
  if (!SLUG_RE.test(slug)) return null;
  if (sub && !SUB_PROVIDER_RE.test(sub)) return null;
  if (!endpoint && !sub && !KEY_RE.test(config.load().openrouterKey || '')) return null;
  if (missingBin('opencode')) return null;
  const plugin = adapterPath('opencode-plugin.js');
  if (!plugin) return null;
  const cfg = writeOpencodeConfig(plugin, yolo, skills, endpoint);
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
  const bin = opencodeMini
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
function piCmd(slug, { system, continueFrom, resumeId, skills, endpoint, sub } = {}) {
  // as in opencodeCmd: a local endpoint needs no OpenRouter key, and its
  // models live under a provider of ours in a config directory of ours
  // a subscription upstream needs none either, and — unlike the local one —
  // must keep the user's own PI_CODING_AGENT_DIR: the OAuth credential pi's
  // /login saved lives in ~/.pi/agent/auth.json, and a directory of ours
  // would hide the very login this launch runs on
  if (!SLUG_RE.test(slug)) return null;
  if (sub && !SUB_PROVIDER_RE.test(sub)) return null;
  if (!endpoint && !sub && !KEY_RE.test(config.load().openrouterKey || '')) return null;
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
  // skill goes in as its SKILL.md — same always-on contract as the other two.
  // pi's own --skill flag exists but only lists the skill by name for the model
  // to pull in later, which is not what the toggle promises.
  for (const dir of safeSkillDirs(skills)) cmd += ` --append-system-prompt "${dir}/SKILL.md"`;
  // pi takes a session file or a partial uuid; the adapter stored the uuid
  if (RESUME_ID_RE.test(resumeId || '')) cmd += ` --session ${resumeId}`;
  return cmd;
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

/* Where each harness's wrapper writes its transcripts, beside hook-state under
 * userData. Two readers, one list: foreignResumeId below reads the session id
 * parked next to a transcript, and hooks.js checks a path an agent *reports*
 * against these directories before opening it — a harness missing from here
 * has no cost or context panel at all, which is how codex and grok panes went
 * without one. */
const TRANSCRIPT_DIRS = {
  clean: 'clean-transcripts',
  opencode: 'opencode-transcripts',
  pi: 'pi-transcripts',
  codex: 'codex-transcripts',
  grok: 'grok-transcripts',
  kiro: 'kiro-transcripts',
  cursor: 'cursor-transcripts',
};

/* The harness's own session id, as its adapter recorded it next to the
 * transcript of the pane being restarted. Null when there is nothing to
 * resume — a pane that never got that far, a harness whose id file was never
 * written, or the clean agent, which parks none because its conversation is
 * that transcript — and the caller then launches fresh rather than failing. */
function foreignResumeId(stateDir, harness, oldSessionId) {
  if (!RESUME_ID_RE.test(oldSessionId || '')) return null;
  const dir = harness === 'clean' ? null : TRANSCRIPT_DIRS[harness];
  if (!dir) return null;
  try {
    const id = fs.readFileSync(path.join(stateDir, '..', dir, oldSessionId + '.jsonl.session'), 'utf8').trim();
    return RESUME_ID_RE.test(id) ? id : null;
  } catch { return null; }
}

/* Which of the two foreign harnesses a model value names ('opencode' | 'pi' |
 * null) — the renderer has the same decoder, this is main's. */
function foreignHarness(value) {
  return opencodeSlugOf(value) ? 'opencode' : piSlugOf(value) ? 'pi' : null;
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
 * shape hooks.js prices Claude models ({input, output} USD/M plus the cache
 * rates OpenRouter publishes). Null when the id isn't in the catalog — the
 * caller shows tokens without a dollar figure rather than a wrong price. */
function priceFor(modelId) {
  const m = catalog().find((entry) => entry.id === modelId);
  if (!m) return null;
  return { input: m.in * 1e6, output: m.out * 1e6, cacheRead: m.cr * 1e6, cacheWrite: m.cw * 1e6 };
}

// NODE_PATH/SAFE_ARG_RE/safeSkillDirs are exported for main/local.js,
// which builds the same clean-agent command against a different endpoint
module.exports = { TOOL_PROBE, TRANSCRIPT_DIRS, setTools, missingBin, NODE_PATH, SAFE_ARG_RE, safeSkillDirs, cleanSlugOf, cleanCmd, cleanContinueArg, opencodeSlugOf, piSlugOf, isForeign, opencodeCmd, piCmd, foreignResumeId, foreignHarness, keyEnv, hasKey, setKey, clearKey, status, catalog, fetchCatalog, priceFor, fetchSpend };

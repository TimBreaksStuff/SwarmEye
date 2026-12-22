/* Every model value an agent can be launched with, and the launch command it
 * becomes. The one place that knows the grammar.
 *
 * A model value names two things: who serves the model (the *upstream* —
 * OpenRouter, the user's own endpoint, OpenAI, or a CLI's own subscription)
 * and which program runs the agent (the *harness* — Claude Code, our clean
 * agent, opencode, pi, or that CLI itself). A bare value ('opus',
 * 'sonnet[1m]') is Claude Code on the user's Claude login; every other
 * spelling is a prefix from SPELLINGS. The spellings are saved in config
 * and running sessions, so they never change — a new one is a new row.
 *
 * Each upstream module still decodes and builds its own (it owns the slug
 * charset and the credential); this file routes. A value whose prefix is ours
 * but whose slug fails that check is not ours at all, and falls through to a
 * plain Claude launch with no --model, exactly as it always has. */
const openrouter = require('./openrouter');
const launchkit = require('./launchkit');
const foreign = require('./foreign');
const local = require('./local');
const openai = require('./openai');
const codex = require('./codex');
const grok = require('./grok');
const { kiro, cursor } = require('./cliharness');
const roles = require('../roles');
const { EFFORT_FLAGS } = require('../models');

const NO_ENDPOINT = 'no endpoint saved — set one in Options, then relaunch';
const NO_OPENAI_KEY = 'no OpenAI key saved — add one in Options, then relaunch';
const noLogin = (cli) => `run \`${cli} login\` in a terminal, then Connect in Options and relaunch`;
/* A subscription run in somebody else's CLI needs that CLI's own login, which
 * SwarmEye cannot see — so this message is what a *null command* means there
 * (a missing binary, an unsafe path). The sign-in itself fails later, visibly,
 * in the CLI's own screen inside the pane. */
const NO_SUB_CLI = 'install it, and log it in to that subscription '
  + '(`opencode auth login`, or /login inside pi), then relaunch';

/* The CLIs that own their own login, by id — the Options rows and their
 * harness:* channels (main/ipc/harness.js) are keyed by it. */
const CLI = { codex, grok, kiro, cursor };

const row = (prefix, upstream, harness, decode, build, refusal) => ({ prefix, upstream, harness, decode, build, refusal });
const subscription = (mod, cli) => [
  row(mod.id + ':', mod.id, mod.id, mod.slugOf, mod.cmd, noLogin(cli)),
  ...(mod.opencodeSlugOf ? [
    row(mod.id + '-opencode:', mod.id, 'opencode', mod.opencodeSlugOf, mod.opencodeCmd, NO_SUB_CLI),
    row(mod.id + '-pi:', mod.id, 'pi', mod.piSlugOf, mod.piCmd, NO_SUB_CLI),
  ] : []),
];

const SPELLINGS = [
  row('oc:', 'openrouter', 'clean', openrouter.cleanSlugOf, openrouter.cleanCmd),
  // removed in 3.1.1 (it ran a catalog model inside Claude Code); a persisted
  // session still launches, as the clean agent
  row('or:', 'openrouter', 'clean', openrouter.cleanSlugOf, openrouter.cleanCmd),
  row('opencode:', 'openrouter', 'opencode', openrouter.opencodeSlugOf, foreign.opencodeCmd),
  row('pi:', 'openrouter', 'pi', openrouter.piSlugOf, foreign.piCmd),
  row('lm:', 'local', 'clean', local.slugOf, local.cmd, NO_ENDPOINT),
  row('lm-opencode:', 'local', 'opencode', local.opencodeSlugOf, local.opencodeCmd, NO_ENDPOINT),
  row('lm-pi:', 'local', 'pi', local.piSlugOf, local.piCmd, NO_ENDPOINT),
  row('oai:', 'openai', 'clean', openai.slugOf, openai.cmd, NO_OPENAI_KEY),
  ...subscription(codex, 'codex'),
  ...subscription(grok, 'grok'),
  ...subscription(kiro, 'kiro-cli'),
  ...subscription(cursor, 'cursor-agent'),
];

/* { upstream, harness, slug } for a value that is ours, null for a Claude one. */
function parse(value) {
  if (typeof value !== 'string') return null;
  const s = SPELLINGS.find((x) => value.startsWith(x.prefix));
  const slug = s && s.decode(value);
  return slug ? { upstream: s.upstream, harness: s.harness, slug, spelling: s } : null;
}

/* Not Claude Code: no --settings flag (opencode prints its usage and exits on
 * it, pi answers "Unknown option"), no folder scope, and a restart resumes by
 * the harness's own conversation id. The clean agent is ours and takes the
 * settings path; everything else is foreign. */
const isForeign = (value) => { const m = parse(value); return !!m && m.harness !== 'clean'; };

/* The harnesses that load the "In OpenRouter agents" skill folders, each by
 * its own route (openrouter.js, foreign.js). The subscription CLIs take none. */
const takesSkills = (value) => { const m = parse(value); return !!m && ['clean', 'opencode', 'pi'].includes(m.harness); };

/* Why a launch of this value would be refused before anything is spawned, as
 * the reason code the renderer turns into a sentence — or null. Never a
 * silent fall-back to a Claude launch nobody picked. A subscription in
 * opencode or pi is never refused here: its credential is that CLI's own
 * login, which this process cannot see. */
async function launchRefusal(value) {
  const m = parse(value);
  if (!m) return null;
  switch (m.upstream) {
    case 'openrouter': return openrouter.hasKey() ? null : 'openrouter-key';
    case 'local': return local.configured() ? null : 'local-endpoint';
    case 'openai': return openai.configured() ? null : 'openai-key';
    default: {
      if (m.harness !== m.upstream) return null;
      return (await CLI[m.upstream].loggedIn()) ? null : m.upstream + '-login';
    }
  }
}

/* The key a session gets over the tmux socket (never on its command line). */
const keyEnv = (value) => openrouter.keyEnv(value) || local.keyEnv(value) || openai.keyEnv(value);

/* The one line a pane shows when a bare harness cannot be launched. A CLI the
 * agent's shell can't find is the common cause and used to be invisible — the
 * command died on "not found" before anything was drawn and tmux took the
 * message down with the session, leaving a bare [exited]. */
function cannotLaunch(label, otherwise) {
  // a local or OpenAI agent runs the clean agent's script, so it needs the same binary
  const bin = launchkit.missingBin(label === 'local' || label === 'openai' ? 'clean' : label);
  const why = bin
    ? `${bin} is not on PATH in the agent shell — install it, then restart SwarmEye`
    : otherwise || 'OpenRouter key missing or app path not shell-safe';
  // `read` holds the pane on the message: a command that exits takes its tmux
  // session down before the client has drawn a frame. Enter dismisses it. The
  // trailing `#` comments out the --settings flag decorateCmd appends.
  return `echo ${label} agent: ${why}; read -r _; #`;
}

/* The command an agent is launched with.
 *
 * A role's model is a default, not an override — an explicit pick wins. A
 * value that is ours replaces claude entirely; a null from its builder (key
 * gone since the create-time check, CLI missing, unsafe path) becomes the
 * visible one-line failure above. On a restart, continueFrom keeps the pane's
 * own transcript (so the cost tally carries on) and resumeId is the harness's
 * own conversation id; both ride the command the builder makes.
 *
 * skipPermissions adds --allow-dangerously-skip-permissions, which only puts
 * bypass mode in claude's Shift+Tab cycle — it does not start in it — and
 * maps to --yolo for the harnesses that have one. */
/* pi and opencode discover different folders for the same enabled skill
 * (skills.js harnessSkillDirs), so the launch is handed `{ pi, opencode }`
 * and this picks the list that harness reads. An array is the same list for
 * both — what a test passes. clean ignores it: its --skill is full text. */
function skillDirsFor(harness, skillDirs) {
  if (!skillDirs || (harness !== 'pi' && harness !== 'opencode')) return undefined;
  if (Array.isArray(skillDirs)) return skillDirs;
  return skillDirs[harness];
}

function launchCommand({ model, role, effort, orSkills, skillDirs, continueFrom, resumeId, skipPermissions } = {}) {
  const preset = roles.get(role);
  const effectiveModel = model || (preset && preset.model);
  const m = parse(effectiveModel);
  if (m) {
    const s = m.spelling;
    const cmd = s.build(m.slug, {
      system: (preset && preset.prompt) || '', yolo: !!skipPermissions, continueFrom, resumeId,
      skills: orSkills, skillDirs: skillDirsFor(m.harness, skillDirs),
    });
    const label = m.harness === 'clean' && m.upstream !== 'openrouter' ? m.upstream : m.harness;
    return cmd || cannotLaunch(label, s.refusal);
  }
  let cmd = skipPermissions ? 'claude --allow-dangerously-skip-permissions' : 'claude';
  // --model and --effort are launch flags because the typed `/model` and
  // `/effort` save as the user's default for new sessions (CLI 2.1.x): one
  // agent's pick would bleed into every agent started afterward.
  //
  // Brackets are in the set for the 1M-context aliases ('opus[1m]') — and they
  // are why the value is double-quoted: tmux runs this command through the
  // user's login shell, where a bare `sonnet[1m]` is a glob with no match, and
  // zsh refuses the whole line. The quotes are safe because the value cannot
  // contain a quote, $, backtick or backslash.
  if (effectiveModel && /^[a-zA-Z0-9._[\]-]+$/.test(effectiveModel)) cmd += ` --model "${effectiveModel}"`;
  // only the five named levels have a flag — ultracode/auto still go in typed
  if (effort && EFFORT_FLAGS.includes(effort)) cmd += ' --effort ' + effort;
  // a launch flag rather than a typed first message: costs no turn and cannot
  // collide with the renderer's own prompt injection. The role texts are
  // ours and contain no shell metacharacters (main/roles.js).
  if (preset && preset.prompt) cmd += ` --append-system-prompt "${preset.prompt}"`;
  return cmd;
}

module.exports = { CLI, SPELLINGS, parse, isForeign, takesSkills, launchRefusal, keyEnv, launchCommand };

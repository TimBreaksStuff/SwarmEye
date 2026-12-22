/* The bridge's commands: what the adopted chat can ask for without replying
 * to anything — pick a workspace, start an agent in it, see who is running.
 *
 * Only reached from TelegramBridge.handle / handleTap, which have already
 * dropped every chat but the adopted one. A workspace id arriving on a button
 * tap is still looked up in config before it is used: callback_data is text
 * the phone sends back, not something this side can trust to be what it drew.
 *
 * Starting an agent is the renderer's job (it owns every launch), so /new
 * goes out through bridge.spawn and comes back as a session id — see
 * features/telegram/remote.js. */

const config = require('../config');
const openrouter = require('../upstreams/openrouter');
const grok = require('../upstreams/grok');

// the phone's "/" menu (setMyCommands) and the help text are this one list
const COMMANDS = [
  { command: 'ws', description: 'pick the workspace to work in' },
  { command: 'new', description: 'start an agent there: /new <prompt>' },
  { command: 'agents', description: 'running agents — reply to one to prompt it' },
  { command: 'usage', description: 'Anthropic, OpenRouter and Grok usage right now' },
];
// a prompt is typed into the agent's terminal; nothing a phone sends needs more
const PROMPT_MAX = 4000;
// /agents is one message per agent, so a reply can reach each one
const AGENTS_MAX = 20;

const STATE_LABEL = { working: 'working', waiting: 'waiting on you', idle: 'idle' };

// what a /new that started nothing says, by the renderer's reason
const REFUSAL = {
  'no-window': 'The SwarmEye window is not open — nothing was started.',
  timeout: 'The app did not answer in time — check its agents before trying again.',
  cap: 'Not started — the agent limit is reached. Close an agent and try again.',
};

function helpText() {
  return 'Commands:\n'
    + COMMANDS.map((c) => '/' + c.command + ' — ' + c.description).join('\n')
    + '\n\nReply to any agent message to type into that agent.';
}

function workspaces() { return config.load().workspaces || []; }

// the picked workspace, or null once it has been removed from the app
function current() {
  const id = config.load().telegramWorkspaceId;
  return workspaces().find((w) => w.id === id) || null;
}

function picker(bridge, text) {
  const list = workspaces();
  if (!list.length) return bridge.say('No workspaces yet — add one in the app.');
  const cur = current();
  return bridge.say(text, {
    inline_keyboard: list.map((w) => [{
      text: (cur && cur.id === w.id ? '✓ ' : '') + w.name,
      callback_data: 'ws:' + w.id,
    }]),
  });
}

async function newAgent(bridge, prompt) {
  if (!prompt) return bridge.say('Say what to do: /new <prompt>');
  const ws = current();
  if (!ws) return picker(bridge, 'Pick a workspace first, then send /new again.');
  const res = await bridge.spawn(ws.id, prompt.slice(0, PROMPT_MAX));
  if (res.sessionId && bridge.sessionInfo(res.sessionId)) {
    return bridge.send(res.sessionId, '🚀 ' + bridge.label(res.sessionId) + ' started'
      + '\n\nReply to this message to prompt it.');
  }
  return bridge.say(REFUSAL[res.reason] || 'Nothing was started: ' + res.reason);
}

function agents(bridge) {
  const list = bridge.list();
  if (!list.length) return bridge.say('No agents running.');
  if (list.length > AGENTS_MAX) bridge.say('Showing ' + AGENTS_MAX + ' of ' + list.length + ' agents.');
  for (const s of list.slice(0, AGENTS_MAX)) {
    const state = STATE_LABEL[bridge.states.get(s.id)];
    bridge.send(s.id, '🤖 ' + bridge.label(s.id) + (state ? ' — ' + state : ''));
  }
  return bridge.queue;
}

/* ---------------------------------------------------------------- /usage */

const fmtUsd = (n) => (typeof n === 'number' ? '$' + n.toFixed(2) : '—');

function fmtReset(at) {
  if (!at) return '';
  const min = Math.round((at - Date.now()) / 60000);
  if (min <= 0) return ' · reset since';
  const d = Math.floor(min / 1440);
  const h = Math.floor((min % 1440) / 60);
  return ' · resets in ' + (d ? d + 'd ' + h + 'h' : h ? h + 'h ' + (min % 60) + 'm' : min + 'm');
}

/* Read from the UsageMonitor's last good snapshot, never fetched here: the
 * endpoint 429s anything faster than about a minute, and a second caller would
 * push the monitor's own poll into backoff. So the reading says its age. */
function anthropicLines(snap) {
  if (!snap) return ['Anthropic: no reading yet'];
  const row = (name, w) => '  ' + name + ': '
    + (w && w.usedPct != null ? w.usedPct + '%' + fmtReset(w.resetsAt) : '—');
  const age = Math.max(0, Math.round((Date.now() - Date.parse(snap.fetchedAt)) / 60000));
  return ['Anthropic (checked ' + (age ? age + 'm ago' : 'just now') + ')',
    row('Session', snap.fiveHour), row('Week', snap.weekly)];
}

// null: no key saved, so no section — the rail hides it the same way
function openrouterLines(s) {
  if (!s) return [];
  const total = s.credits ? s.credits.total : s.limit;
  const left = s.credits ? s.credits.total - s.credits.used : s.remaining;
  const lines = ['OpenRouter',
    '  Today ' + fmtUsd(s.daily) + ' · week ' + fmtUsd(s.weekly) + ' · month ' + fmtUsd(s.monthly)];
  if (left != null) lines.push('  ' + fmtUsd(left) + (total != null ? ' of ' + fmtUsd(total) : '') + ' credits left');
  return lines;
}

// the spend is what grok recorded on this machine (main/upstreams/grok.js usage())
function grokLines(s) {
  if (!s) return [];
  const lines = ['Grok' + (s.tier ? ' — ' + s.tier : '') + ' (this machine)'];
  if (s.periodSpend != null) {
    lines.push('  ' + (s.periodLabel || 'Period') + ' ' + fmtUsd(s.periodSpend) + fmtReset(s.resetsAt));
  }
  lines.push('  Today ' + fmtUsd(s.todaySpend));
  if (s.onDemandCap > 0) lines.push('  On-demand ' + fmtUsd(s.onDemandUsed || 0) + ' of ' + fmtUsd(s.onDemandCap));
  if (s.prepaid) lines.push('  Prepaid ' + fmtUsd(s.prepaid));
  return lines;
}

const failed = (name) => (err) => [name + ': ' + String((err && err.message) || err)];

async function usage(bridge) {
  const [or, gk] = await Promise.all([
    openrouter.fetchSpend().then(openrouterLines, failed('OpenRouter')),
    grok.usage().then(grokLines, failed('Grok')),
  ]);
  const blocks = [anthropicLines(bridge.usage()), or, gk].filter((b) => b.length);
  return bridge.say('📊 Usage\n\n' + blocks.map((b) => b.join('\n')).join('\n\n'));
}

/* A message from the adopted chat that is not a reply to an agent. */
function run(bridge, text) {
  const trimmed = text.trim();
  const head = trimmed.split(/\s+/)[0];
  // a group chat addresses commands as /new@yourbot
  const cmd = head.startsWith('/') ? head.slice(1).split('@')[0].toLowerCase() : '';
  const arg = trimmed.slice(head.length).trim();
  if (cmd === 'ws') {
    const cur = current();
    return picker(bridge, cur ? 'Working in ' + cur.name + '. Switch to:' : 'Pick a workspace:');
  }
  if (cmd === 'new') return newAgent(bridge, arg);
  if (cmd === 'agents') return agents(bridge);
  if (cmd === 'usage') return usage(bridge);
  return bridge.say(helpText());
}

/* A tap on one of /ws's buttons. */
async function tap(bridge, query) {
  const m = /^ws:(.+)$/.exec(String(query.data || ''));
  const ws = m && workspaces().find((w) => w.id === m[1]);
  if (!ws) {
    await bridge.answer(query.id, 'That workspace is gone');
    return;
  }
  config.patch({ telegramWorkspaceId: ws.id });
  await bridge.answer(query.id, 'Working in ' + ws.name);
  await bridge.say('Working in ' + ws.name + '. /new <prompt> starts an agent there.');
}

module.exports = { COMMANDS, run, tap };

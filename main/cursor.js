/* The Cursor CLI (`cursor-agent`) as a harness: an agent billed to the user's
 * Cursor plan rather than to any API key. Model values are 'cursor:<id>'
 * ('cursor:auto', 'cursor:claude-opus-5-thinking-high'), decoded by slugOf().
 *
 * main/kiro.js's shape: `cursor-agent login` has already put a session in the
 * CLI's own store and every launch inherits it, so there is no key here —
 * only a login to check. The catalog is `cursor-agent models`, which answers
 * for that login. One CLI, one upstream: no opencode/pi spellings.
 *
 * Prices stay zero and there is no context window: Cursor writes no token
 * counts anywhere it can be read (its store.db is encrypted), so the pane
 * shows nothing that would be fiction. Nothing is written into ~/.cursor —
 * see agent/cursor-agent.js. */
const path = require('path');
const config = require('./config');
const providers = require('./providers');
const { exec, toShellPath } = require('./platform');

const PREFIX = 'cursor:';
const ID_RE = /^[A-Za-z0-9._-]{1,128}$/;
const RESUME_ID_RE = /^[A-Za-z0-9-]{1,64}$/;

// a login shell, for the reason main/codex.js gives: ~/.local/bin
const sh = (cmd) => '${SHELL:-/bin/bash} -lc ' + JSON.stringify(cmd);

/* 'cursor:auto' -> 'auto'; null for anything that is not one of ours. */
function slugOf(value) {
  if (typeof value !== 'string' || !value.startsWith(PREFIX)) return null;
  const id = value.slice(PREFIX.length);
  return ID_RE.test(id) ? id : null;
}

function installed() {
  return !providers.missingBin('cursor');
}

/* `cursor-agent status` exits 0 either way, so the answer is read from its
 * text ("✓ Logged in as …" vs "Not logged in"). Cached for a minute: the
 * Options row and every launch gate ask it. */
let loginCache = { at: 0, ok: false };
async function loggedIn() {
  if (!installed()) return false;
  if (Date.now() - loginCache.at < 60000) return loginCache.ok;
  const out = await exec(sh('cursor-agent status </dev/null'), 15000);
  loginCache = { at: Date.now(), ok: out !== null && /Logged in as/.test(out) };
  return loginCache.ok;
}

function catalog() {
  const cat = config.loadCursorCatalog();
  return cat ? cat.models : [];
}

async function status() {
  const cat = config.loadCursorCatalog();
  return {
    installed: installed(),
    loggedIn: await loggedIn(),
    models: cat ? cat.models.length : 0,
    fetchedAt: cat ? cat.fetchedAt : null,
  };
}

/* `cursor-agent models` prints one `<id> - <name>` line per model between a
 * heading and a tip. Every model is kept, the -fast and effort variants too.
 * Names can carry zero-width characters; those go. */
async function fetchCatalog() {
  if (!installed()) throw new Error('cursor-agent is not on PATH in the agent shell');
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
  config.saveCursorCatalog({ fetchedAt: Date.now(), models });
  return models.length;
}

function clearCatalog() {
  config.saveCursorCatalog(null);
  loginCache = { at: 0, ok: false };
}

/* `node agent/cursor-agent.js`, which runs the CLI and tails its transcript.
 * Null when cursor-agent is missing or a token would break the single-quoted
 * tmux command — the caller turns that into a visible "cannot launch". The
 * CLI has no flag to append a system prompt, so a role preset does not reach
 * it. */
function cmd(slug, { yolo, resumeId } = {}) {
  if (!ID_RE.test(slug || '')) return null;
  if (providers.missingBin('cursor')) return null;
  const script = toShellPath(path.join(__dirname, '..', 'agent', 'cursor-agent.js').replace('app.asar', 'app.asar.unpacked'));
  if (!script || !providers.SAFE_ARG_RE.test(script)) return null;
  let cmdline = `env ${providers.NODE_PATH} node "${script}" --model ${slug}`;
  if (RESUME_ID_RE.test(resumeId || '')) cmdline += ` --resume ${resumeId}`;
  if (yolo) cmdline += ' --yolo';
  return cmdline;
}

module.exports = { slugOf, installed, loggedIn, status, catalog, fetchCatalog, clearCatalog, cmd };

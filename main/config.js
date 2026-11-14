const { app, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');
const { appendLog } = require('./log');

const FILE = () => path.join(app.getPath('userData'), 'config.json');

/* The credentials in config.json. Every agent runs as the same OS user as the
 * app, so file permissions cannot keep one from reading them — on disk they
 * are encrypted with safeStorage (macOS Keychain, Windows DPAPI) and only the
 * in-memory cache holds them in the clear. A plaintext value from an older
 * version is read as-is and encrypted by a save in that same first load(). */
const SECRET_KEYS = ['openrouterKey', 'openaiKey', 'localKey', 'telegramToken'];
const ENC = 'enc:v1:';
// key -> ciphertext that would not decrypt (Keychain access denied, profile
// copied from another machine). Written back untouched, so the key comes back
// the moment access does; a patch to that key — a new value, or clearing
// it — is what drops it.
const undecryptable = {};
// key -> [plaintext, ciphertext] of the last encryption, so the save on every
// window drag and task edit is not a Keychain round trip per credential
const sealed = {};

// true when a credential was still in plaintext — load() then saves once, so
// the upgrade does not wait for the next unrelated change to reach the disk
function decryptSecrets(cfg) {
  let plain = false;
  for (const key of SECRET_KEYS) {
    const v = cfg[key];
    if (typeof v !== 'string' || !v) continue;
    if (!v.startsWith(ENC)) { plain = true; continue; }
    try {
      cfg[key] = safeStorage.decryptString(Buffer.from(v.slice(ENC.length), 'base64'));
      sealed[key] = [cfg[key], v];
    } catch (err) {
      undecryptable[key] = v;
      cfg[key] = '';
      appendLog(`[config] could not decrypt ${key} — kept on disk, reads as unset: ${err.message}`);
    }
  }
  return plain;
}

let warnedPlain = false;
function encryptSecrets(cfg) {
  const out = { ...cfg };
  for (const key of SECRET_KEYS) {
    const v = out[key];
    if (!v) {
      if (undecryptable[key]) out[key] = undecryptable[key];
      continue;
    }
    if (sealed[key] && sealed[key][0] === v) { out[key] = sealed[key][1]; continue; }
    if (!safeStorage.isEncryptionAvailable()) {
      // Linux without a keyring — the only platform where this happens. Not
      // silent: the log says the credential went to disk in the clear.
      if (!warnedPlain) appendLog('[config] safeStorage unavailable — credentials written in plaintext');
      warnedPlain = true;
      continue;
    }
    const enc = ENC + safeStorage.encryptString(v).toString('base64');
    sealed[key] = [v, enc];
    out[key] = enc;
  }
  return out;
}

const DEFAULT_TASK_CATEGORIES = ['maintenance', 'bugfix', 'features'];

const DEFAULTS = {
  workspaces: [],
  archivedWorkspaces: [],
  selectedWorkspaceId: null,
  windowBounds: null,
  maxAgents: 10,
  sessions: {},
  usage: {}, // pre-1.45.1 cost/context totals; hooks.js reads these once and writes usage.json from then on
  tasks: [],
  // archivedTasks moved to archive.json (loadArchive below); the key may still
  // exist in an older config.json and is migrated out on first read
  // skills moved to skills.json and openrouterCatalog to openrouter-catalog.json
  // (loadSkills/loadCatalog below) — same reason, same one-time migration
  localActiveSkills: [], // ids of filesystem-discovered skills marked auto-invoke (see skills.js)
  localOrSkills: [], // ids of filesystem-discovered skills injected into clean OpenRouter agents
  autoUsageLimit: 85,
  skipPermissions: false,
  // "Isolate agents in git worktrees" — one switch for every workspace
  worktrees: false,
  // session id -> { path, branch, base, repo, workspaceId }, written by
  // main/worktree.js. Kept out of `sessions` on purpose: a tree outlives the
  // session metadata, which is dropped the moment an agent exits.
  agentWorktrees: {},
  openrouterKey: '', // never crosses IPC — see providers.js
  // the user's own OpenAI-compatible endpoint (main/local.js). The URL does
  // cross IPC — Options shows it — the key never does; its catalog has its
  // own file, like the OpenRouter one.
  localBaseUrl: '',
  localKey: '',
  localCtx: 0, // manual context window, for a server that reports none
  // OpenAI's own API (main/openai.js) — billed per token to this key, which
  // never crosses IPC. Its catalog has its own file like the other two.
  openaiKey: '',
  claudeTemplate: '', // path to the standard CLAUDE.md copied into each new workspace (main/template.js)
  // the Telegram bridge (main/telegram/): the bot token is a credential and
  // never crosses IPC, the chat id is adopted from the first /start and is
  // what makes the bridge answer anyone at all
  telegramToken: '',
  telegramChatId: '',
  // the bridge's own on/off — a saved token that is not currently forwarding.
  // Default on: saving a token is the act of asking for it
  telegramEnabled: true,
  // the workspace the chat's /new starts agents in, picked with /ws
  telegramWorkspaceId: '',
  // macOS "Native Apple style" (Options → Appearance): the renderer half is a
  // localStorage flag, but the window frame is decided at createWindow, so the
  // setting has to survive here too. Ignored off darwin.
  nativeStyle: false,
};

let cache = null;

function load() {
  let migrateSecrets = false;
  if (cache) return cache;
  try {
    const raw = fs.readFileSync(FILE(), 'utf8');
    cache = { ...DEFAULTS, ...JSON.parse(raw) };
    migrateSecrets = decryptSecrets(cache);
  } catch (err) {
    // A corrupt config.json (partial write, disk error) must not be silently
    // discarded — the next save() would overwrite it with empty defaults and
    // destroy every workspace/task/session permanently. Preserve it for
    // recovery, unless it simply doesn't exist yet (first run).
    if (err.code !== 'ENOENT') {
      try { fs.copyFileSync(FILE(), FILE() + '.corrupt'); } catch { /* best effort */ }
    }
    cache = { ...DEFAULTS };
  }
  // backfill fields added after a workspace was first saved. Archived entries
  // get them too: re-adding a removed folder pushes the old record straight
  // back into cache.workspaces, without passing through the code that mints one
  for (const list of [cache.workspaces, cache.archivedWorkspaces || []]) {
    list.forEach((ws) => {
      if (!Array.isArray(ws.categories)) ws.categories = [...DEFAULT_TASK_CATEGORIES];
    });
  }
  hoistBlobs(cache); // cache is set first: hoisting save()s, and save() must not re-enter here
  if (migrateSecrets) save(cache);
  return cache;
}

function save(cfg) {
  cache = cfg;
  // a caller holding a load() reference taken before the one-time migration
  // below must not write the moved blobs back in — they are owned by their own
  // files from then on, and a resurrected key would be read as the newer copy
  delete cfg.skills;
  delete cfg.openrouterCatalog;
  writeJson(FILE(), encryptSecrets(cfg));
}

// no pretty-print anywhere: these run on ordinary mutations and nothing but
// this module reads the files
function writeJson(file, value) {
  const tmp = file + '.tmp';
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify(value), 'utf8');
  fs.renameSync(tmp, file);
}

/* The two blobs that dwarfed everything else in config.json and change almost
 * never: the OpenRouter model catalog (~45KB) and the installed-skill registry
 * (~19KB). Left in config.json they were re-stringified and rewritten by every
 * unrelated save — a window drag, a session's metadata, a task edit — so a
 * 200-byte change cost a 68KB synchronous write on the main thread. Same split,
 * and the same one-time migration, as archive.json below. */
function sideBlob(fileName, empty) {
  const FILE_ = () => path.join(app.getPath('userData'), fileName);
  let blobCache;
  let loaded = false;
  return {
    load() {
      if (loaded) return blobCache;
      load(); // whatever is still in config.json is hoisted out on that first read
      try { blobCache = JSON.parse(fs.readFileSync(FILE_(), 'utf8')); } catch { blobCache = empty; }
      loaded = true;
      return blobCache;
    },
    save(value) {
      blobCache = value;
      loaded = true;
      writeJson(FILE_(), value);
    },
  };
}

const catalogBlob = sideBlob('openrouter-catalog.json', null);
const localCatalogBlob = sideBlob('local-catalog.json', null); // never lived in config.json, so nothing to hoist
const openaiCatalogBlob = sideBlob('openai-catalog.json', null); // likewise
const codexCatalogBlob = sideBlob('codex-catalog.json', null); // and the Codex CLI's, from `codex debug models`
const grokCatalogBlob = sideBlob('grok-catalog.json', null); // and the Grok CLI's, from `grok models`
const kiroCatalogBlob = sideBlob('kiro-catalog.json', null); // and the Kiro CLI's, from `kiro-cli chat --list-models`
const cursorCatalogBlob = sideBlob('cursor-catalog.json', null); // and the Cursor CLI's, from `cursor-agent models`
const skillsBlob = sideBlob('skills.json', []);

/* The one-time move out of a pre-split config.json, for every blob in the same
 * pass — save() drops all of their keys, so hoisting them one at a time would
 * let the first mover's save wipe the value the next one had not read yet. An
 * existing split file always wins: once written it is the truth, whatever a
 * stale key still says. */
const HOISTED = [
  ['openrouterCatalog', 'openrouter-catalog.json'],
  ['skills', 'skills.json'],
];

function hoistBlobs(cfg) {
  let moved = false;
  for (const [key, fileName] of HOISTED) {
    if (cfg[key] == null) continue;
    moved = true;
    const file = path.join(app.getPath('userData'), fileName);
    if (!fs.existsSync(file)) writeJson(file, cfg[key]);
  }
  if (moved) save(cfg); // save() is what drops the legacy keys
}

const loadCatalog = () => catalogBlob.load();
const saveCatalog = (cat) => catalogBlob.save(cat);
const loadLocalCatalog = () => localCatalogBlob.load();
const saveLocalCatalog = (cat) => localCatalogBlob.save(cat);
const loadOpenaiCatalog = () => openaiCatalogBlob.load();
const saveOpenaiCatalog = (cat) => openaiCatalogBlob.save(cat);
const loadCodexCatalog = () => codexCatalogBlob.load();
const saveCodexCatalog = (cat) => codexCatalogBlob.save(cat);
const loadGrokCatalog = () => grokCatalogBlob.load();
const saveGrokCatalog = (cat) => grokCatalogBlob.save(cat);
const loadKiroCatalog = () => kiroCatalogBlob.load();
const saveKiroCatalog = (cat) => kiroCatalogBlob.save(cat);
const loadCursorCatalog = () => cursorCatalogBlob.load();
const saveCursorCatalog = (cat) => cursorCatalogBlob.save(cat);
const loadSkills = () => skillsBlob.load() || [];
const saveSkills = (list) => skillsBlob.save(list);

/* Archived tasks live in their own file: each can carry a ~300KB sessionLog
 * and the archive keeps 200 of them, which sized every config.json rewrite
 * (several a minute on a busy board, each a synchronous main-thread
 * stringify+write) by the archive instead of by the change being saved.
 * archive.json is written only when a task is archived or purged. */
const ARCHIVE_FILE = () => path.join(app.getPath('userData'), 'archive.json');

let archiveCache = null;

function loadArchive() {
  if (archiveCache) return archiveCache;
  try {
    const parsed = JSON.parse(fs.readFileSync(ARCHIVE_FILE(), 'utf8'));
    archiveCache = Array.isArray(parsed) ? parsed : [];
  } catch {
    archiveCache = [];
  }
  // one-time migration out of the pre-split config.json key
  const cfg = load();
  if (Array.isArray(cfg.archivedTasks) && cfg.archivedTasks.length) {
    archiveCache = cfg.archivedTasks.concat(archiveCache).slice(0, 200);
    saveArchive(archiveCache);
    delete cfg.archivedTasks;
    save(cfg);
  }
  return archiveCache;
}

function saveArchive(list) {
  archiveCache = list;
  writeJson(ARCHIVE_FILE(), list);
}

/* Mutates the cache in place rather than replacing it: a caller that took a
 * load() reference, awaited something slow (skills.js clones a repo for up to
 * a minute) and then save()s it back must not write a snapshot that predates
 * every patch made in between. */
function patch(partial) {
  for (const key of SECRET_KEYS) if (key in partial) delete undecryptable[key];
  save(Object.assign(load(), partial));
}

module.exports = {
  load, save, patch,
  loadArchive, saveArchive,
  loadCatalog, saveCatalog,
  loadLocalCatalog, saveLocalCatalog,
  loadOpenaiCatalog, saveOpenaiCatalog,
  loadCodexCatalog, saveCodexCatalog,
  loadGrokCatalog, saveGrokCatalog,
  loadKiroCatalog, saveKiroCatalog,
  loadCursorCatalog, saveCursorCatalog,
  loadSkills, saveSkills,
  DEFAULT_TASK_CATEGORIES,
};

const { app, clipboard } = require('electron');
const fs = require('fs');
const path = require('path');
const { exec, toShellPath } = require('./platform');
const { wsPrelude } = require('./git');

/* Files the workspace `@` picker offers. `git ls-files` rather than a directory
 * walk: it is one process, it already knows about .gitignore, and it cannot
 * wander into node_modules. A workspace that is not a repo simply has nothing
 * to offer here rather than being crawled.
 *
 * Paths come back repo-relative, which is what a prompt naming a file wants —
 * the agent resolves them against its own working directory, so nothing here
 * has to know whether that directory lives on the host or inside WSL. */
const FILES_MAX = 4000;
const FILES_TTL_MS = 30000;
const cache = new Map(); // workspace id -> { at, files }

async function listFiles(ws) {
  const hit = cache.get(ws.id);
  if (hit && Date.now() - hit.at < FILES_TTL_MS) return hit.files;
  const script = wsPrelude(ws)
    + `cd "$p" 2>/dev/null || exit 9; git -c core.quotepath=off ls-files --cached --others --exclude-standard 2>/dev/null | head -n ${FILES_MAX}`;
  const out = await exec(script, 15000);
  const files = String(out || '').split('\n').map((l) => l.trim()).filter(Boolean);
  cache.set(ws.id, { at: Date.now(), files });
  return files;
}

/* A screenshot (or any image) on the clipboard, written where the agent can
 * read it. Kept in the user-data dir rather than the workspace: it is not the
 * user's source, and a screenshot pasted into a prompt should not turn up in
 * their next `git status`. The path returned is the one the *agent* needs —
 * on Windows that is the WSL form. */
const IMAGE_DIR = () => path.join(app.getPath('userData'), 'pasted');
const IMAGE_MAX_BYTES = 12 * 1024 * 1024;

// each paste clears out the pastes older than this — matched by our own name
// for them, so nothing else in the folder is ever deleted
const IMAGE_KEEP_MS = 30 * 24 * 60 * 60 * 1000;
const IMAGE_NAME_RE = /^paste-[0-9a-z]+-[0-9a-z]{0,4}\.png$/;

function dropOldImages() {
  for (const name of fs.readdirSync(IMAGE_DIR())) {
    if (!IMAGE_NAME_RE.test(name)) continue;
    const file = path.join(IMAGE_DIR(), name);
    try { if (Date.now() - fs.statSync(file).mtimeMs > IMAGE_KEEP_MS) fs.unlinkSync(file); } catch { /* next paste */ }
  }
}

function saveClipboardImage() {
  const img = clipboard.readImage();
  if (!img || img.isEmpty()) return { ok: false, reason: 'no image' };
  const buf = img.toPNG();
  if (!buf.length) return { ok: false, reason: 'empty image' };
  if (buf.length > IMAGE_MAX_BYTES) return { ok: false, reason: 'image is too large' };
  try {
    fs.mkdirSync(IMAGE_DIR(), { recursive: true });
    dropOldImages();
    const name = `paste-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}.png`;
    const file = path.join(IMAGE_DIR(), name);
    fs.writeFileSync(file, buf);
    const shell = toShellPath(file);
    if (!shell) return { ok: false, reason: 'cannot reach that path from the agent' };
    return { ok: true, path: shell };
  } catch (err) {
    return { ok: false, reason: err.message };
  }
}

module.exports = { listFiles, saveClipboardImage };

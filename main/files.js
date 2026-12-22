/* The file explorer's disk access: list a folder, read a file, write it back,
 * create a file or folder — all inside one workspace folder and nowhere else.
 *
 * Workspace paths are host paths, so this is plain `fs` on both platforms.
 * The one shell call is `git check-ignore`, which is what hides what the
 * repo's .gitignore hides; a workspace that is not a repo hides only `.git`.
 *
 * Every path arrives workspace-relative from the renderer and goes through
 * `inside()`, which resolves symlinks before comparing — a link inside the
 * workspace pointing out of it is refused like `../` is. */

const fs = require('fs');
const path = require('path');
const { exec, shQuote } = require('./platform');
const { wsPrelude } = require('./git');

const MAX_BYTES = 1024 * 1024; // a textarea holding more is no editor
const SNIFF_BYTES = 8000; // a NUL in here means binary, as git decides it

/* Absolute path of `rel` under `root`, or a thrown Error. A path that does
 * not exist yet (a file being created) is checked through its nearest
 * existing parent. */
function inside(root, rel) {
  const realRoot = fs.realpathSync(root);
  const abs = path.resolve(realRoot, String(rel || ''));
  let probe = abs;
  while (!fs.existsSync(probe)) probe = path.dirname(probe);
  const real = path.join(fs.realpathSync(probe), path.relative(probe, abs));
  if (real !== realRoot && !real.startsWith(realRoot + path.sep)) {
    throw new Error('outside the workspace folder');
  }
  return real;
}

/* What the repo ignores among one folder's entries. null = git could not be
 * asked (the caller says so); an empty set = nothing ignored, or not a repo.
 * check-ignore exits 1 when nothing matches, which is an answer, not a
 * failure — hence the `-le 1`. */
async function ignoredIn(ws, rel) {
  const relPosix = String(rel || '').split(path.sep).join('/');
  const script = wsPrelude(ws)
    + 'cd "$p" 2>/dev/null || exit 9; '
    + (relPosix ? `cd -- ${shQuote(relPosix)} 2>/dev/null || exit 9; ` : '')
    + 'git rev-parse --git-dir >/dev/null 2>&1 || exit 0; '
    + 'ls -A | git -c core.quotepath=off check-ignore --stdin; rc=$?; [ "$rc" -le 1 ]';
  const out = await exec(script, 15000);
  if (out == null) return null;
  return new Set(out.split('\n').map((l) => l.trim()).filter(Boolean));
}

/* One folder's entries, folders first, each alphabetical. */
async function list(ws, rel) {
  const dir = inside(ws.path, rel);
  const dirents = fs.readdirSync(dir, { withFileTypes: true });
  const ignored = await ignoredIn(ws, rel);
  const entries = dirents
    .filter((d) => d.name !== '.git' && !(ignored && ignored.has(d.name)))
    .map((d) => {
      let isDir = d.isDirectory();
      // a symlink lists as what it points at; one that dangles lists as a file
      if (d.isSymbolicLink()) { try { isDir = fs.statSync(path.join(dir, d.name)).isDirectory(); } catch { /* dangling */ } }
      return { name: d.name, dir: isDir };
    })
    .sort((a, b) => (a.dir !== b.dir ? (a.dir ? -1 : 1) : a.name.localeCompare(b.name)));
  return ignored ? { ok: true, entries } : { ok: true, entries, warning: '.gitignore could not be applied (git did not answer)' };
}

function read(root, rel) {
  const file = inside(root, rel);
  const st = fs.statSync(file);
  if (!st.isFile()) return { ok: false, reason: 'not a file' };
  if (st.size > MAX_BYTES) return { ok: false, reason: `too large to edit here (${Math.round(st.size / 1024)} KB)` };
  const buf = fs.readFileSync(file);
  if (buf.subarray(0, SNIFF_BYTES).includes(0)) return { ok: false, reason: 'binary file' };
  return { ok: true, text: buf.toString('utf8'), mtimeMs: st.mtimeMs };
}

/* Writes only over the version the editor opened: an agent may have changed
 * the file since, and that is refused unless `force` says overwrite it. */
function write(root, rel, text, mtimeMs, force) {
  const file = inside(root, rel);
  if (!force) {
    let now = null;
    try { now = fs.statSync(file).mtimeMs; } catch { /* deleted since it was opened */ }
    if (now == null) return { ok: false, reason: 'deleted' };
    if (now !== mtimeMs) return { ok: false, reason: 'changed' };
  }
  fs.writeFileSync(file, String(text));
  return { ok: true, mtimeMs: fs.statSync(file).mtimeMs };
}

/* A new empty file or folder named `name` in the folder `dirRel`. One name,
 * not a path — nesting is done by creating into the folder. */
function create(root, dirRel, name, kind) {
  const clean = String(name || '').trim();
  if (!clean || clean === '.' || clean === '..' || /[\\/]/.test(clean)) {
    return { ok: false, reason: 'a plain name, without / or \\' };
  }
  const target = inside(root, path.join(String(dirRel || ''), clean));
  if (fs.existsSync(target)) return { ok: false, reason: `${clean} already exists` };
  if (kind === 'dir') fs.mkdirSync(target);
  else fs.writeFileSync(target, '', { flag: 'wx' });
  // the renderer keys its tree by '/'-joined paths on every platform
  return { ok: true, rel: path.relative(fs.realpathSync(root), target).split(path.sep).join('/') };
}

module.exports = { inside, list, read, write, create, MAX_BYTES };

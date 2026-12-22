const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn, execFileSync } = require('child_process');
const { URL } = require('url');
const { IS_WIN } = require('../platform');
const { appendLog } = require('../log');

/* OpenCode in SwarmEye cannot open LAN sockets; the same CLI in Terminal can.
 * A python relay (scripts/lanproxy-worker.py) listens on 127.0.0.1 and fetches
 * the LAN URL. SwarmEye only rewrites baseURL to that loopback — it must not
 * own the LAN fetch. Windows skipped.
 *
 * A worker is detached and outlives the app on purpose: an opencode agent in
 * tmux survives a quit and still needs its relay. So the first ensure() of a
 * run looks at whoever holds the port. Our worker, same origin, same script
 * version — kept, no gap for the agents using it. Our worker with any other
 * command line (an older script after an update, a different origin) —
 * replaced. Anything else — logged, and the URL is left unproxied rather than
 * pointed at a stranger. The version rides the worker's own argv, so `ps`
 * says all of this without a pidfile to go stale. */

const PYTHON = '/usr/bin/python3';
const started = new Set();

function workerPath() {
  return path.join(__dirname, '..', '..', 'scripts', 'lanproxy-worker.py')
    .replace('app.asar', 'app.asar.unpacked');
}

function needsProxy(baseUrl) {
  if (IS_WIN || !fs.existsSync(PYTHON) || !fs.existsSync(workerPath())) return false;
  try {
    const u = new URL(baseUrl);
    const host = u.hostname.toLowerCase();
    return host !== 'localhost' && host !== '127.0.0.1' && host !== '[::1]'; // URL keeps IPv6 brackets
  } catch {
    return false;
  }
}

function portFor(origin) {
  let h = 2166136261;
  for (let i = 0; i < origin.length; i++) {
    h ^= origin.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return 18000 + ((h >>> 0) % 2000);
}

function rewrite(baseUrl, port) {
  const u = new URL(baseUrl);
  return 'http://127.0.0.1:' + port + (u.pathname || '') + (u.search || '');
}

function workerVersion() {
  return crypto.createHash('sha1').update(fs.readFileSync(workerPath())).digest('hex').slice(0, 8);
}

/* pid and command line of whatever listens on the port, or null when nothing
 * does. lsof exits 1 for "nothing found", which is the common case. */
function holderOf(port) {
  let pid;
  try {
    pid = execFileSync('/usr/sbin/lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'],
      { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] }).trim().split('\n')[0];
  } catch (err) {
    if (err.status === 1) return null;
    throw err;
  }
  if (!/^\d+$/.test(pid || '')) return null;
  const command = execFileSync('/bin/ps', ['-p', pid, '-o', 'command='],
    { encoding: 'utf8', timeout: 3000 }).trim();
  return { pid: Number(pid), command };
}

/* 'keep' — the right worker already holds the port. 'spawn' — the port is
 * free, or was just freed (the new worker's bind retry waits out the old one's
 * exit). 'refuse' — someone else's port. */
function claim(origin, port, args) {
  const holder = holderOf(port);
  if (!holder) return 'spawn';
  if (holder.command.endsWith(args.join(' '))) return 'keep';
  if (holder.command.includes('lanproxy-worker.py')) {
    process.kill(holder.pid, 'SIGTERM');
    appendLog(`[lanproxy] replaced worker ${holder.pid} on :${port} (${holder.command})`);
    return 'spawn';
  }
  appendLog(`[lanproxy] :${port} is held by another program (${holder.command}) — ${origin} left unproxied`);
  return 'refuse';
}

function startWorker(origin, port) {
  const key = origin + ':' + port;
  if (started.has(key)) return true;
  const args = [workerPath(), origin, String(port), workerVersion()];
  let verdict;
  try {
    verdict = claim(origin, port, args);
  } catch (err) {
    appendLog(`[lanproxy] could not inspect :${port}: ${err.message}`);
    return false;
  }
  if (verdict === 'refuse') return false;
  started.add(key);
  if (verdict === 'keep') return true;

  const { app } = require('electron');
  const errFd = fs.openSync(path.join(app.getPath('userData'), 'lanproxy.log'), 'a');
  const child = spawn(PYTHON, args, { stdio: ['ignore', 'ignore', errFd], detached: true });
  fs.closeSync(errFd);
  child.on('error', (err) => {
    started.delete(key);
    appendLog(`[lanproxy] could not start worker for ${origin}: ${err.message}`);
  });
  child.on('exit', (code, signal) => {
    started.delete(key);
    appendLog(`[lanproxy] worker for ${origin} on :${port} exited (${signal || code}) — see lanproxy.log`);
  });
  child.unref();
  return true;
}

function ensure(baseUrl) {
  const raw = String(baseUrl || '');
  if (!needsProxy(raw)) return raw;
  let origin;
  try { origin = new URL(raw).origin; } catch { return raw; }
  const port = portFor(origin);
  return startWorker(origin, port) ? rewrite(raw, port) : raw;
}

module.exports = { ensure, portFor, rewrite, needsProxy };

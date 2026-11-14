/* IPC: files — the file explorer dock's list / read / write / create.
 *
 * Addressed like every workspace channel: by workspace id plus a path
 * relative to that workspace's folder. main/files.js fences each path inside
 * the folder; a refusal or an fs error comes back as { ok: false, reason }
 * for the dock to show, never as a silent empty result. */

const { ipcMain } = require('electron');
const config = require('../config');
const files = require('../files');

async function withWorkspace(workspaceId, fn) {
  const ws = config.load().workspaces.find((w) => w.id === workspaceId);
  if (!ws) return { ok: false, reason: 'no such workspace' };
  try {
    return await fn(ws);
  } catch (err) {
    return { ok: false, reason: err.code === 'ENOENT' ? 'no longer there' : err.message };
  }
}

module.exports = function register() {
  ipcMain.handle('files:list', (e, { workspaceId, rel }) =>
    withWorkspace(workspaceId, (ws) => files.list(ws, rel)));

  ipcMain.handle('files:read', (e, { workspaceId, rel }) =>
    withWorkspace(workspaceId, (ws) => files.read(ws.path, rel)));

  ipcMain.handle('files:write', (e, { workspaceId, rel, text, mtimeMs, force }) =>
    withWorkspace(workspaceId, (ws) => files.write(ws.path, rel, text, mtimeMs, force)));

  ipcMain.handle('files:create', (e, { workspaceId, dirRel, name, kind }) =>
    withWorkspace(workspaceId, (ws) => files.create(ws.path, dirRel, name, kind)));
};

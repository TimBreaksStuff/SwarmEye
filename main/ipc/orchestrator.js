/* IPC: the orchestrator's plan file — how a lead agent hands work back. */

const { ipcMain } = require('electron');
const config = require('../config');
const orchestrator = require('../orchestrator');
const worktree = require('../worktree');

module.exports = function register(deps) {
  const { sendToWin } = deps;

  /* The lead agent's plan file (main/orchestrator.js). A lead is an ordinary
   * agent in a pane, so it hands work back the only way an agent always can:
   * by writing a file. Watching starts when the renderer launches one and
   * stops when its pane goes, and each wave is consumed off disk as it is
   * read — so a second wave means the lead wrote the file a second time.
   * The path is resolved here from the workspace id, so the renderer never
   * names a file. */
  ipcMain.handle('orchestrator:watch', (e, { sessionId, workspaceId }) => {
    const ws = config.load().workspaces.find((w) => w.id === workspaceId);
    if (!ws) return { ok: false, reason: 'no-workspace' };
    const id = String(sessionId || '');
    if (!id) return { ok: false, reason: 'no-session' };
    /* The lead writes `.swarmeye/plan.json` in the folder it is running in,
     * which with worktrees on is its own tree and not the workspace — watch
     * the wrong one and every wave is missed in silence. */
    const wt = worktree.get(id);
    const ok = orchestrator.watch(id, (wt && wt.path) || ws.path, (wave) => sendToWin('orchestrator:plan', { sessionId: id, ...wave }));
    return ok ? { ok: true } : { ok: false, reason: 'cannot-watch' };
  });

  ipcMain.handle('orchestrator:unwatch', (e, { sessionId }) => {
    orchestrator.unwatch(String(sessionId || ''));
    return { ok: true };
  });
};

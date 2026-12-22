/* renderer/features/telegram/remote.js — the renderer's half of the chat's
 * /new (main/telegram/commands.js).
 *
 * Main picks the workspace and carries the prompt; starting the agent is
 * startPrompted's, so the agent cap and the prompt injection apply exactly as
 * they do to an orchestrator worker. What came of it goes back to main as the
 * new pane's session id, or the reason there is none. The pane stays open
 * after its first turn — the phone keeps talking to it. */

import { startPrompted } from '../addagent/launch.js';

window.swarm.onTelegramSpawn(async ({ reqId, workspaceId, text }) => {
  let res;
  try {
    const out = await startPrompted({ workspaceId, text, model: localStorage.getItem('swarmeye.defaultModel') });
    res = out.pane ? { sessionId: out.pane.session.id } : { reason: out.reason };
  } catch (err) {
    res = { reason: String((err && err.message) || err) };
  }
  window.swarm.telegramSpawned({ reqId, ...res });
});

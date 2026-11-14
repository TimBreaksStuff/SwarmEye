/* renderer/features/telegram/remote.js — the renderer's half of the chat's
 * /new (main/telegram/commands.js).
 *
 * Main picks the workspace and carries the prompt; starting the agent is the
 * scheduler's, exactly as a board task started with ▶ — so the board, the
 * agent cap and the prompt injection all apply. What came of it goes back to
 * main as the new pane's session id, or the reason there is none. */

import { createTask } from '../scheduler/scheduler.js';

window.swarm.onTelegramSpawn(async ({ reqId, workspaceId, text }) => {
  let res;
  try {
    const model = localStorage.getItem('swarmeye.defaultModel');
    const task = await createTask({
      text,
      workspaceId,
      mode: 'now',
      // the same Options defaults the coordinator and the orchestrator use
      startMode: localStorage.getItem('swarmeye.defaultStartMode') || 'default',
      model: model && model !== 'default' ? model : undefined,
      priority: 'medium',
      // the phone keeps talking to this agent after its first turn — the
      // board's default would close the pane under the next reply
      closeOnComplete: false,
    });
    res = !task ? { reason: 'failed' } : task.paneId ? { sessionId: task.paneId } : { reason: 'pending' };
  } catch (err) {
    res = { reason: String((err && err.message) || err) };
  }
  window.swarm.telegramSpawned({ reqId, ...res });
});

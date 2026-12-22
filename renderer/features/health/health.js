/* renderer/features/health/health.js — the banner that says the agent shell
 * (WSL) is unreachable, and the button that reconnects every detached agent.
 * app.js hands over the state and syncChrome in init(). */

import { toast } from '../../lib/toast.js';
import { reattachPane } from '../pane/lifecycle.js';

let ctx = null; // { state, syncChrome }
const healthBanner = document.getElementById('health-banner');
const reattachAllBtn = document.getElementById('reattach-all');

/* shown while any pane has lost its attach client */
export function syncReattachButton() {
  reattachAllBtn.hidden = ![...ctx.state.panes.values()].some((p) => p.detached);
}

export function init(context) {
  ctx = context;
  window.swarm.onHealthUpdate(({ wsl }) => {
    healthBanner.hidden = wsl !== false;
  });
  reattachAllBtn.addEventListener('click', async () => {
    const detached = [...ctx.state.panes.values()].filter((p) => p.detached);
    let ok = 0;
    for (const pane of detached) {
      if (await reattachPane(pane)) ok += 1;
    }
    toast(`reconnected ${ok} of ${detached.length} agent${detached.length > 1 ? 's' : ''}`);
    ctx.syncChrome();
  });
}

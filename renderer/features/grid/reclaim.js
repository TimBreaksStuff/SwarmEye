/* renderer/features/grid/reclaim.js — give back what panes nobody can see
 * are holding. app.js hands over the state and the grid in init(). */

import { Pane } from '../pane/index.js';

let ctx = null; // { state, grid }
export function init(context) { ctx = context; }

/* ---- renderer reclaim for workspaces nobody is looking at ----
 * Agents in other workspaces keep running, and each pane holds a WebGL
 * context for its terminal. Chromium caps a page at ~16 of those, so a busy
 * swarm across a few workspaces walks into contexts being killed under the
 * running app. A pane that has been off screen for a minute gives its context
 * back (xterm falls back to the DOM renderer — nothing is lost but GPU
 * acceleration nobody can see) and takes it again the moment it's shown. */
const RENDERER_RECLAIM_MS = 60000;
const reclaimTimers = new Map(); // sessionId -> pending drop

export function syncRendererReclaim() {
  const visible = new Set(ctx.grid.panes.map((p) => p.session.id));
  for (const [id, pane] of ctx.state.panes) {
    // the pane's own half of "nobody is looking at this": it skips the header
    // chips of a scan while off screen, and catches them up on the way back
    pane.setOnScreen(visible.has(id));
    const timer = reclaimTimers.get(id);
    if (visible.has(id)) {
      if (timer) { clearTimeout(timer); reclaimTimers.delete(id); }
    } else if (!timer && !pane.rendererDropped) {
      reclaimTimers.set(id, setTimeout(() => {
        reclaimTimers.delete(id);
        const p = ctx.state.panes.get(id);
        if (p && !ctx.grid.panes.includes(p)) p.dropRenderer();
      }, RENDERER_RECLAIM_MS));
    }
  }
  // panes closed while their drop was pending
  for (const [id, timer] of reclaimTimers) {
    if (!ctx.state.panes.has(id)) { clearTimeout(timer); reclaimTimers.delete(id); }
  }
  // ...and the other half: a single workspace can hold more panes than the
  // page has WebGL contexts, which the reclaim above never sees
  Pane.applyRendererBudget(ctx.grid.panes);
  /* main batches a session's pty output before it crosses IPC; the ones
   * behind the grid get the slow batch (see queuePtyData). Pushed from here
   * because this is the one place that knows which panes are on screen. */
  window.swarm.setVisibleSessions([...visible]);
}

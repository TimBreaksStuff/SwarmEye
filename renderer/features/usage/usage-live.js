/* renderer/features/usage/usage-live.js — the Anthropic usage snapshot as it
 * arrives: drawn into the rail and checked for a threshold crossing. Main
 * pushes one on its own poll; clicking the number or the gauges asks for one
 * now. */

import { toast } from '../../lib/toast.js';
import { renderUsage } from './usage-view.js';
import { check as checkUsageWarnings } from './usage-warnings.js';

function apply(snapshot) {
  renderUsage(snapshot);
  checkUsageWarnings(snapshot, toast);
}

export function init() {
  window.swarm.onUsageUpdate(apply);
  // the number and the gauges are two elements showing one thing — clicking
  // either refreshes it
  for (const id of ['usage', 'usage-gauges']) {
    document.getElementById(id).addEventListener('click', async () => apply(await window.swarm.refreshUsage()));
  }
}

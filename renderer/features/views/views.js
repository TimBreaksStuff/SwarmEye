/* renderer/features/views/views.js — which full view is showing: the agent
 * grid, the Skills screen or the Options view. Every "back to the grid" call
 * site goes through showGrid; app.js hands over the grid in init(). */

import { Skills } from '../skills/skills.js';
import { registerEscapable } from '../../lib/escape.js';

let ctx = null; // { grid, gridWrapEl }
export const skillsEl = document.getElementById('skills-view');
const settingsEl = document.getElementById('kbd-pop');
registerEscapable({ rank: 10, el: () => skillsEl, close: () => toggleSkills(false) });
registerEscapable({ rank: 11, el: () => settingsEl, close: () => toggleSettings(false) });

/* one full view at a time in the grid's slot — like switching workspaces, not
 * a modal floating above it. `view` is the one to show, or null for the grid. */
function showView(view) {
  skillsEl.hidden = view !== skillsEl;
  settingsEl.hidden = view !== settingsEl;
  ctx.gridWrapEl.hidden = !!view;
  for (const [id, el] of [['skills-btn', skillsEl], ['kbd-help', settingsEl]]) {
    const btn = document.getElementById(id);
    btn.classList.toggle('active', view === el);
    btn.setAttribute('aria-pressed', String(view === el));
  }
  // the breadcrumb's last item names the open view (features/rail/iconrail.css),
  // and "current page" moves from the workspace to it
  const crumbs = document.getElementById('crumbs-path');
  const viewCrumb = crumbs.querySelector('.crumb-view-name');
  const inSkills = view === skillsEl;
  crumbs.classList.toggle('in-view', !!view);
  viewCrumb.textContent = inSkills ? 'Skills' : view ? 'Settings' : '';
  if (view) viewCrumb.setAttribute('aria-current', 'page'); else viewCrumb.removeAttribute('aria-current');
  if (view) crumbs.querySelector('.crumb-current').removeAttribute('aria-current');
  else crumbs.querySelector('.crumb-current').setAttribute('aria-current', 'page');
  if (inSkills) Skills.refresh();
  // terminals sat behind a hidden container — refit in case anything resized
  // while the view was up (same safety net as syncGrid())
  if (!view) requestAnimationFrame(() => ctx.grid.panes.forEach((p) => p.refit()));
}

export function toggleSkills(show) {
  showView(show ? skillsEl : null);
}

export function toggleSettings(show) {
  showView(show ? settingsEl : null);
}

/* a workspace pill, a notification, Escape, the overview: "show me the grid" */
export function showGrid() {
  if (!skillsEl.hidden || !settingsEl.hidden) showView(null);
}

export function init(context) {
  ctx = context;
  document.getElementById('skills-btn').addEventListener('click', () => toggleSkills(skillsEl.hidden));
  document.getElementById('skills-close-btn').addEventListener('click', () => toggleSkills(false));
  document.getElementById('kbd-help').addEventListener('click', () => toggleSettings(settingsEl.hidden));
  document.getElementById('options-close-btn').addEventListener('click', () => toggleSettings(false));
}

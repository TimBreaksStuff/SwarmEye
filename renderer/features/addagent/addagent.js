/* The + Agent button's menu: which kind of agent to start.
 *
 * Two plain agents lead it — that choice is the provider, the Anthropic
 * subscription or a model picked from a catalog (OpenRouter, the user's own
 * endpoint, or both in the one picker) — and the role presets below are
 * flavours of the first one. The last entry starts no agent directly: the
 * orchestrator starts a lead agent that delegates to workers.
 *
 * The role list comes from main once (main/roles.js owns the prompts and the
 * model tier each job is worth) and is shared with the orchestrator card, which
 * offers the same roles for their workers.
 *
 * Owns no app state: the workspace lookup, the launcher and the toast arrive
 * in `init`. */

import { dismissPop, elt, placePop } from '../../lib/dom.js';
import * as Catalog from '../models/catalog.js';
import { openModelMenu } from '../models/model-menu.js';

import { open as openOrchestratorCard } from '../orchestrator/card.js';

let ctx = null;
let roles = []; // [{key, label, model, blurb}] — from main, once

/* one line icon per row, in the chrome's 24-box 1.6-stroke set. Only this
 * menu draws them, so they live here rather than in lib/icons.js. */
const ROW_ICONS = {
  plain: '<path d="M12 5v14M5 12h14"/>',
  upstream: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.4 2.3 3.6 5.1 3.6 8.5s-1.2 6.2-3.6 8.5c-2.4-2.3-3.6-5.1-3.6-8.5s1.2-6.2 3.6-8.5Z"/>',
  builder: '<path d="m14.5 5.5 4 4L9 19H5v-4l9.5-9.5Z"/><path d="m12.5 7.5 4 4"/>',
  reviewer: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.4-4.4"/><path d="m8.5 11 1.8 1.8 3.2-3.4"/>',
  scout: '<circle cx="12" cy="12" r="8.5"/><path d="m15.5 8.5-2 5-5 2 2-5 5-2Z"/>',
  planner: '<path d="M9 6.5h11M9 12h11M9 17.5h11"/><path d="M4 6.5h.01M4 12h.01M4 17.5h.01" stroke-width="2.4"/>',
  orchestrator: '<circle cx="12" cy="5.5" r="2.2"/><circle cx="5.5" cy="18" r="2.2"/><circle cx="18.5" cy="18" r="2.2"/><path d="M12 7.7v4.3M12 12l-5 4.3M12 12l5 4.3"/>',
};
const rowIcon = (name) => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" '
  + 'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ROW_ICONS[name] || ROW_ICONS.plain) + '</svg>';
// "sonnet" → "Sonnet", for the model pill on a role row
const tierName = (m) => (m ? m[0].toUpperCase() + m.slice(1) : '');
let menuEl = null;
let undismiss = null; // dismissPop's teardown, live while the menu is up

const btnEl = document.getElementById('add-agent');

function close() {
  if (!menuEl) return;
  menuEl.remove();
  menuEl = null;
  undismiss();
  undismiss = null;
}

/* The lead agent takes an agent slot itself — but the cap is checked where
 * every other launch checks it (session:create), so this only needs the
 * workspace its swarm will work in. */
async function openOrchestrator() {
  const ws = await ctx.selectedWorkspace();
  if (!ws) return;
  openOrchestratorCard({ workspaceId: ws.id, workspaceName: ws.name, roles });
}

function build() {
  const menu = document.createElement('div');
  // its own class as well: the rows sit indented under their section labels,
  // which the branch and scope menus using .branch-menu must not pick up
  menu.className = 'branch-menu agent-kind-menu';
  const entries = [{ label: 'Provider', section: true },
    { label: 'Anthropic Subscription', strong: true, icon: 'plain', sub: 'Plain agent on your default model' }];
  // one row per non-Claude upstream that has models, each opening the model
  // picker narrowed to that upstream. Labelled by who is billed, as the launch
  // card's Provider field is; an upstream with nothing installed has no row.
  const upstreams = [
    ['openrouter', 'OpenRouter', Catalog.models('openrouter')],
    ['openai', 'OpenAI', Catalog.models('openai')],
    ['codex', 'ChatGPT Subscription', Catalog.models('codex')],
    ['grok', 'SuperGrok / X Premium', Catalog.models('grok')],
    ['kiro', 'Kiro (AWS)', Catalog.models('kiro')],
    ['cursor', 'Cursor', Catalog.models('cursor')],
    ['local', 'Local endpoint', Catalog.models('local')],
  ];
  for (const [key, label, models] of upstreams) {
    if (!models.length) continue;
    entries.push({
      label,
      upstream: key,
      strong: true,
      icon: 'upstream',
      sub: `Plain agent on one of its ${models.length} model${models.length === 1 ? '' : 's'}`,
    });
  }
  entries.push({ divider: true });
  entries.push({ label: 'Roles', section: true });
  for (const r of roles) {
    entries.push({ label: r.label, role: r.key, icon: r.key, sub: r.blurb, pill: tierName(r.model) || 'default' });
  }
  entries.push({ label: 'Orchestrator', orchestrate: true, icon: 'orchestrator', sub: 'One lead plans, a crew of workers builds' });
  for (const { label, role, icon, sub, pill, orchestrate, upstream, strong, divider, section } of entries) {
    if (divider) {
      menu.appendChild(Object.assign(document.createElement('div'), { className: 'branch-menu-divider' }));
      continue;
    }
    if (section) {
      menu.appendChild(Object.assign(document.createElement('div'), { className: 'branch-menu-label', textContent: label }));
      continue;
    }
    // what each row starts is written on it — name, one line, model — rather
    // than left to a hover tooltip
    const row = elt('button', 'branch-item ak-row' + (strong ? ' branch-item-strong' : ''));
    const ic = elt('span', 'ak-icon');
    ic.innerHTML = rowIcon(icon);
    const main = elt('span', 'ak-main');
    main.append(elt('span', 'ak-name', label), elt('span', 'ak-sub', sub));
    row.append(ic, main);
    if (pill) row.append(elt('span', 'ak-model', pill));
    row.addEventListener('click', () => {
      close();
      if (orchestrate) openOrchestrator();
      // the picked model rides the same one-launch `launch` channel the
      // empty-workspace card uses; permissions keep the Options default
      else if (upstream) openModelMenu(btnEl, (model) => ctx.addAgent({
        launch: { model, effort: 'default', focus: null, startMode: localStorage.getItem('swarmeye.defaultStartMode') || 'default' },
      }), { only: upstream });
      else ctx.addAgent({ role, claudeOnly: true });
    });
    menu.appendChild(row);
  }
  return menu;
}

export function init(context) {
  ctx = context;
  window.swarm.listRoles().then((list) => { roles = list || []; });

  btnEl.addEventListener('click', () => {
    if (menuEl) { close(); return; }
    const menu = build();
    document.body.appendChild(menu);
    placePop(menu, btnEl);
    menuEl = menu;
    undismiss = dismissPop(menu, close, { keep: [btnEl] });
  });
}

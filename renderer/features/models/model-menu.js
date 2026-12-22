/* renderer/features/models/model-menu.js — the model picker: a filterable
 * list of every installed catalog under an anchor button, with the harness
 * toggle above it. The + Agent menu, the pane's model chip and the launch
 * card's harness selects all come through here.
 */

import { dismissPop, elt, placePop } from '../../lib/dom.js';
import * as Catalog from './catalog.js';
import { spelling, withHarness } from './grammar.js';

/* Which CLI a catalog pick launches. All three talk to the same OpenRouter
 * model; they differ in what wraps it — see agent/README.md. The choice
 * is a per-user habit, so it is remembered, and it lives here rather than in
 * app.js/pane.js so that every caller of openModelMenu inherits it without
 * knowing the prefixes exist.
 *
 * The Options select stays clean-only (install() pushes 'oc:' alone)
 * because a flat <select> of the whole catalog times three harnesses is
 * unreadable — the orchestrator card picks its harness in a select of its own
 * beside the model and rewrites the prefix on launch. */
export const HARNESSES = [
  ['oc:', 'clean', 'Our own minimal CLI — four tools, no Claude Code'],
  ['opencode:', 'opencode', 'opencode.ai — its own TUI, tools and permissions'],
  ['pi:', 'pi', 'pi.dev — minimal TUI, and always auto: it gates nothing by design'],
];
export function harnessPrefix() {
  const want = localStorage.getItem('swarmeye.orHarness');
  return HARNESSES.some(([p]) => p === want) ? want : 'oc:';
}
export function setHarnessPrefix(p) {
  if (HARNESSES.some(([x]) => x === p)) localStorage.setItem('swarmeye.orHarness', p);
}

/* The harness rows for a subscription upstream ('codex' | 'grok'): the same
 * three slots as HARNESSES, with the 'oc:' one naming that subscription's
 * own CLI instead of the clean agent — the clean agent authenticates with an
 * API key, and a subscription has none to give. opencode and pi reach the
 * subscription on logins of their own, which SwarmEye cannot see: a missing
 * one is that CLI's sign-in screen in the pane, never a silent fallback. */
export function subHarnesses(kind) {
  const codex = kind === 'codex';
  const sub = codex ? 'ChatGPT' : 'X';
  return [
    codex
      ? ['oc:', 'codex', 'The Codex CLI itself, on your ChatGPT subscription']
      : ['oc:', 'grok', 'The Grok CLI itself, on your X subscription'],
    ['opencode:', 'opencode', `opencode on your ${sub} subscription — needs its own login: \`opencode auth login\``],
    ['pi:', 'pi', `pi on your ${sub} subscription — needs its own login: /login inside pi. Always auto: it gates nothing by design`],
  ];
}

/* The harness toggle that sits above the filter: which CLI the model picked
 * below will run in. Three buttons rather than a select — it is a one-click
 * choice made right before picking a model, and the whole row is narrower
 * than the slugs underneath it.
 *
 * `kind` ('codex' | 'grok') swaps the first slot for that subscription's own
 * CLI (subHarnesses). The stored habit is the same one either way: the 'oc:'
 * slot means "this upstream's own agent", which is the clean one on
 * OpenRouter and Codex or Grok on a subscription. */
function harnessRow(kind) {
  const row = document.createElement('div');
  row.className = 'or-harness-row';
  const sync = () => {
    const active = harnessPrefix();
    for (const b of row.children) b.classList.toggle('on', b.dataset.prefix === active);
  };
  for (const [prefix, label, tip] of (kind ? subHarnesses(kind) : HARNESSES)) {
    const b = elt('button', 'or-harness');
    b.dataset.prefix = prefix;
    b.textContent = label;
    b.dataset.tip = tip;
    b.addEventListener('click', () => { setHarnessPrefix(prefix); sync(); });
    row.appendChild(b);
  }
  sync();
  return row;
}

let menuEl = null;
let menuUndismiss = null; // dismissPop's teardown, live while the menu is up
export function closeModelMenu() {
  if (!menuEl) return;
  menuEl.remove();
  menuEl = null;
  menuUndismiss();
  menuUndismiss = null;
}

/* The + Agent menu's model picker: a filterable catalog list under the
 * anchor button. onPick gets the row's value — 'or:<slug>' for a catalog
 * model, or whatever `extra` supplied — and the caller decides what a pick
 * means (app.js spawns an agent with it, a pane restarts onto it). Same
 * .branch-menu chrome as the menu that opened it.
 *
 * `extra` is an optional [[value, label], …] listed above the catalog and
 * filtered with it, so a caller that can offer more than OpenRouter (the
 * pane chip, which also offers the Claude tiers) needs no second menu. */
/* `only` ('openrouter' | 'openai' | 'codex' | 'grok' | 'kiro' | 'cursor' | 'local')
 * narrows the
 * list to one upstream — the + Agent menu's per-provider rows — and drops
 * the harness toggle where it does not apply (only OpenRouter and local rows
 * have a CLI to choose). Omitted, every installed upstream is listed. */
export function openModelMenu(anchorEl, onPick, { extra = [], only = null } = {}) {
  closeModelMenu();
  const menu = document.createElement('div');
  menu.className = 'branch-menu or-model-menu';
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'branch-new-input';
  const fmtM = (v) => '$' + (v * 1e6).toFixed(2) + '/M';
  // one flat list of {value, text, tip} so the filter, the rendering and the
  // pick have a single shape whatever the row came from. A catalog row
  // carries its slug instead of a value: which harness that becomes is read
  // at click time, so switching the toggle needs no re-render.
  // the label already names the provider ("Anthropic Subscription: Opus"),
  // so the tip repeats it rather than prefixing a second one
  // a local row carries its slug the same way, under the 'lm:' spelling the
  // harness toggle is applied to (withHarness keeps it local)
  const rows = extra.map(([value, label]) => ({ value, text: label, tip: label }))
    .concat(Catalog.models('local').map((m) => ({
      from: 'local',
      slug: spelling('local') + m.id,
      text: m.id,
      tip: 'Local endpoint' + (m.ctx ? ` · ${Math.round(m.ctx / 1000)}k context` : '') + ' · free',
    })))
    .concat(Catalog.models('codex').map((m) => ({
      // the harness row above decides which CLI this becomes: Codex itself,
      // or opencode/pi on their own ChatGPT login (withHarness)
      from: 'codex',
      slug: spelling('codex') + m.id,
      text: m.id,
      tip: m.label + (m.ctx ? ` · ${Math.round(m.ctx / 1000)}k context` : '')
        + ' · on your ChatGPT subscription',
    })))
    .concat(Catalog.models('grok').map((m) => ({
      // and the same one upstream over: Grok itself, or opencode/pi on
      // their own x.ai login
      from: 'grok',
      slug: spelling('grok') + m.id,
      text: m.id,
      tip: m.label + (m.ctx ? ` · ${Math.round(m.ctx / 1000)}k context` : '')
        + ' · on your X subscription',
    })))
    .concat(Catalog.models('kiro').map((m) => ({
      // one CLI only — withHarness leaves a 'kiro:' value alone
      from: 'kiro',
      slug: spelling('kiro') + m.id,
      text: m.id,
      tip: m.label + (m.ctx ? ` · ${Math.round(m.ctx / 1000)}k context` : '') + ' · on your Kiro plan',
    })))
    .concat(Catalog.models('cursor').map((m) => ({
      // one CLI only — withHarness leaves a 'cursor:' value alone
      from: 'cursor',
      slug: spelling('cursor') + m.id,
      text: m.id,
      tip: m.label + ' · on your Cursor plan',
    })))
    .concat(Catalog.models('openai').map((m) => ({
      // withHarness leaves an 'oai:' value alone — the toggle above the
      // list does not apply to a model only the clean agent can reach
      from: 'openai',
      slug: spelling('openai') + m.id,
      text: m.id,
      tip: m.label
        + (m.ctx ? ` · ${Math.round(m.ctx / 1000)}k context` : '')
        + ` · ${fmtM(m.in)} in · ${fmtM(m.out)} out`,
    })))
    .concat(Catalog.models('openrouter').map((m) => ({
      // 'oc:' is only the spelling withHarness rewrites from — the toggle
      // decides the CLI, exactly as it does for the local rows above
      from: 'openrouter',
      slug: spelling('openrouter') + m.id,
      text: m.id,
      tip: m.label
        + (m.ctx ? ` · ${Math.round(m.ctx / 1000)}k context` : '')
        + (m.in || m.out ? ` · ${fmtM(m.in)} in · ${fmtM(m.out)} out` : ' · free'),
    })))
    .filter((m) => !only || m.from === only);
  input.placeholder = `filter ${rows.length} models…`;
  // the harness row applies wherever a model has a CLI to choose: the two
  // OpenRouter-billed upstreams, and — since 3.9.0 — either subscription,
  // whose own CLI takes the clean agent's slot in it
  if (!only || only === 'openrouter' || only === 'local') menu.appendChild(harnessRow());
  else if (only === 'codex' || only === 'grok') menu.appendChild(harnessRow(only));
  menu.appendChild(input);
  const list = document.createElement('div');
  list.className = 'or-model-list';
  menu.appendChild(list);
  const fill = (q) => {
    list.textContent = '';
    const needle = q.trim().toLowerCase();
    for (const m of rows) {
      if (needle && !(m.text + ' ' + m.tip).toLowerCase().includes(needle)) continue;
      const row = elt('button', 'branch-item', m.text);
      row.dataset.tip = m.tip;
      row.addEventListener('click', () => {
        closeModelMenu();
        // a catalog row is a slug in one of the two upstream spellings; the
        // toggle above the list says which CLI it becomes
        onPick(m.slug ? withHarness(m.slug, harnessPrefix()) : m.value);
      });
      list.appendChild(row);
    }
    if (!list.childElementCount) {
      const none = document.createElement('div');
      none.className = 'or-model-none';
      none.textContent = 'no model matches';
      list.appendChild(none);
    }
  };
  fill('');
  input.addEventListener('input', () => fill(input.value));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); closeModelMenu(); }
    else if (e.key === 'Enter') {
      const first = list.querySelector('.branch-item');
      if (first) first.click();
    }
  });
  document.body.appendChild(menu);
  /* The + Agent button hugs the right window edge and the slugs are long, so
   * the clamp needs the menu's real width — hence placing it after appending.
   * A pane's model chip sits at the *bottom* of the pane, so a bottom-row
   * agent opened 60vh of catalog below the middle of the window and all of
   * it but the harness row hung off the screen: `flip` moves it above the
   * anchor the way the branch and scope menus do, and `cap` — which this
   * menu needs and those don't — limits it to the room on whichever side it
   * lands, so a chip too low for either half still shows a scrollable list. */
  placePop(menu, anchorEl, { flip: true, cap: true });
  input.focus();
  menuEl = menu;
  // Escape goes through dismissPop rather than the input's own handler: that
  // one only fires while the input has focus, and Escape after a list click
  // fell through to whatever lib/escape.js surface sat underneath
  menuUndismiss = dismissPop(menu, () => closeModelMenu(), { esc: true });
}

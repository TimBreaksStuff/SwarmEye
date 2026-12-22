/* Launcher: the launch card that fills an empty workspace — swarm size on
 * square tiles, and the four settings the agents start with. Exposes
 * window.Launcher.
 *
 * The fields open on the ⚙ Options defaults and a change is a one-off for
 * that launch: Options stays the one place a default is set, so the fields go
 * back to it the next time the card appears. They are keyed by the Options
 * storage names, so Options mirrors them in as it applies each one — except
 * Provider, which is derived from the model value rather than stored. */

/* The mode/model/effort tables come from pane-const.js, not from the Pane
 * class. One array for every picker, which is why an OpenRouter catalog
 * pushed into it shows up in all of them — and reading it off the class meant
 * importing the class, which imports openrouter.js, which imports this file. That cycle is what left `Pane` in
 * the temporal dead zone while this module built its selects. */
import { EFFORTS, MODELS, MODES } from '../pane/pane-const.js';

import { elt } from '../../lib/dom.js';
import { modHeld } from '../../lib/keys.js';
import * as Catalog from '../models/catalog.js';
import { isBare, slotOf, slugOf, spelling, upstreamOf, withHarness } from '../models/grammar.js';
import { HARNESSES, harnessPrefix, subHarnesses } from '../models/model-menu.js';
import { Scope } from '../scope/scope.js';

const LAUNCH_COUNTS = [1, 2, 4, 6, 8, 10, 12];
const LAUNCH_DEFAULT_COUNT = 4;

/* provider is derived from the model value's prefix, never stored — a
 * launch's model already says which provider it is, so Options keeps a single
 * defaultModel and the card just opens the right list */
// labelled by who pays, like the model rows themselves — the value stays
// 'claude', which is what fillModels and the launch path read
const LAUNCH_PROVIDERS = [['claude', 'Anthropic Subscription'], ['openrouter', 'OpenRouter'],
  ['openai', 'OpenAI'], ['codex', 'ChatGPT Subscription'], ['grok', 'SuperGrok / X Premium'],
  ['kiro', 'Kiro (AWS)'], ['cursor', 'Cursor'], ['local', 'Local endpoint']];
const launchClaudeModels = () => MODELS.filter(([v]) => !isBare(v));
/* the catalog rows carry the bare slug, not a finished model value: which
 * harness it becomes is read from the Harness field at launch time, so
 * switching harness never has to refill this list (openModelMenu does the
 * same) */
const launchOrModels = () =>
  Catalog.models('openrouter').map((m) => [m.id, m.id]);
/* the user's own endpoint (main/upstreams/local.js). Its rows carry bare ids too — the
 * prefix is glued on at launch, exactly as the harness prefix is for an
 * OpenRouter row, and it names a harness the same way: all three CLIs can be
 * pointed at that endpoint (withHarness). */
const launchLocalModels = () =>
  Catalog.models('local').map((m) => [m.id, m.id]);
/* OpenAI's own API (main/upstreams/openai.js). Bare ids again, but unlike the two above
 * this provider names no harness: only the clean agent talks to
 * api.openai.com, so the Harness field is hidden for it. */
const launchOpenaiModels = () =>
  Catalog.models('openai').map((m) => [m.id, m.id]);
/* the Codex CLI on the ChatGPT subscription (main/upstreams/codex.js). Bare ids again,
 * and no harness either — Codex *is* the harness. */
const launchCodexModels = () =>
  Catalog.models('codex').map((m) => [m.id, m.id]);
/* the Grok CLI on the X subscription (main/upstreams/grok.js) — the same again: bare
 * ids, and Grok *is* the harness. */
const launchGrokModels = () =>
  Catalog.models('grok').map((m) => [m.id, m.id]);
/* the Kiro CLI (main/kiro.js): bare ids, Kiro is the only harness */
const launchKiroModels = () =>
  Catalog.models('kiro').map((m) => [m.id, m.id]);
/* the Cursor CLI (main/cursor.js): likewise */
const launchCursorModels = () =>
  Catalog.models('cursor').map((m) => [m.id, m.id]);
const launchHarnesses = () =>
  HARNESSES.map(([prefix, label]) => [prefix, label]);
/* A subscription's three CLIs: its own in the clean agent's slot, then
 * opencode and pi on logins of their own (subHarnesses). */
const launchSubHarnesses = (kind) =>
  subHarnesses(kind).map(([prefix, label]) => [prefix, label]);

const HARNESS_TIP = 'Which CLI runs the model: clean is our own minimal agent, opencode and pi are their own TUIs. pi gates nothing by design — it is always auto.';
const SUB_HARNESS_TIP = (own) => `Which CLI runs the model on this subscription: ${own} is the subscription's own CLI; `
  + 'opencode and pi reach it on logins of their own (`opencode auth login`, /login inside pi). pi is always auto.';

const LAUNCH_FIELDS = [
  { key: 'provider', label: 'Provider', table: () => LAUNCH_PROVIDERS },
  // which CLI a non-Claude model runs in — hidden while Provider is Claude.
  // The tip rides the field, not the options: a native <select>'s rows can't
  // carry tooltip.js's data-tip, and pi's always-auto has to be said somewhere.
  {
    key: 'harness',
    label: 'Harness',
    tip: HARNESS_TIP,
    table: () => launchHarnesses(),
  },
  { key: 'defaultModel', label: 'Model', table: () => launchClaudeModels() },
  { key: 'defaultEffort', label: 'Effort', table: () => EFFORTS },
  // Claude Code's own /focus toggle, a checkbox in Options — a two-value
  // select here so the row reads as four of the same control
  { key: 'defaultFocus', label: 'Focus', table: () => [['off', 'off'], ['on', 'on']] },
  { key: 'defaultStartMode', label: 'Permissions', table: () => MODES },
  // which folder of the workspace these agents may edit. The list is the
  // workspace's own (renderer/features/scope/scope.js), filled in as the card comes into
  // view — an empty value is the whole workspace, i.e. no boundary at all.
  {
    key: 'scope',
    label: 'Scope',
    tip: 'Confine these agents to one area or folder: they can read the whole workspace but only edit inside it. Areas come from .swarmeye/areas.json in the repo.',
    table: () => [['', 'whole workspace']],
  },
  // where the agents start — only in the "All agents" overview, which has no
  // selected workspace to put them in (features/overview/); hidden otherwise
  { key: 'workspace', label: 'Workspace', table: () => [] },
];

export const Launcher = {
  el: null,
  headlineEl: null,
  hintEl: null,
  tiles: [], // [{n, btn}]
  selects: {}, // Options key -> <select>
  scopes: null, // Scope option value -> { label, paths }
  goEl: null,
  onLaunch: null,
  count: LAUNCH_DEFAULT_COUNT,
  free: 0,
  busy: false, // a launch run is in flight — the card stays locked until it ends
  shown: false, // last sync()'s visibility, so the fields reset on the way back in
  defaults: {
    defaultModel: 'default',
    defaultEffort: 'default',
    defaultFocus: 'off',
    defaultStartMode: 'default',
    scope: '', // never an Options default: a boundary is asked for per launch
  },

  /* host is #empty-state; headline and hint are the two lines the card
   * replaces while a workspace is selected. onLaunch(n, settings) spawns the
   * agents and resolves when the run is over. */
  init(host, headline, hint, onLaunch, openOptions) {
    this.headlineEl = headline;
    this.hintEl = hint;

    const root = elt('div', 'empty-launcher');
    root.hidden = true;
    root.appendChild(elt('div', 'empty-launcher__hex'));
    root.appendChild(elt('div', 'empty-launcher__fade'));

    const card = elt('div', 'launcher-card');
    const head = elt('div', 'launcher-card__head');
    head.appendChild(elt('span', 'launcher-card__title', 'How many agents?'));
    head.appendChild(elt('span', 'launcher-card__sub', 'Pick a swarm size to fill this workspace'));
    card.appendChild(head);

    const tiles = elt('div', 'count-tiles');
    tiles.setAttribute('role', 'radiogroup');
    tiles.setAttribute('aria-label', 'Number of agents');
    for (const n of LAUNCH_COUNTS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'count-tile';
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-checked', 'false');
      btn.dataset.count = String(n);
      btn.appendChild(elt('span', 'count-tile__n', String(n)));
      btn.addEventListener('click', () => this.select(n));
      // double-click is "this many, go" — the size the tile names, launched
      // with the fields as they stand
      btn.addEventListener('dblclick', () => { this.select(n); this.launch(); });
      btn.addEventListener('keydown', (e) => this.onTileKey(e, n));
      this.tiles.push({ n, btn });
      tiles.appendChild(btn);
    }
    card.appendChild(tiles);
    // under the tiles while any of them is over the agent cap: why, and where
    // the cap lives — a struck-through tile alone left both unsaid
    this.capEl = elt('div', 'launcher-card__cap');
    this.capEl.hidden = true;
    this.capTextEl = elt('span');
    const capLink = elt('button', 'launcher-card__cap-link', 'Change the limit in Options');
    capLink.type = 'button';
    capLink.addEventListener('click', () => openOptions());
    this.capEl.append(this.capTextEl, capLink);
    card.appendChild(this.capEl);
    card.appendChild(elt('div', 'launcher-card__rule'));

    const options = elt('div', 'launch-options');
    for (const f of LAUNCH_FIELDS) {
      const field = elt('div', 'launch-field');
      if (f.tip) field.dataset.tip = f.tip;
      field.appendChild(elt('span', 'launch-field__label', f.label));
      const sel = document.createElement('select');
      sel.className = 'launch-field__select';
      sel.setAttribute('aria-label', f.label);
      for (const [value, label] of f.table()) sel.add(new Option(label, value));
      this.selects[f.key] = sel;
      field.appendChild(sel);
      options.appendChild(field);
    }
    this.selects.provider.addEventListener('change', () => this.fillModels());
    this.selects.workspace.parentElement.hidden = true;
    this.selects.workspace.addEventListener('change', () => this.loadScope());
    card.appendChild(options);

    const foot = elt('div', 'launcher-card__foot');
    this.goEl = document.createElement('button');
    this.goEl.type = 'button';
    this.goEl.className = 'launcher-card__go';
    this.onLaunch = onLaunch;
    this.goEl.addEventListener('click', () => this.launch());
    foot.appendChild(this.goEl);
    card.appendChild(foot);

    root.appendChild(card);
    host.appendChild(root);
    this.el = root;
    this.applyDefaults();
    this.select(LAUNCH_DEFAULT_COUNT);

    // ⌘/Ctrl + a count picks that size — through modHeld itself (app.js), not
    // a restatement of it: Ctrl works on macOS like every other shortcut, and
    // the Windows key still never counts.
    window.addEventListener('keydown', (e) => {
      if (!modHeld(e) || e.shiftKey || e.altKey) return;
      if (this.busy || !this.visible()) return;
      const tile = this.tiles.find((t) => t.n === Number(e.key) && !t.btn.disabled);
      if (!tile) return;
      e.preventDefault();
      this.select(tile.n);
      tile.btn.focus();
    });
  },

  /* the one way out of the card: the Go button and a double-clicked tile both
   * come through here, so the busy lock and the disabled state are checked in
   * one place. */
  async launch() {
    if (this.busy || this.goEl.disabled) return;
    this.busy = true;
    this.el.classList.add('busy');
    try { await this.onLaunch(this.count, this.getSettings()); } finally {
      this.busy = false;
      this.el.classList.remove('busy');
    }
  },

  // hidden by its own flag, or by an ancestor (a full view is up, or panes exist)
  visible() {
    return !!this.el && !this.el.hidden && this.el.offsetParent !== null;
  },

  /* the ⚙ Options values the fields open on — mirrored in as each one is
   * applied. Only the keys handed over
   * are touched, so changing one default can't wipe a pick made in another
   * field. */
  setDefaults(partial) {
    for (const [key, value] of Object.entries(partial)) {
      const sel = this.selects[key];
      if (!sel) continue;
      const v = key === 'defaultFocus' ? (value ? 'on' : 'off') : value;
      this.defaults[key] = v;
      if (key === 'defaultModel') this.applyModel(v);
      else sel.value = v;
    }
  },

  applyDefaults() {
    for (const [key, sel] of Object.entries(this.selects)) {
      if (key === 'provider' || key === 'harness' || key === 'defaultModel' || key === 'workspace') continue;
      sel.value = this.defaults[key];
    }
    this.applyModel(this.defaults.defaultModel);
  },

  /* provider and harness both follow the model value: an OpenRouter default
   * opens the card on OpenRouter (if the catalog is there to show) and on the
   * harness its own prefix names, anything else on Claude */
  applyModel(want) {
    this.syncProviders();
    const v = String(want || '');
    const lm = (upstreamOf(v) === 'local') && launchLocalModels().length;
    const oai = !lm && (upstreamOf(v) === 'openai') && launchOpenaiModels().length;
    const cdx = !lm && !oai && (upstreamOf(v) === 'codex') && launchCodexModels().length;
    const grk = !lm && !oai && !cdx && (upstreamOf(v) === 'grok') && launchGrokModels().length;
    const kir = !lm && !oai && !cdx && !grk && (upstreamOf(v) === 'kiro') && launchKiroModels().length;
    const cur = !lm && !oai && !cdx && !grk && !kir && (upstreamOf(v) === 'cursor') && launchCursorModels().length;
    const or = !lm && !oai && !cdx && !grk && !kir && !cur && isBare(v) && launchOrModels().length;
    this.selects.provider.value = lm ? 'local' : oai ? 'openai' : cdx ? 'codex'
      : grk ? 'grok' : kir ? 'kiro' : cur ? 'cursor' : or ? 'openrouter' : 'claude';
    /* a value with no harness prefix to read opens on the habit the + Agent
     * menu remembers. The card only ever *reads* that habit — every field here
     * is a one-off for this launch, so a pick made in it must not quietly
     * change what Ctrl+N launches later. Both upstreams answer in the same
     * three prefixes: harnessPrefixOf maps a local spelling back to the CLI
     * the field offers. */
    const prefix = slotOf(v) || harnessPrefix();
    this.selects.harness.value = prefix;
    this.fillModels(or || lm || oai || cdx || grk || kir || cur ? slugOf(v) : v);
  },

  // the OpenRouter option is only offerable once a catalog exists (key saved)
  syncProviders() {
    this.selects.provider.querySelector('option[value="openrouter"]').disabled = !launchOrModels().length;
    // and the local one only once an endpoint has answered with models
    this.selects.provider.querySelector('option[value="local"]').disabled = !launchLocalModels().length;
    // and OpenAI's only once its key has fetched a model list
    this.selects.provider.querySelector('option[value="openai"]').disabled = !launchOpenaiModels().length;
    // and Codex's only once its CLI has been asked for one (Options → Connect)
    this.selects.provider.querySelector('option[value="codex"]').disabled = !launchCodexModels().length;
    // and Grok's likewise
    this.selects.provider.querySelector('option[value="grok"]').disabled = !launchGrokModels().length;
    this.selects.provider.querySelector('option[value="kiro"]').disabled = !launchKiroModels().length;
    this.selects.provider.querySelector('option[value="cursor"]').disabled = !launchCursorModels().length;
  },

  /* the Model list follows the provider: Claude's fixed tiers, or one of the
   * two catalogs (bare slugs — getSettings glues the prefix on). The Harness
   * field means something on both of those, and Effort greys out on both —
   * main drops the flag for every non-Claude model (main/upstreams/harnesses.js launchCommand). */
  fillModels(want) {
    const provider = this.selects.provider.value;
    const or = provider === 'openrouter';
    const lm = provider === 'local';
    const oai = provider === 'openai';
    const cdx = provider === 'codex';
    const grk = provider === 'grok';
    const kir = provider === 'kiro';
    const cur = provider === 'cursor';
    const sel = this.selects.defaultModel;
    sel.textContent = '';
    const table = or ? launchOrModels() : lm ? launchLocalModels()
      : oai ? launchOpenaiModels() : cdx ? launchCodexModels()
        : grk ? launchGrokModels() : kir ? launchKiroModels()
          : cur ? launchCursorModels() : launchClaudeModels();
    // every model label names who is billed ("Anthropic Subscription: Sonnet")
    // because the Options pickers mix providers in one list; here the Provider
    // field beside it already says so, and the repeat crowded the value out
    const billed = (LAUNCH_PROVIDERS.find(([v]) => v === provider) || [])[1] + ': ';
    for (const [value, label] of table) {
      sel.add(new Option(label.startsWith(billed) ? label.slice(billed.length) : label, value));
    }
    if (want != null) sel.value = want;
    if (sel.selectedIndex < 0) sel.selectedIndex = 0;
    // which CLIs this provider's models can run in: the three OpenRouter ones,
    // or — on either subscription — that subscription's own CLI in place of
    // the clean agent, since the clean agent has only an API key to offer and
    // a subscription takes none
    const sub = cdx ? 'codex' : grk ? 'grok' : null;
    const harnessField = this.selects.harness.parentElement;
    if (sub || or || lm) {
      this.fillHarness(sub ? launchSubHarnesses(sub) : launchHarnesses());
      harnessField.dataset.tip = sub ? SUB_HARNESS_TIP(sub) : HARNESS_TIP;
    }
    // hidden, not disabled: a Claude launch has no harness to pick, so the
    // grid drops the field entirely rather than leaving a greyed gap. An
    // OpenAI launch has none either — the clean agent is the only CLI that
    // reaches api.openai.com
    harnessField.hidden = !(or || lm || cdx || grk);
    const effortField = this.selects.defaultEffort.parentElement;
    this.selects.defaultEffort.disabled = or || lm || oai || cdx || grk || kir || cur;
    if (or || lm || oai || cdx || grk || kir || cur) effortField.dataset.tip = 'effort is Claude-only — these models ignore it';
    else delete effortField.dataset.tip;
  },

  /* The Harness field's rows, swapped when the provider changes which CLIs
   * exist. Rebuilt rather than relabelled: the two tables share the prefixes
   * ('oc:' is the upstream's own agent in both), so a pick survives a move
   * between two providers that offer the same slot. */
  fillHarness(table) {
    const sel = this.selects.harness;
    const keep = sel.value;
    sel.textContent = '';
    for (const [value, label] of table) sel.add(new Option(label, value));
    sel.value = keep;
    if (sel.selectedIndex < 0) sel.selectedIndex = 0;
  },

  /* what this workspace can be scoped to, once its areas and file list are
   * in: the areas its `.swarmeye/areas.json` names, then the raw folders,
   * under a heading each. Rebuilt rather than merged — it arrives while the
   * card is coming into view, before anyone has picked out of it. */
  fillScope(entries) {
    const sel = this.selects.scope;
    if (!sel) return;
    const keep = sel.value;
    this.scopes = new Map(entries.map((e) => [e.value, e.scope]));
    sel.textContent = '';
    sel.appendChild(Object.assign(document.createElement('option'), { value: '', textContent: 'whole workspace' }));
    let group = null;
    for (const e of entries) {
      if (e.group !== (group && group.label)) {
        group = Object.assign(document.createElement('optgroup'), { label: e.group });
        sel.appendChild(group);
      }
      const opt = document.createElement('option');
      opt.value = e.value;
      opt.textContent = e.label;
      opt.title = e.tip; // a native <select>'s rows can't carry tooltip.js's data-tip
      group.appendChild(opt);
    }
    sel.value = keep;
    if (sel.selectedIndex < 0) sel.selectedIndex = 0;
  },

  /* the catalog landed after init (boot config read, or a key saved in
   * Options) — unlock the provider option without touching a pick already
   * made in the visible card */
  catalogChanged() {
    if (this.selects.provider) this.syncProviders();
  },

  select(n) {
    this.count = n;
    for (const { n: value, btn } of this.tiles) {
      const on = value === n;
      btn.setAttribute('aria-checked', on ? 'true' : 'false');
      btn.tabIndex = on && !btn.disabled ? 0 : -1;
    }
    this.syncGo();
  },

  // arrows move between the tiles that are still selectable
  onTileKey(e, n) {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.select(n); return; }
    let dir = 0;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') dir = 1;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') dir = -1;
    else return;
    const open = this.tiles.filter((t) => !t.btn.disabled);
    if (!open.length) return;
    e.preventDefault();
    const i = open.findIndex((t) => t.n === n);
    const next = open[(i + dir + open.length) % open.length];
    this.select(next.n);
    next.btn.focus();
  },

  syncGo() {
    const none = this.free <= 0;
    this.goEl.disabled = none;
    this.goEl.textContent = none
      ? 'Agent limit reached'
      : `Launch ${this.count} agent${this.count === 1 ? '' : 's'}`;
  },

  /* workspace: the selected workspace's id — somewhere to put the agents, and
   * whose folders the Scope field offers.
   * free: slots left under the agent cap, counted across all workspaces.
   * workspaces: the overview's whole list, which shows the Workspace field
   * with `workspace` as its default pick; null hides it. */
  sync({ workspace, free, workspaces = null }) {
    if (!this.el) return;
    // runs on every chrome beat with almost always the same inputs — the
    // hidden flips, tile loop and roving selection below are wasted work then
    const listSig = workspaces ? workspaces.map((w) => w.id + '\n' + w.name).join('\n') : null;
    if (workspace === this._syncWs && free === this._syncFree && listSig === this._syncList) return;
    this._syncWs = workspace;
    this._syncFree = free;
    this._syncList = listSig;
    this.el.hidden = !workspace;
    this.headlineEl.hidden = !!workspace;
    this.hintEl.hidden = !!workspace;
    if (!workspace) { this.shown = false; return; }

    // coming back into view: the last launch's one-off picks are spent, so the
    // fields go back to what Options says
    const fresh = !this.shown;
    if (fresh) { this.applyDefaults(); this.shown = true; }
    this.fillWorkspaces(workspaces, workspace, fresh);
    // the folder list follows the workspace, so it is fetched on the change
    // this method already guards on rather than on every chrome beat
    this.loadScope();

    this.free = free;
    for (const { n, btn } of this.tiles) {
      const over = n > free;
      btn.disabled = over;
      // dataset.tip, not title: the one custom tooltip system (tooltip.js)
      if (over) btn.dataset.tip = `only ${free} agent slot${free === 1 ? '' : 's'} left`;
      else delete btn.dataset.tip;
    }
    const capped = this.tiles.some(({ btn }) => btn.disabled);
    this.capEl.hidden = !capped;
    if (capped) {
      this.capTextEl.textContent = free
        ? `Only ${free} agent slot${free === 1 ? '' : 's'} left under your limit. `
        : 'Every agent slot is in use. ';
    }
    // the cap may have swallowed whatever was selected — fall back to the
    // largest size that is still reachable
    const open = this.tiles.filter((t) => !t.btn.disabled);
    const reachable = open.some((t) => t.n === this.count);
    this.select(reachable ? this.count : (open.length ? open[open.length - 1].n : LAUNCH_DEFAULT_COUNT));
  },

  /* the overview's Workspace field: every workspace, the pick kept across a
   * refill unless the card is coming back into view, which starts it on the
   * default again like every other field */
  fillWorkspaces(list, preferred, fresh) {
    const sel = this.selects.workspace;
    sel.parentElement.hidden = !list;
    if (!list) return;
    const keep = fresh ? preferred : sel.value;
    sel.textContent = '';
    for (const w of list) sel.add(new Option(w.name, w.id));
    sel.value = keep;
    if (sel.selectedIndex < 0) sel.value = preferred;
    if (sel.selectedIndex < 0) sel.selectedIndex = 0;
  },

  // where these agents start: the Workspace field while it shows, else the
  // selected workspace sync() was handed
  targetWorkspace() {
    const sel = this.selects.workspace;
    return sel.parentElement.hidden ? this._syncWs : sel.value;
  },

  loadScope() {
    const ws = this.targetWorkspace();
    Scope.entries(ws).then((list) => { if (this.targetWorkspace() === ws) this.fillScope(list); });
  },

  getSettings() {
    const provider = this.selects.provider.value;
    // the catalog rows are bare slugs — a prefix is what turns one into a
    // launchable value, and it carries both halves of the pick: the harness
    // chosen beside the model, on the server the model came from
    // (main/upstreams/openrouter.js for OpenRouter, main/upstreams/local.js for the endpoint)
    const id = this.selects.defaultModel.value;
    // the upstream's own spelling, moved to the harness picked beside it —
    // withHarness keeps it on its server, and leaves an upstream with one
    // harness only (OpenAI, Kiro, Cursor) alone
    const model = provider === 'claude' ? id
      : withHarness(spelling(provider) + id, this.selects.harness.value);
    return {
      model,
      effort: this.selects.defaultEffort.value,
      focus: this.selects.defaultFocus.value === 'on',
      startMode: this.selects.defaultStartMode.value,
      // { label, paths } — an area is several paths, a folder is one
      scope: (this.scopes && this.scopes.get(this.selects.scope.value)) || undefined,
      workspaceId: this.targetWorkspace(),
    };
  },
};

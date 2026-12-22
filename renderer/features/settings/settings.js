/* ---- Settings: the Options view and every preference in it ----
 *
 * Split out of app.js. Everything here is one of three things: the filter,
 * one option's wiring, or ↺ Reset (opening the view is features/views/). Nothing else in the app
 * writes a preference, so this is the whole surface.
 *
 * Options the rest of the app reads back are `export let` — an ES module's
 * live bindings mean app.js sees a flip the moment it happens, so importers
 * keep spelling them exactly as they did when this was all one file.
 *
 * The app-wide things an option's effect needs (the pane map, the grid, the
 * toast) arrive once through `init(ctx)` rather than being reached for: this
 * module is loaded by app.js, never the other way round.
 */

/* The mode/model/effort tables come from pane-const.js, not from the Pane
 * class. One array for every picker, which is why an OpenRouter catalog
 * pushed into it shows up in all of them — and reading it off the class meant
 * importing the class, which imports openrouter.js, which imports this file. That cycle is what left `Pane` in
 * the temporal dead zone while this module built its selects. */
import { EFFORTS, MODELS, MODES, setAutoOrganize, setClaudeDiffPanel, setShowInitialCommand, setShowUsagePanel, setSkipPermissions } from '../pane/pane-const.js';
import { DEFAULT_FONT_SIZE, DEFAULT_FONT_WEIGHT, getDefaultFontSize, getDefaultFontWeight, getMinContrast, setDefaultFontSize, setDefaultFontWeight, setMonoFont, setXtermTheme } from '../pane/pane-theme.js';

import { Confirm } from '../../lib/confirm.js';
import { Launcher } from '../launcher/launcher.js';
import { applyNewAgentProvider } from '../models/provider-menu.js';
import { setUsageSection } from '../usage/usage-view.js';
import { Sounds } from '../sounds/sounds.js';
import { initNav } from './settings-nav.js';

/* the Options view. Opening and closing it — the gear, Close, Escape — is
 * features/views/, which owns every full view in the grid's slot. */
const kbdPop = document.getElementById('kbd-pop');
/* the icon rail's gear. Exported because the update pill opens the view by
 * clicking it. */
export const kbdHelpBtn = document.getElementById('kbd-help');

/* colour theme — swatches in the ⌨ popover; persisted locally. */
const themeDots = document.querySelectorAll('#theme-opts .theme-dot');

/* "Native Apple style" (macOS only). Its renderer half is instant — one
 * attribute switches styles/native-mac.css on, the terminal font follows and
 * the theme starts tracking System Settings; its window half (traffic lights
 * over the icon rail, the translucent sidebar) is decided at createWindow, so the
 * row carries a Restart button rather than pretending the flip was complete. */
const nativeRow = document.getElementById('native-style-row');
const nativeRestartBtn = document.getElementById('native-style-restart');
const reduceRow = document.getElementById('reduce-transparency-row');
const overlayRow = document.getElementById('theme-overlay-row');
const osDark = window.matchMedia('(prefers-color-scheme: dark)');
let nativeStyle = false;

/* Light/dark while the native style is on. "system" is the mode the option
 * ships in — follow System Settings, the way a Mac app does — and the other
 * two override it, because the swatch row (which is inert in this mode) is no
 * longer the place to say so. The button lives in the icon rail, last of
 * its action buttons, and is hidden whenever the option is off. */
const appearanceBtn = document.getElementById('appearance-btn');
const APPEARANCE_MODES = ['system', 'light', 'dark'];
const APPEARANCE_TIP = {
  system: 'Appearance: follows macOS — click for Light',
  light: 'Appearance: Light — click for Dark',
  dark: 'Appearance: Dark — click to follow macOS',
};
let appearance = localStorage.getItem('swarmeye.appearance') || 'system';

/* the theme a native session shows: the OS's, unless the button overrode it */
const nativeThemeName = () => (appearance === 'system' ? (osDark.matches ? 'dark' : 'light') : appearance);

function applyAppearance(mode) {
  appearance = APPEARANCE_MODES.includes(mode) ? mode : 'system';
  localStorage.setItem('swarmeye.appearance', appearance);
  appearanceBtn.dataset.appearance = appearance;
  appearanceBtn.dataset.tip = APPEARANCE_TIP[appearance];
  if (nativeStyle) applyTheme(nativeThemeName(), false);
}

/* the swatch the user picked, minus the themes this build no longer ships */
const storedTheme = () => {
  const t = localStorage.getItem('swarmeye.theme');
  return [...themeDots].some((d) => d.dataset.theme === t) ? t : 'dark';
};

/* option values the rest of the app reads. Assigned here, imported live. */
export let maxAgents = 10; // cap on simultaneous agents — also stored in config
export let desktopNotifs = true;
export let notifSpeech = false;
export let notifSound = localStorage.getItem('swarmeye.notifSound') || 'chime';

const leftbarEl = document.getElementById('leftbar'); // also drives the rail's expand/hover states below

/* set once by init() — what an option's effect needs from app.js */
let ctx = null;

/* The ± size controls (⌨ popover) do the same four things: clamp to
 * 0.7–1.6 in 0.1 steps, scale the elements they own, label the percentage,
 * persist. They differ only in which elements and which storage key — and in
 * how they scale: CSS zoom by default, or, given `prop`, a custom property
 * the element's own sheets multiply their font sizes by (text only, the box
 * keeps its size).
 *
 * `elements` is a thunk so the lookups happen at click time rather than at
 * module load, which avoids depending on the order the popovers are built. */
function makeZoomControl({ storageKey, elements, valueEl, downId, upId, prop }) {
  let zoom = Number(localStorage.getItem(storageKey)) || 1;
  const apply = (z) => {
    zoom = Math.round(Math.max(0.7, Math.min(1.6, z)) * 10) / 10;
    for (const el of elements()) {
      if (prop) el.style.setProperty(prop, String(zoom));
      else el.style.zoom = zoom;
    }
    valueEl.textContent = Math.round(zoom * 100) + '%';
    localStorage.setItem(storageKey, String(zoom));
  };
  document.getElementById(downId).addEventListener('click', () => apply(zoom - 0.1));
  document.getElementById(upId).addEventListener('click', () => apply(zoom + 0.1));
  apply(zoom);
  return apply;
}

/* Every plain checkbox in the ⌨ Options panel is the same wiring — reflect
 * the stored value into the box, persist a flip, run the option's own effect —
 * so only the effect is written per option. Returns the apply function, which
 * the reset button uses to flip options programmatically.
 *
 * Options saved by older versions wrote '' for off rather than '0'; both read
 * back as false, so no migration is needed. */
function boolOption(id, key, defaultOn, effect) {
  const box = document.getElementById(id);
  const apply = (on) => {
    box.checked = on;
    localStorage.setItem('swarmeye.' + key, on ? '1' : '0');
    effect(on);
  };
  box.addEventListener('change', () => apply(box.checked));
  const saved = localStorage.getItem('swarmeye.' + key);
  apply(saved === null ? defaultOn : saved === '1');
  return apply;
}

/* local engine installers — the ⌨ popover's dictation and voice rows. Neither
 * engine ships with the app (a Python venv plus a ~465 MB Whisper model for
 * dictation, the Piper binary plus a ~61 MB voice for speech, both inside WSL
 * on Windows), so each row runs the same scripts/setup-*.sh that
 * `npm run setup:*` does and streams its output into a log box — a
 * multi-minute download behind a disabled button is indistinguishable from a
 * hang. Neither is part of ↺ Reset: an install isn't a preference. */
const ENGINE_LOG_MAX = 200;

function engineRow({ statusId, btnId, logId, installed, install, onProgress, okToast, failToast }) {
  const statusEl = document.getElementById(statusId);
  const btn = document.getElementById(btnId);
  const logEl = document.getElementById(logId);

  const refresh = async () => {
    const on = await installed();
    statusEl.textContent = on ? 'installed' : 'not installed';
    statusEl.classList.toggle('ok', on);
    btn.textContent = on ? 'Reinstall' : 'Install';
  };

  // registered once, not per click — preload's onX are bare ipcRenderer.on with
  // no unsubscribe, same constraint onSkillUpdateStatus lives with
  onProgress(({ line }) => {
    logEl.textContent += line + '\n';
    const lines = logEl.textContent.split('\n');
    if (lines.length > ENGINE_LOG_MAX) logEl.textContent = lines.slice(-ENGINE_LOG_MAX).join('\n');
    logEl.scrollTop = logEl.scrollHeight;
  });

  btn.addEventListener('click', async () => {
    btn.disabled = true;
    statusEl.textContent = 'installing…';
    statusEl.classList.remove('ok');
    logEl.textContent = '';
    logEl.hidden = false;
    const res = await install();
    btn.disabled = false;
    // the main process clears its cached availability check on success, so the
    // engine works straight away — no app restart
    if (res.ok) ctx.toast(okToast);
    else if (res.reason === 'busy') ctx.toast('an install is already running');
    else ctx.toast(failToast, { error: true });
    refresh();
  });

  refresh();
}

/* left menu style — collapsed (icons only, hover to preview the expanded
 * view) or expanded (always shows workspace names + usage gauges); the top
 * bar's toggle button, persisted locally. New installs default to expanded. */
let leftbarStyle = localStorage.getItem('swarmeye.leftbarStyle') || 'expanded';
const leftbarToggleBtn = document.getElementById('leftbar-toggle');
function applyLeftbarStyle(style) {
  leftbarStyle = style === 'collapsed' ? 'collapsed' : 'expanded';
  localStorage.setItem('swarmeye.leftbarStyle', leftbarStyle);
  leftbarEl.classList.toggle('expanded', leftbarStyle === 'expanded');
  if (leftbarStyle === 'expanded') leftbarEl.classList.remove('hover-expanded');
  leftbarToggleBtn.setAttribute('aria-pressed', leftbarStyle === 'expanded' ? 'true' : 'false');
}

/* colour theme — pushes the matching xterm palette into every open pane, so a
 * theme switch reaches running agents and not just the chrome. */
function applyTheme(name, persist = true) {
  /* While the native style is on, light vs dark comes from System Settings and
   * nothing else — a swatch pick is stored (so it is still
   * there when the option goes off) but not shown, which also keeps data-theme
   * at exactly dark or light, the two the native palette is written for. */
  if (nativeStyle && persist) {
    localStorage.setItem('swarmeye.theme', name);
    name = nativeThemeName();
    persist = false;
  }
  document.documentElement.dataset.theme = name;
  // the native style drives the theme off System Settings rather than off the
  // swatch row — applied without persisting, so the colour the user picked is
  // still there when the option goes back off
  if (persist) localStorage.setItem('swarmeye.theme', name);
  const xt = setXtermTheme(name);
  const minContrast = getMinContrast();
  for (const p of ctx.state.panes.values()) {
    p.term.options.theme = xt;
    p.term.options.minimumContrastRatio = minContrast;
  }
  for (const dot of themeDots) dot.classList.toggle('active', dot.dataset.theme === name);
}

/* auto mode (bypass permissions) — off by default; the checkbox in the ⌨
 * popover opts in, since it launches claude with --allow-dangerously-skip-permissions.
 * Every flip goes through applySkipPermissions so the checkbox, main's copy and
 * the panes' own copy (pane.js reads it when it decides whether to accept the
 * blocking first-run dialogs) can't drift apart. */
const skipPermissionsToggle = document.getElementById('skip-permissions-toggle');
function applySkipPermissions(on) {
  skipPermissionsToggle.checked = on;
  setSkipPermissions(on);
  window.swarm.setSkipPermissions(on);
}

/* The standard CLAUDE.md (main/template.js): one file, copied into every
 * workspace folder added from then on. Main owns the path, so the row is drawn
 * from whatever main hands back — config:get at boot, the pick/clear result
 * afterwards. The readout shows the file's name; the folder is in the title,
 * because a full path does not fit the row. */
/* Agent worktrees (main/worktree.js) — main owns it, because the decision is
 * taken at spawn. Nothing in the renderer acts on it; the checkbox is the
 * whole surface. */
const worktreesToggle = document.getElementById('worktrees-toggle');
function applyWorktrees(on) {
  worktreesToggle.checked = on;
  window.swarm.setWorktrees(on);
}

const templatePath = document.getElementById('claude-template-path');
const templateClear = document.getElementById('claude-template-clear');
function showTemplate(st) {
  const file = (st && st.path) || '';
  const name = file.split(/[\\/]/).pop();
  templatePath.textContent = file ? (st.missing ? name + ' (missing)' : name) : 'none';
  templatePath.title = file || '';
  templatePath.classList.toggle('ok', !!file && !st.missing);
  templateClear.hidden = !file;
}

/* The ⌨ popover's three default pickers are one control three times: fill the
 * select from a Pane table, persist the choice locally, and mirror it into the
 * launch card's matching select. They differ only in the table, the storage
 * key, and — for start mode — one extra coupling. */
const DEFAULT_PICKERS = [
  {
    id: 'default-startmode-sel',
    table: () => MODES,
    key: 'defaultStartMode',
    // 'default' is relabeled from MODES' own "manual"
    optionText: (value, label) => (value === 'default' ? 'default' : label),
    // bypass ("auto") only exists in claude's Shift+Tab cycle when it was
    // launched with --allow-dangerously-skip-permissions, so picking it here
    // silently no-ops unless that prerequisite is also on — flip it on to match
    // instead of leaving the picker looking selectable but non-functional.
    onApply: (name) => {
      if (name === 'bypass' && !skipPermissionsToggle.checked) applySkipPermissions(true);
    },
  },
  { id: 'default-model-sel', table: () => MODELS, key: 'defaultModel' },
  { id: 'default-effort-sel', table: () => EFFORTS, key: 'defaultEffort' },
];

const applyDefault = {}; // key -> apply(value), for the ↺ Reset button below

/* Everything the reset button flips, filled in by init() in the order the
 * options are wired — resetOptions runs long after that. */
const applied = {};

/* notification sound picker — lives here rather than with the notification
 * center because it is a stored preference; what plays it is app.js. */
const notifSoundSel = document.getElementById('notif-sound-sel');

/* reset to default — restores every setting in the Options popover. Two
 * clicks, like every other control here that can't be undone: one stray click
 * would otherwise throw away a whole configuration silently. */
async function resetOptions() {
  applyLeftbarStyle('expanded');
  applied.anthropicUsage(true);
  applied.openrouterUsage(true);
  applied.grokUsage(true);
  applied.topbarZoom(1);
  applied.leftbarText(1);
  applied.viewZoom(1);
  applied.paneChromeText(1);
  applied.agentFontSize(DEFAULT_FONT_SIZE);
  applied.agentFontWeight(DEFAULT_FONT_WEIGHT);
  await applied.maxAgents(10);
  applySkipPermissions(false);
  applyWorktrees(false);
  applied.showInitialCommand(false);
  applied.usagePanel(false);
  applied.claudeDiffPanel(false);
  applied.autoOrganize(true);
  applied.agentPadding(true);
  for (const { key } of DEFAULT_PICKERS) applyDefault[key]('default');
  applied.defaultFocus(false);
  applyNewAgentProvider('ask');
  applied.desktopNotifs(true);
  applied.notifSpeech(false);
  applyAppearance('system');
  applied.nativeStyle(false);
  applied.reduceTransparency(false);
  applyTheme('dark');
  applied.themeOverlay(true);
  notifSound = 'chime';
  notifSoundSel.value = notifSound;
  localStorage.setItem('swarmeye.notifSound', notifSound);
  ctx.toast('options reset to default');
}

/* The stored half of the settings: main owns these, so they arrive with
 * the rest of the config at boot rather than from localStorage. */
export function applyConfig(cfg) {
  maxAgents = cfg.maxAgents || 10;
  document.getElementById('max-agents-val').textContent = maxAgents;
  // straight from the stored value: applySkipPermissions would push it back to
  // main, which already has it
  skipPermissionsToggle.checked = !!cfg.skipPermissions;
  setSkipPermissions(!!cfg.skipPermissions);
  worktreesToggle.checked = !!cfg.worktrees;
  showTemplate(cfg.claudeTemplate);
}

/* Wires every control in the popover. Called from app.js at the point this
 * code used to sit, so the boot-time order of the applies is unchanged —
 * applyTheme in particular has to run after the overlay attribute below. */
export function init(context) {
  ctx = context;

  /* ---- section nav and "Find a setting" (settings-nav.js) ---- */

  initNav(kbdPop);

  /* ---- appearance ---- */

  /* icon rail scale. The left menu beside it has its own text size below;
   * the options popover is owned by "Skills & Options text size". The storage key keeps the name
   * it had when this one control scaled both. */
  applied.topbarZoom = makeZoomControl({
    storageKey: 'swarmeye.topbarZoom',
    elements: () => [document.getElementById('iconrail')],
    valueEl: document.getElementById('ui-font-val'),
    downId: 'ui-font-down',
    upId: 'ui-font-up',
  });

  /* left menu text size: scales the text only, through --leftbar-text, which
   * every font-size in the rail sheets multiplies by — so the menu keeps its
   * width and a larger size truncates names rather than pushing the grid */
  applied.leftbarText = makeZoomControl({
    storageKey: 'swarmeye.leftbarText',
    elements: () => [leftbarEl],
    valueEl: document.getElementById('leftbar-font-val'),
    downId: 'leftbar-font-down',
    upId: 'leftbar-font-up',
    prop: '--leftbar-text',
  });

  leftbarToggleBtn.addEventListener('click', () => applyLeftbarStyle(leftbarStyle === 'expanded' ? 'collapsed' : 'expanded'));
  applyLeftbarStyle(leftbarStyle);

  // hovering the collapsed rail previews the expanded layout as a floating
  // overlay (#leftbar-surface grows past #leftbar's own reserved width, so
  // the grid never reflows just from a mouse pass) — same hide-delay pattern
  // as the workspace-tile flyout in topbar.js, so a quick pass-through
  // doesn't flicker it open
  let leftbarHoverTimer = null;
  leftbarEl.addEventListener('mouseenter', () => {
    if (leftbarStyle !== 'collapsed') return;
    clearTimeout(leftbarHoverTimer);
    leftbarEl.classList.add('hover-expanded');
  });
  leftbarEl.addEventListener('mouseleave', () => {
    clearTimeout(leftbarHoverTimer);
    leftbarHoverTimer = setTimeout(() => leftbarEl.classList.remove('hover-expanded'), 200);
  });

  /* Skills and Options text scale — the ± control in the Options view;
   * persisted locally. Applies to the body of both views (the heads keep their
   * size, the same on each), so every non-terminal UI surface besides the icon rail/left menu
   * (covered by "Menu bar size") and agent panes shares one text size. The
   * storage key keeps its task-board-era name so a saved size survives. */
  applied.viewZoom = makeZoomControl({
    storageKey: 'swarmeye.boardZoom',
    elements: () => [
      document.getElementById('skills-main'),
      document.getElementById('kbd-main'),
    ],
    valueEl: document.getElementById('view-font-val'),
    downId: 'view-font-down',
    upId: 'view-font-up',
  });

  /* agent header & footer text size: text only, through --pane-chrome-text,
   * which every header/footer font-size in the pane sheets multiplies by. Set
   * on the root so panes opened later inherit it. */
  applied.paneChromeText = makeZoomControl({
    storageKey: 'swarmeye.paneChromeText',
    elements: () => [document.documentElement],
    valueEl: document.getElementById('pane-chrome-font-val'),
    downId: 'pane-chrome-font-down',
    upId: 'pane-chrome-font-up',
    prop: '--pane-chrome-text',
  });

  /* agent pane text size — persisted locally, in px, as the default new panes
   * start at (same store Ctrl+/- and the pane's own buttons write to). Also
   * pushes the new size to every already-open pane, so it reads as a single
   * "text size" setting rather than just a new-pane default.
   *
   * Shown and stepped in % like every other size here: 100% is
   * DEFAULT_FONT_SIZE, 70–160% in 10% steps, each rounded to a whole px. A
   * size Ctrl+/- left between two steps reads as the nearest one. */
  const agentFontVal = document.getElementById('agent-font-val');
  const agentPct = () => Math.round((getDefaultFontSize() / DEFAULT_FONT_SIZE) * 10);
  applied.agentFontSize = (px) => {
    const size = setDefaultFontSize(px);
    agentFontVal.textContent = agentPct() * 10 + '%';
    for (const p of ctx.state.panes.values()) p.setFontSize(size);
  };
  const stepAgentFont = (d) => {
    const pct = Math.max(7, Math.min(16, agentPct() + d));
    applied.agentFontSize(Math.round((DEFAULT_FONT_SIZE * pct) / 10));
  };
  document.getElementById('agent-font-down').addEventListener('click', () => stepAgentFont(-1));
  document.getElementById('agent-font-up').addEventListener('click', () => stepAgentFont(1));
  applied.agentFontSize(getDefaultFontSize());

  /* agent pane text weight — a select of the four named weights (300–600,
   * settings.html). Its reason to exist is the light themes: dark text on a
   * near-white pane reads thinner than the dark themes' light-on-dark at the
   * same weight. */
  const agentWeightSel = document.getElementById('agent-weight-sel');
  applied.agentFontWeight = (w) => {
    const weight = setDefaultFontWeight(w);
    agentWeightSel.value = String(weight);
    for (const p of ctx.state.panes.values()) p.setFontWeight(weight);
  };
  agentWeightSel.addEventListener('change', () => applied.agentFontWeight(Number(agentWeightSel.value)));
  applied.agentFontWeight(getDefaultFontWeight());

  /* ---- limits ---- */

  /* max simultaneous agents — the ± control in the ⌨ popover; persisted in config */
  const maxAgentsVal = document.getElementById('max-agents-val');
  applied.maxAgents = async (n) => {
    const res = await window.swarm.setMaxAgents(n);
    maxAgents = res.maxAgents;
    maxAgentsVal.textContent = maxAgents;
    ctx.syncChrome(); // counter and + button follow the new cap
  };
  document.getElementById('max-agents-down').addEventListener('click', () => applied.maxAgents(maxAgents - 1));
  document.getElementById('max-agents-up').addEventListener('click', () => applied.maxAgents(maxAgents + 1));

  skipPermissionsToggle.addEventListener('change', () => applySkipPermissions(skipPermissionsToggle.checked));

  worktreesToggle.addEventListener('change', () => {
    const on = worktreesToggle.checked;
    applyWorktrees(on);
    // running agents keep the folder they were launched in — say so, or the
    // flip reads as if it did nothing
    ctx.toast(on
      ? 'new agents get their own git worktree and branch'
      : 'new agents run in the workspace folder again');
  });

  document.getElementById('claude-template-pick').addEventListener('click', async () => {
    const st = await window.swarm.pickTemplate();
    showTemplate(st);
    if (!st.canceled) ctx.toast('new workspaces get a copy of ' + st.path.split(/[\\/]/).pop());
  });
  templateClear.addEventListener('click', async () => {
    showTemplate(await window.swarm.clearTemplate());
    ctx.toast('no standard CLAUDE.md');
  });

  /* ---- panes and grid ---- */

  /* "Show last command in pane header" — off by default; pushed to every
   * already-open pane so it reads as a single live setting */
  applied.showInitialCommand = boolOption('show-initial-cmd-toggle', 'showInitialCommand', false, (on) => {
    setShowInitialCommand(on);
    for (const p of ctx.state.panes.values()) p.syncInitialCommandHeader();
  });

  /* the left menu's three usage sections — all on by default. Off takes the
   * heading and the rows out of the rail in either menu size; the OpenRouter
   * and Grok ones stop polling too, and stay hidden anyway while no key and no
   * catalog is saved. */
  applied.anthropicUsage = boolOption('anthropic-usage-toggle', 'anthropicUsage', true, (on) => setUsageSection('anthropic', on));
  applied.openrouterUsage = boolOption('openrouter-usage-toggle', 'openrouterUsage', true, (on) => setUsageSection('openrouter', on));
  applied.grokUsage = boolOption('grok-usage-toggle', 'grokUsage', true, (on) => setUsageSection('grok', on));

  /* "Show cost & context panel" — off by default; the panel eats two rows of
   * every pane's terminal, so opening it re-fits each one */
  applied.usagePanel = boolOption('usage-panel-toggle', 'usagePanel', false, (on) => {
    setShowUsagePanel(on);
    for (const p of ctx.state.panes.values()) p.syncUsagePanel();
  });

  /* "Claude diff sidebar" — off by default. Claude Code has no setting for its
   * own diff panel, so the flag decides one thing: whether a starting pane
   * types /diff to close it (pane.js closeDiffPanel). Panes already running
   * keep whatever they have — the switch is spent at their start. */
  applied.claudeDiffPanel = boolOption('claude-diff-toggle', 'claudeDiffPanel', false, setClaudeDiffPanel);

  /* "Auto-organize agent windows" — on by default; off lets each pane's → / ↓
   * buttons place new agents by hand instead of the automatic square-ish grid */
  applied.autoOrganize = boolOption('auto-organize-toggle', 'autoOrganize', true, (on) => {
    setAutoOrganize(on);
    ctx.grid.setAutoOrganize(on);
    for (const p of ctx.state.panes.values()) p.syncSplitButtons();
  });

  /* "Space between agent panes" — on by default (12px gap + draggable divider,
   * plus the grid's own edge padding); off collapses panes flush together with
   * no gap and lets the grid fill the window edge-to-edge too */
  applied.agentPadding = boolOption('agent-padding-toggle', 'agentPadding', true, (on) => {
    ctx.grid.setGutter(on ? 12 : 0);
    ctx.gridWrapEl.classList.toggle('no-pane-gap', !on);
  });

  /* ---- theme ---- */

  /* "Theme background overlay" state — applied before applyTheme below, which
   * needs it: with the overlay off --term-bg is pinned dark whatever the theme,
   * and that is the backdrop the terminal palette is built against. The option
   * itself is wired up further down and re-applies the same attribute. */
  document.documentElement.dataset.themeOverlay =
    localStorage.getItem('swarmeye.themeOverlay') === '0' ? 'off' : 'on';

  themeDots.forEach((dot) => dot.addEventListener('click', () => applyTheme(dot.dataset.theme)));
  /* a theme this build no longer ships (the picker used to offer 25) falls back
   * to dark rather than leaving data-theme pointing at a block that is gone */
  const savedTheme = localStorage.getItem('swarmeye.theme');
  applyTheme([...themeDots].some((d) => d.dataset.theme === savedTheme) ? savedTheme : 'dark');

  /* "Native Apple style" — off by default, and only offered on macOS: the
   * system font, the system mono in agent panes and the vibrancy behind the
   * sidebar are all things Windows and Linux would only be imitating. Wired
   * after the theme above because its effect overrides it. */
  nativeRow.hidden = !window.swarm.isMac;
  osDark.addEventListener('change', () => { if (nativeStyle && appearance === 'system') applyTheme(nativeThemeName(), false); });
  appearanceBtn.addEventListener('click', () => {
    applyAppearance(APPEARANCE_MODES[(APPEARANCE_MODES.indexOf(appearance) + 1) % APPEARANCE_MODES.length]);
  });
  applyAppearance(appearance); // sets the icon and the tooltip; the theme follows below
  nativeRestartBtn.addEventListener('click', () => window.swarm.relaunchApp());
  let nativeBooted = false;
  applied.nativeStyle = boolOption('native-style-toggle', 'nativeStyle', false, (on) => {
    nativeStyle = on && window.swarm.isMac;
    document.documentElement.dataset.native = nativeStyle ? 'on' : 'off';
    // the terminal font changes the cell size, so open panes need a refit as
    // well as the new family
    const font = setMonoFont(nativeStyle);
    for (const p of ctx.state.panes.values()) {
      p.term.options.fontFamily = font;
      p.refit();
    }
    appearanceBtn.hidden = !nativeStyle;
    // Reduce transparency only has glass to remove under this style; the
    // overlay's dark-chassis pinning is what this style's palette replaces
    reduceRow.hidden = !nativeStyle;
    overlayRow.hidden = nativeStyle;
    applyTheme(nativeStyle ? nativeThemeName() : storedTheme(), !nativeStyle);
    window.swarm.setNativeStyle(nativeStyle);
    // the boot-time apply changes nothing about the frame that is already on
    // screen — only a flip during the session needs the relaunch
    if (nativeBooted) nativeRestartBtn.hidden = false;
  });
  nativeBooted = true;

  /* "Reduce transparency" — off by default. The CSS half is one sheet scoped
   * to this attribute (styles/reduce-transparency.css); the window material,
   * which no stylesheet can reach, is main's (config:set-reduce-transparency).
   * Wired after "Native Apple style" above, whose material it switches off. */
  applied.reduceTransparency = boolOption('reduce-transparency-toggle', 'reduceTransparency', false, (on) => {
    document.documentElement.dataset.reduceTransparency = on ? 'on' : 'off';
    window.swarm.setReduceTransparency(on);
  });

  /* "Theme background overlay" — on by default; off hides the theme-tinted
   * background grid wash and pins the app's chassis (background, left bar,
   * panes, terminals) to the default dark shades, leaving only the theme's
   * colours — borders, text, accents, terminal ramp — themed. See app.css. */
  applied.themeOverlay = boolOption('theme-overlay-toggle', 'themeOverlay', true, (on) => {
    document.documentElement.dataset.themeOverlay = on ? 'on' : 'off';
    applyTheme(document.documentElement.dataset.theme); // terminal palette follows the backdrop
  });

  /* ---- notifications ---- */

  /* "Desktop notifications" — on by default. The taskbar flash and the bell only
   * help while SwarmEye is on screen; this is the one that reaches you with the
   * window minimized behind an editor. Main only raises a toast when the window
   * isn't focused, so this never fires at something you're already looking at. */
  applied.desktopNotifs = boolOption('desktop-notif-toggle', 'desktopNotifs', true, (on) => {
    desktopNotifs = on;
  });

  /* notification sound — the picker in the ⌨ popover; persisted locally and
   * played whenever an agent's turn finishes (see onStatusChange in app.js) */
  for (const [value, label] of Sounds.OPTIONS) notifSoundSel.add(new Option(label, value));
  notifSoundSel.value = notifSound;
  notifSoundSel.addEventListener('change', () => {
    notifSound = notifSoundSel.value;
    localStorage.setItem('swarmeye.notifSound', notifSound);
    Sounds.play(notifSound); // preview so the pick is audible immediately
  });
  document.getElementById('notif-sound-play').addEventListener('click', () => Sounds.play(notifSound));

  /* "Spoken notifications" — off by default, and dead until the voice engine in
   * the row below is installed. Says which agent finished and what it said last;
   * only for turns that end while you aren't watching, the same gate the sound
   * uses. Deliberately not wired to 'attention': that already flashes the
   * taskbar, raises a toast and rings the bell, and a busy swarm would talk
   * without pause. */
  applied.notifSpeech = boolOption('voice-notif-toggle', 'notifSpeech', false, (on) => {
    notifSpeech = on;
  });
  document.getElementById('voice-notif-toggle').addEventListener('change', (e) => {
    // a preview only when it's switched on by hand — boolOption's own effect
    // also runs at boot, where an announcement out of nowhere would be a bug
    if (e.target.checked) Sounds.speak('Spoken notifications on');
  });

  /* ---- setup ---- */

  engineRow({
    statusId: 'stt-status', btnId: 'stt-install-btn', logId: 'stt-log',
    installed: () => window.swarm.speechInstalled(),
    install: () => window.swarm.speechInstall(),
    onProgress: window.swarm.onSpeechInstallProgress,
    okToast: 'dictation engine installed — the mic button works now',
    failToast: 'dictation engine install failed — see the log in ⌨ Options',
  });

  engineRow({
    statusId: 'tts-status', btnId: 'tts-install-btn', logId: 'tts-log',
    installed: () => window.swarm.ttsInstalled(),
    install: () => window.swarm.ttsInstall(),
    onProgress: window.swarm.onTtsInstallProgress,
    okToast: 'voice installed — spoken notifications work now',
    failToast: 'voice install failed — see the log in ⌨ Options',
  });

  /* ---- defaults for new agents ---- */

  for (const { id, table, key, optionText, onApply } of DEFAULT_PICKERS) {
    const sel = document.getElementById(id);
    for (const [value, label] of table()) {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = optionText ? optionText(value, label) : label;
      sel.appendChild(opt);
    }
    const apply = (name) => {
      sel.value = name;
      localStorage.setItem('swarmeye.' + key, name);
      Launcher.setDefaults({ [key]: name }); // the empty-workspace card opens on these too
      if (onApply) onApply(name);
    };
    applyDefault[key] = apply;
    sel.addEventListener('change', () => apply(sel.value));
    apply(localStorage.getItem('swarmeye.' + key) || 'default');
  }

  /* default focus mode — a checkbox rather than a select, so it stays its own
   * few lines instead of bending the table above around one odd case */
  applied.defaultFocus = boolOption('default-focus-toggle', 'defaultFocus', false, (on) => {
    Launcher.setDefaults({ defaultFocus: on });
  });

  const optionsResetBtn = document.getElementById('options-reset-btn');
  optionsResetBtn.addEventListener('click', () => {
    Confirm.armOrFire(optionsResetBtn, 'options-reset', resetOptions);
  });
}

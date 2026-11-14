/* renderer/features/openrouter/openrouter.js — the OpenRouter key row in ⌨ Options → Setup.
 * Self-contained like tooltip.js: wires its own controls on load and talks
 * only to the window.swarm.openrouter* IPC wrappers, so app.js is untouched.
 * The key goes up once and never comes back down — status() reports counts.
 * The model selects pick the catalog up from config:get on the next boot;
 * openrouter:changed (a plain DOM event on window) lets same-session UI
 * refresh without a restart once Phase 3 listens for it. */
/* The mode/model/effort tables come from pane-const.js, not from Pane's
 * statics. Same arrays either way — Pane.MODELS *is* this one, which is why an
 * OpenRouter catalog pushed into it shows up in every picker — but reading
 * them here off the class meant importing the class, and the class imports
 * openrouter.js, which imports this file. That cycle is what left `Pane` in
 * the temporal dead zone while this module built its selects. */
import { MODELS } from '../pane/pane-const.js';

import { Confirm } from '../../lib/confirm.js';
import { dismissPop, elt, placePop } from '../../lib/dom.js';
import { Board } from '../board/board.js';
import { Launcher } from '../launcher/launcher.js';

/* The user's own endpoint (main/local.js). A different upstream rather than a
 * fourth CLI: each of the three harnesses has a local spelling of its own, so
 * a value says both which server serves the model and which CLI runs it. The
 * pairs are [local prefix, the HARNESSES prefix it is the local twin of] —
 * withHarness() moves a value between the two columns and is the only place
 * that mapping is applied. */
const LOCAL_PREFIX = 'lm:'; // the clean agent, and the group the pickers list local rows under
const LOCAL_PREFIXES = [['lm:', 'oc:'], ['lm-opencode:', 'opencode:'], ['lm-pi:', 'pi:']];
/* OpenAI's own API (main/openai.js). A third upstream, and unlike the local
 * one it has no per-harness spellings: opencode and pi are not offered on it,
 * so 'oai:' is the whole family and the harness picker does not apply to it
 * (canPickHarness). */
const OPENAI_PREFIX = 'oai:';
/* The OpenAI Codex CLI on the user's ChatGPT subscription (main/codex.js).
 * A fourth upstream *and* a fourth CLI at once — it is the only one that runs
 * Codex, and Codex only runs it — so like 'oai:' it names no harness the
 * picker could rewrite, and unlike every other row it costs nothing per turn:
 * the subscription has already paid. */
const CODEX_PREFIX = 'codex:';
/* The xAI Grok Build CLI on the user's SuperGrok / X Premium+ subscription
 * (main/grok.js). The same shape as 'codex:' one upstream over — its own CLI,
 * its own subscription, no harness the picker could rewrite and no per-turn
 * bill. */
const GROK_PREFIX = 'grok:';
/* AWS's Kiro CLI on the user's Kiro plan (main/kiro.js). Its own CLI and its
 * own upstream like 'codex:', but with no opencode/pi twins — so, like 'oai:',
 * the harness picker never applies to it. */
const KIRO_PREFIX = 'kiro:';
/* The Cursor CLI on the user's Cursor plan (main/cursor.js) — Kiro's shape:
 * one CLI, one upstream, no harness to pick. */
const CURSOR_PREFIX = 'cursor:';
/* Either subscription in one of the two foreign CLIs. opencode and pi reach
 * them on logins of their own ('opencode auth login' → "ChatGPT Pro/Plus" /
 * "SuperGrok Subscription"; pi's /login → `openai-codex` / `xai`) — the codex
 * and grok CLIs' own sessions do not carry over — so a value has to name the
 * CLI as well as the subscription, exactly as LOCAL_PREFIXES does for the
 * endpoint. Same [this spelling, the HARNESSES prefix it is the twin of]
 * pairs, and the native CLI takes the 'oc:' slot: it is that upstream's own
 * agent the way the clean one is OpenRouter's, and the clean agent itself
 * cannot go here at all — it buys tokens with an API key, and a subscription
 * has none to give. */
const CODEX_PREFIXES = [[CODEX_PREFIX, 'oc:'], ['codex-opencode:', 'opencode:'], ['codex-pi:', 'pi:']];
const GROK_PREFIXES = [[GROK_PREFIX, 'oc:'], ['grok-opencode:', 'opencode:'], ['grok-pi:', 'pi:']];
// the foreign halves of both, which every decoder below reads like a local twin
const SUB_PREFIXES = CODEX_PREFIXES.slice(1).concat(GROK_PREFIXES.slice(1));
// the retired 'catalog model inside Claude Code' spelling — kept only so a
// session or task saved with it still decodes (it runs as a clean agent now)
const LEGACY_PREFIX = 'or:';

/* OpenRouterUI.install(models) extends the model pickers with the catalog:
 * entries pushed into MODELS cover selects built later from that table
 * (roles/coordinator read it lazily), and an <optgroup> is appended to the
 * two selects app.js/board.js already built synchronously at load. The
 * launch card is separate: its Provider select reads this.models directly.
 * Values are 'or:<slug>' — the encoding main/providers.js decodes. */
export const OpenRouterUI = {
  models: [],
  localModels: [], // the user's own endpoint (main/local.js), 'lm:' rows
  localHost: '', // that endpoint's host, for labels
  openaiModels: [], // OpenAI's own API (main/openai.js), 'oai:' rows
  codexModels: [], // the Codex CLI on a ChatGPT subscription, 'codex:' rows
  grokModels: [], // the Grok CLI on an X subscription, 'grok:' rows
  kiroModels: [], // the Kiro CLI on a Kiro plan, 'kiro:' rows
  cursorModels: [], // the Cursor CLI on a Cursor plan, 'cursor:' rows

  /* One group of catalog rows in the app's model table and in the two selects
   * built from it. Re-runnable by construction: the previous rows come out
   * before the new ones go in, so a refreshed catalog — or an endpoint that
   * just lost its models — is reflected without a restart. The two lists have
   * a group each, matched by label, so installing one never eats the other's.
   *
   * The launch card is not in the select list: it has its own Provider
   * control and reads .models / .localModels per pick (launcher.js). */
  _installRows(prefix, groupLabel, models) {
    for (let i = MODELS.length - 1; i >= 0; i--) {
      if (MODELS[i][0].startsWith(prefix)) MODELS.splice(i, 1);
    }
    for (const m of models) MODELS.push([prefix + m.id, m.id]);
    const sels = ['default-model-sel', 'board-form-model'].map((id) => document.getElementById(id));
    for (const sel of sels) {
      if (!sel) continue;
      const was = sel.value; // swapping a group drops a selected row of its own
      const old = sel.querySelector(`optgroup[label="${groupLabel}"]`);
      if (!models.length) {
        if (old) old.remove();
      } else {
        const grp = document.createElement('optgroup');
        grp.label = groupLabel;
        for (const m of models) {
          const opt = document.createElement('option');
          opt.value = prefix + m.id;
          opt.textContent = m.id;
          grp.appendChild(opt);
        }
        if (old) sel.replaceChild(grp, old); else sel.appendChild(grp);
      }
      if (was) sel.value = was;
    }
  },

  /* The models on the user's own OpenAI-compatible endpoint. They are their
   * own group under 'lm:' — the clean-agent spelling — rather than a fourth
   * harness: the harness toggle chooses the CLI for these too, and rewrites
   * an 'lm:' value into that CLI's local spelling (withHarness). */
  installLocal(models, baseUrl) {
    this.localModels = Array.isArray(models) ? models : [];
    // just the host, for the pane chip that has to name where an agent's
    // tokens are actually going
    this.localHost = String(baseUrl || '').replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    this._installRows('lm:', 'Local', this.localModels);
    if (Launcher.catalogChanged) Launcher.catalogChanged();
  },

  /* The OpenAI catalog, under its own group. Every row is a clean agent
   * ('oai:', agent/clean.js pointed at api.openai.com) — there is no harness
   * to pick, so unlike the local rows these carry no per-CLI spellings. */
  installOpenai(models) {
    this.openaiModels = Array.isArray(models) ? models : [];
    this._installRows(OPENAI_PREFIX, 'OpenAI', this.openaiModels);
    if (Launcher.catalogChanged) Launcher.catalogChanged();
  },

  /* The Codex catalog, under its own group. Its rows are their own harness —
   * `codex` is the CLI — so, like the OpenAI ones, they carry no per-CLI
   * spellings and the harness chips do not apply. */
  installCodex(models) {
    this.codexModels = Array.isArray(models) ? models : [];
    this._installRows(CODEX_PREFIX, 'Codex', this.codexModels);
    if (Launcher.catalogChanged) Launcher.catalogChanged();
  },

  /* The Grok catalog, under its own group — a sibling of installCodex in
   * every way that matters: its own CLI, its own subscription, no harness
   * chips. */
  installGrok(models) {
    this.grokModels = Array.isArray(models) ? models : [];
    this._installRows(GROK_PREFIX, 'Grok', this.grokModels);
    if (Launcher.catalogChanged) Launcher.catalogChanged();
  },

  installKiro(models) {
    this.kiroModels = Array.isArray(models) ? models : [];
    this._installRows(KIRO_PREFIX, 'Kiro', this.kiroModels);
    if (Launcher.catalogChanged) Launcher.catalogChanged();
  },

  installCursor(models) {
    this.cursorModels = Array.isArray(models) ? models : [];
    this._installRows(CURSOR_PREFIX, 'Cursor', this.cursorModels);
    if (Launcher.catalogChanged) Launcher.catalogChanged();
  },

  install(models) {
    if (!Array.isArray(models) || !models.length) return;
    this.models = models;
    // every catalog pick is a *clean* agent ('oc:', agent/clean.js — no
    // Claude Code harness).
    this._installRows('oc:', 'OpenRouter', models);
    // the launch card's Provider select unlocks its OpenRouter option
    if (Launcher.catalogChanged) Launcher.catalogChanged();
    // a stored OpenRouter default was unappliable while the options didn't
    // exist yet — the select fell back to its first row; set it right. A
    // default saved before clean-everywhere ('or:') migrates once.
    let want = localStorage.getItem('swarmeye.defaultModel');
    if (want && want.startsWith('or:')) {
      want = 'oc:' + want.slice(3);
      localStorage.setItem('swarmeye.defaultModel', want);
    }
    if (want && want.startsWith('oc:')) {
      const sel = document.getElementById('default-model-sel');
      if (sel) sel.value = want;
      Board.setDefaults({ defaultModel: want });
      Launcher.setDefaults({ defaultModel: want });
    }
  },

  /* Whether any non-Claude model is installed at all — the question every
   * gate that used to ask `models.length` was really asking. Asking one list
   * by name is how a user with only a local endpoint (or only an OpenAI key)
   * found the model picker refusing to open. */
  hasBareModels() {
    return !!(this.models.length || this.localModels.length
      || this.openaiModels.length || this.codexModels.length || this.grokModels.length
      || this.kiroModels.length || this.cursorModels.length);
  },

  /* The context window a catalog knows for a bare model's slug, 0 when none
   * of them carries one (the meter then falls back to the Claude guess). Every
   * installed catalog is searched rather than only OpenRouter's: a slug lives
   * in exactly one of them, and the caller has already thrown the prefix away
   * — so asking one list by name was how a local pane's meter kept measuring
   * against a 200k window its server never had. */
  ctxOf(slug) {
    if (!slug) return 0;
    for (const list of [this.models, this.localModels, this.openaiModels, this.codexModels, this.grokModels,
      this.kiroModels]) {
      const known = list.find((m) => m.id === slug);
      if (known && known.ctx > 0) return known.ctx;
    }
    return 0;
  },

  /* Which CLI a catalog pick launches. All three talk to the same OpenRouter
   * model; they differ in what wraps it — see agent/README.md. The choice
   * is a per-user habit, so it is remembered, and it lives here rather than in
   * app.js/pane.js so that every caller of openModelMenu inherits it without
   * knowing the prefixes exist.
   *
   * The Options and board selects stay clean-only (install() pushes 'oc:'
   * alone) because a flat <select> of the whole catalog times three harnesses
   * is unreadable — the board picks its harness in a select of its own beside
   * the model and rewrites the prefix on submit (board.js pickedModel). The
   * scheduler treats all three alike: every gate it applies tests isBare. */
  HARNESSES: [
    ['oc:', 'clean', 'Our own minimal CLI — four tools, no Claude Code'],
    ['opencode:', 'opencode', 'opencode.ai — its own TUI, tools and permissions'],
    ['pi:', 'pi', 'pi.dev — minimal TUI, and always auto: it gates nothing by design'],
  ],
  harnessPrefix() {
    const want = localStorage.getItem('swarmeye.orHarness');
    return this.HARNESSES.some(([p]) => p === want) ? want : 'oc:';
  },
  setHarnessPrefix(p) {
    if (this.HARNESSES.some(([x]) => x === p)) localStorage.setItem('swarmeye.orHarness', p);
  },

  /* Which CLI a model value names: 'clean', 'opencode', 'pi', or null for a
   * Claude tier. It answers the same for both upstreams — 'opencode:' and
   * 'lm-opencode:' are one CLI on two servers — because every caller of this
   * asks about the CLI's behaviour; isLocal() is the question about the
   * server. One decoder, so nothing else has to know a prefix is three
   * characters long: 'lm-opencode:' is twelve, which a slice(3) would
   * silently mangle. */
  harnessOf(model) {
    const v = String(model || '');
    // 'or:' was the catalog model inside Claude Code; nothing offers it any
    // more, and a value persisted with it runs as a clean agent
    if (v.startsWith(LEGACY_PREFIX)) return 'clean';
    // OpenAI's own API runs the clean agent and nothing else
    if (v.startsWith(OPENAI_PREFIX)) return 'clean';
    // …and Codex is its own CLI, the fourth harness name in the app
    if (v.startsWith(CODEX_PREFIX)) return 'codex';
    // …and Grok is its own CLI too, the fifth harness name
    if (v.startsWith(GROK_PREFIX)) return 'grok';
    // …and Kiro, the sixth
    if (v.startsWith(KIRO_PREFIX)) return 'kiro';
    // …and Cursor, the seventh
    if (v.startsWith(CURSOR_PREFIX)) return 'cursor';
    // …unless the value names one of the two foreign CLIs on that
    // subscription, which answer by CLI here like every other spelling
    for (const [local, or] of SUB_PREFIXES.concat(LOCAL_PREFIXES)) {
      if (v.startsWith(local)) return (this.HARNESSES.find(([p]) => p === or) || [])[1] || null;
    }
    for (const [prefix, name] of this.HARNESSES) if (v.startsWith(prefix)) return name;
    return null;
  },
  /* CLI *and* upstream in one string, for the callers that must treat a move
   * between the two as a different agent — a conversation lives in the store
   * of one harness talking to one server, and cannot be resumed against the
   * other. */
  harnessKey(model) {
    const h = this.harnessOf(model);
    if (!h) return h;
    if (this.isLocal(model)) return 'local-' + h;
    // the same CLI on a third server: a conversation started against
    // api.openai.com cannot be resumed against openrouter.ai either
    if (this.isOpenAI(model)) return 'openai-' + h;
    if (h === 'codex' || h === 'grok' || h === 'kiro' || h === 'cursor') return h; // one CLI, one upstream — both halves already
    // a subscription in a foreign CLI: the conversation lives in that CLI's
    // store, so it is a different agent from the same model run natively
    if (this.isCodex(model)) return 'codex-' + h;
    if (this.isGrok(model)) return 'grok-' + h;
    return h;
  },
  /* The slug behind any of those prefixes ('' for a Claude tier). */
  slugOf(model) {
    const v = String(model || '');
    if (v.startsWith(LEGACY_PREFIX)) return v.slice(LEGACY_PREFIX.length);
    if (v.startsWith(OPENAI_PREFIX)) return v.slice(OPENAI_PREFIX.length);
    if (v.startsWith(CODEX_PREFIX)) return v.slice(CODEX_PREFIX.length);
    if (v.startsWith(GROK_PREFIX)) return v.slice(GROK_PREFIX.length);
    if (v.startsWith(KIRO_PREFIX)) return v.slice(KIRO_PREFIX.length);
    if (v.startsWith(CURSOR_PREFIX)) return v.slice(CURSOR_PREFIX.length);
    for (const [prefix] of SUB_PREFIXES) if (v.startsWith(prefix)) return v.slice(prefix.length);
    for (const [local] of LOCAL_PREFIXES) if (v.startsWith(local)) return v.slice(local.length);
    for (const [prefix] of this.HARNESSES) if (v.startsWith(prefix)) return v.slice(prefix.length);
    return '';
  },
  /* The HARNESSES prefix a value already names ('' for a Claude tier), which
   * is what a harness picker's own value is — the local spellings never reach
   * one, they are put back on by withHarness. */
  harnessPrefixOf(model) {
    const h = this.harnessOf(model);
    if (!h) return '';
    // a subscription's own CLI sits in the 'oc:' slot — the picker offers it
    // there, under its own name (subHarnesses)
    if (h === 'codex' || h === 'grok' || h === 'kiro' || h === 'cursor') return 'oc:';
    return (this.HARNESSES.find(([, name]) => name === h) || [''])[0];
  },
  /* The same model in another harness: the picked HARNESSES prefix replaces
   * whatever the value carried, staying on the server it was already on. This
   * is the one place the local twin of a harness prefix is known — a picker
   * offers the three CLIs and never has to care which upstream it is
   * rewriting. */
  withHarness(model, prefix) {
    const slug = this.slugOf(model);
    if (!slug || !this.HARNESSES.some(([p]) => p === prefix)) return model;
    // OpenAI has one harness and no other spelling to move to — rewriting it
    // would send the value to openrouter.ai, where the model does not exist
    if (this.isOpenAI(model) || this.isKiro(model) || this.isCursor(model)) return model;
    // a subscription moves between its own CLI and the two foreign ones, and
    // a local model between the three CLIs on its endpoint — one table each,
    // all in the same [spelling, harness prefix] shape
    const table = this.isCodex(model) ? CODEX_PREFIXES
      : this.isGrok(model) ? GROK_PREFIXES
        : this.isLocal(model) ? LOCAL_PREFIXES : null;
    if (!table) return prefix + slug;
    return ((table.find(([, or]) => or === prefix) || table[0])[0]) + slug;
  },
  /* True for an agent running without the Claude Code harness at all — clean,
   * opencode or pi. They share what they *lack*: no skill system, no /focus,
   * no /effort, no permission footer to steer, and a conversation only the
   * same harness can resume. Every gate that used to test for 'oc:' means
   * this. */
  isBare(model) {
    return this.harnessOf(model) !== null;
  },
  /* A model on the user's own endpoint. It is "not a Claude tier" like the
   * rest — so isOpenRouter, which means exactly that, is true for it — but it
   * is billed by nobody, which is what its callers need to know. */
  isLocal(model) {
    const v = String(model || '');
    return LOCAL_PREFIXES.some(([prefix]) => v.startsWith(prefix));
  },
  /* A model on OpenAI's own API, billed per token to the user's own key. Like
   * a local model it is "not a Claude tier", so isOpenRouter is true for it —
   * what its callers need to know is which upstream it names. */
  isOpenAI(model) {
    return String(model || '').startsWith(OPENAI_PREFIX);
  },
  /* An agent on the ChatGPT subscription — in the Codex CLI, or in opencode
   * or pi on their own login for it. Like a local model it is billed to
   * nobody per turn, which is what every caller of this needs to know; which
   * of the three CLIs it is, harnessOf answers. */
  isCodex(model) {
    return CODEX_PREFIXES.some(([prefix]) => String(model || '').startsWith(prefix));
  },
  /* An agent on the X subscription — in the Grok CLI, or in opencode or pi on
   * their own login for it. Nothing per turn, as isCodex. */
  isGrok(model) {
    return GROK_PREFIXES.some(([prefix]) => String(model || '').startsWith(prefix));
  },
  /* An agent in the Kiro CLI, billed in Kiro credits — nothing per token. */
  isKiro(model) {
    return String(model || '').startsWith(KIRO_PREFIX);
  },
  /* An agent in the Cursor CLI, on the Cursor plan — nothing per token. */
  isCursor(model) {
    return String(model || '').startsWith(CURSOR_PREFIX);
  },
  /* Whether the flat three-CLI harness select (the board's, the
   * orchestrator's) applies to a model value: an OpenRouter or local one,
   * whose CLIs are exactly the clean agent, opencode and pi. Not OpenAI's —
   * only the clean agent talks to api.openai.com, and rewriting the value
   * would send it to a server that has never heard of the model. Not a
   * subscription either: those have a *different* three (their own CLI in the
   * clean agent's slot), which the launch card and the + Agent menu offer
   * through subHarnesses; a select labelled "clean" must not stand for them. */
  canPickHarness(model) {
    return this.isOpenRouter(model) && !this.isOpenAI(model) && !this.isCodex(model)
      && !this.isGrok(model) && !this.isKiro(model) && !this.isCursor(model);
  },
  /* The harness rows for a subscription upstream ('codex' | 'grok'): the same
   * three slots as HARNESSES, with the 'oc:' one naming that subscription's
   * own CLI instead of the clean agent — the clean agent authenticates with an
   * API key, and a subscription has none to give. opencode and pi reach the
   * subscription on logins of their own, which SwarmEye cannot see: a missing
   * one is that CLI's sign-in screen in the pane, never a silent fallback. */
  subHarnesses(kind) {
    const codex = kind === 'codex';
    const sub = codex ? 'ChatGPT' : 'X';
    return [
      codex
        ? ['oc:', 'codex', 'The Codex CLI itself, on your ChatGPT subscription']
        : ['oc:', 'grok', 'The Grok CLI itself, on your X subscription'],
      ['opencode:', 'opencode', `opencode on your ${sub} subscription — needs its own login: \`opencode auth login\``],
      ['pi:', 'pi', `pi on your ${sub} subscription — needs its own login: /login inside pi. Always auto: it gates nothing by design`],
    ];
  },
  /* True for anything billed to OpenRouter rather than the Anthropic account,
   * bare harness or not. What the callers of this actually mean is "not a
   * Claude Code agent on a Claude tier": no --effort to type, and not a
   * candidate when an explicitly Claude-only agent was asked for. It replaces
   * a /^o[rc]:/ test that predates the two longer prefixes and would quietly
   * miss them. */
  isOpenRouter(model) {
    return this.harnessOf(model) !== null;
  },

  /* What main's refusal of a launch means, in words ('' for a reason this
   * doesn't cover, which the caller then shows raw). Both refusals say the
   * same thing — a provider was picked whose credentials Options never got —
   * and both callers of createSession need the sentence. */
  launchRefusal(reason) {
    if (reason === 'openrouter-key') return 'no OpenRouter key saved — add one in ⌨ Options';
    if (reason === 'local-endpoint') return 'no local endpoint saved — add one in ⌨ Options';
    if (reason === 'openai-key') return 'no OpenAI key saved — add one in ⌨ Options';
    if (reason === 'codex-login') return 'not signed in to Codex — run `codex login` in a terminal, then Connect in ⌨ Options';
    if (reason === 'cursor-login') return 'not signed in to Cursor — run `cursor-agent login` in a terminal, then Connect in ⌨ Options';
    if (reason === 'kiro-login') return 'not signed in to Kiro — run `kiro-cli login` in a terminal, then Connect in ⌨ Options';
    if (reason === 'grok-login') return 'not signed in to Grok — run `grok login` in a terminal, then Connect in ⌨ Options';
    return '';
  },

  /* Ctrl+N's provider question — Claude or OpenRouter — with a "remember for
   * future agents" checkbox that persists the answer (the Options select can
   * change it back). app.js only asks while a catalog is installed. onPick
   * gets 'claude' | 'openrouter'; remembering is handled here. */
  _provEl: null,
  _provUndismiss: null, // dismissPop's teardown, live while the menu is up
  closeProviderMenu() {
    if (!this._provEl) return;
    this._provEl.remove();
    this._provEl = null;
    this._provUndismiss();
    this._provUndismiss = null;
  },
  openProviderMenu(anchorEl, onPick) {
    this.closeProviderMenu();
    this.closeModelMenu();
    const menu = document.createElement('div');
    menu.className = 'branch-menu or-provider-menu';
    const remember = document.createElement('input');
    remember.type = 'checkbox';
    const entries = [
      ['claude', 'Anthropic Subscription', 'Your Options default model'],
      // the value stays 'openrouter' — it is a persisted setting — but the
      // menu it opens lists every non-Claude model, OpenAI and the user's own
      // endpoint included
      ['openrouter', 'Other providers…', 'Pick any OpenRouter, OpenAI or local model'],
    ];
    for (const [provider, label, tip] of entries) {
      const row = elt('button', 'branch-item', label);
      row.dataset.tip = tip;
      row.addEventListener('click', () => {
        if (remember.checked) this.applyNewAgentProvider(provider);
        this.closeProviderMenu();
        onPick(provider);
      });
      menu.appendChild(row);
    }
    const rememberRow = elt('label', 'or-provider-remember');
    rememberRow.appendChild(remember);
    rememberRow.appendChild(document.createTextNode('remember for future agents'));
    menu.appendChild(rememberRow);
    document.body.appendChild(menu);
    placePop(menu, anchorEl);
    menu.querySelector('.branch-item').focus(); // Enter = Claude, the pre-feature behaviour
    this._provEl = menu;
    this._provUndismiss = dismissPop(menu, () => this.closeProviderMenu(), { esc: true });
  },

  /* the persisted answer behind the menu above: 'ask' | 'claude' |
   * 'openrouter', read by app.js's Ctrl+N handler. Kept in sync with the
   * Options select, which init() wires below. */
  applyNewAgentProvider(v) {
    localStorage.setItem('swarmeye.newAgentProvider', v);
    const sel = document.getElementById('newagent-provider-sel');
    if (sel) sel.value = v;
  },

  /* The + Agent menu's model picker: a filterable catalog list under the
   * anchor button. onPick gets the row's value — 'or:<slug>' for a catalog
   * model, or whatever `extra` supplied — and the caller decides what a pick
   * means (app.js spawns an agent with it, a pane restarts onto it). Same
   * .branch-menu chrome as the menu that opened it.
   *
   * `extra` is an optional [[value, label], …] listed above the catalog and
   * filtered with it, so a caller that can offer more than OpenRouter (the
   * pane chip, which also offers the Claude tiers) needs no second menu. */
  /* The harness toggle that sits above the filter: which CLI the model picked
   * below will run in. Three buttons rather than a select — it is a one-click
   * choice made right before picking a model, and the whole row is narrower
   * than the slugs underneath it.
   *
   * `kind` ('codex' | 'grok') swaps the first slot for that subscription's own
   * CLI (subHarnesses). The stored habit is the same one either way: the 'oc:'
   * slot means "this upstream's own agent", which is the clean one on
   * OpenRouter and Codex or Grok on a subscription. */
  _harnessRow(kind) {
    const row = document.createElement('div');
    row.className = 'or-harness-row';
    const sync = () => {
      const active = this.harnessPrefix();
      for (const b of row.children) b.classList.toggle('on', b.dataset.prefix === active);
    };
    for (const [prefix, label, tip] of (kind ? this.subHarnesses(kind) : this.HARNESSES)) {
      const b = elt('button', 'or-harness');
      b.dataset.prefix = prefix;
      b.textContent = label;
      b.dataset.tip = tip;
      b.addEventListener('click', () => { this.setHarnessPrefix(prefix); sync(); });
      row.appendChild(b);
    }
    sync();
    return row;
  },

  _menuEl: null,
  _menuUndismiss: null, // dismissPop's teardown, live while the menu is up
  closeModelMenu() {
    if (!this._menuEl) return;
    this._menuEl.remove();
    this._menuEl = null;
    this._menuUndismiss();
    this._menuUndismiss = null;
  },
  /* `only` ('openrouter' | 'openai' | 'codex' | 'grok' | 'kiro' | 'cursor' | 'local')
   * narrows the
   * list to one upstream — the + Agent menu's per-provider rows — and drops
   * the harness toggle where it does not apply (only OpenRouter and local rows
   * have a CLI to choose). Omitted, every installed upstream is listed. */
  openModelMenu(anchorEl, onPick, { extra = [], only = null } = {}) {
    this.closeModelMenu();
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
      .concat(this.localModels.map((m) => ({
        from: 'local',
        slug: LOCAL_PREFIX + m.id,
        text: m.id,
        tip: 'Local endpoint' + (m.ctx ? ` · ${Math.round(m.ctx / 1000)}k context` : '') + ' · free',
      })))
      .concat(this.codexModels.map((m) => ({
        // the harness row above decides which CLI this becomes: Codex itself,
        // or opencode/pi on their own ChatGPT login (withHarness)
        from: 'codex',
        slug: CODEX_PREFIX + m.id,
        text: m.id,
        tip: m.label + (m.ctx ? ` · ${Math.round(m.ctx / 1000)}k context` : '')
          + ' · on your ChatGPT subscription',
      })))
      .concat(this.grokModels.map((m) => ({
        // and the same one upstream over: Grok itself, or opencode/pi on
        // their own x.ai login
        from: 'grok',
        slug: GROK_PREFIX + m.id,
        text: m.id,
        tip: m.label + (m.ctx ? ` · ${Math.round(m.ctx / 1000)}k context` : '')
          + ' · on your X subscription',
      })))
      .concat(this.kiroModels.map((m) => ({
        // one CLI only — withHarness leaves a 'kiro:' value alone
        from: 'kiro',
        slug: KIRO_PREFIX + m.id,
        text: m.id,
        tip: m.label + (m.ctx ? ` · ${Math.round(m.ctx / 1000)}k context` : '') + ' · on your Kiro plan',
      })))
      .concat(this.cursorModels.map((m) => ({
        // one CLI only — withHarness leaves a 'cursor:' value alone
        from: 'cursor',
        slug: CURSOR_PREFIX + m.id,
        text: m.id,
        tip: m.label + ' · on your Cursor plan',
      })))
      .concat(this.openaiModels.map((m) => ({
        // withHarness leaves an 'oai:' value alone — the toggle above the
        // list does not apply to a model only the clean agent can reach
        from: 'openai',
        slug: OPENAI_PREFIX + m.id,
        text: m.id,
        tip: m.label
          + (m.ctx ? ` · ${Math.round(m.ctx / 1000)}k context` : '')
          + ` · ${fmtM(m.in)} in · ${fmtM(m.out)} out`,
      })))
      .concat(this.models.map((m) => ({
        // 'oc:' is only the spelling withHarness rewrites from — the toggle
        // decides the CLI, exactly as it does for the local rows above
        from: 'openrouter',
        slug: 'oc:' + m.id,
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
    if (!only || only === 'openrouter' || only === 'local') menu.appendChild(this._harnessRow());
    else if (only === 'codex' || only === 'grok') menu.appendChild(this._harnessRow(only));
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
          this.closeModelMenu();
          // a catalog row is a slug in one of the two upstream spellings; the
          // toggle above the list says which CLI it becomes
          onPick(m.slug ? this.withHarness(m.slug, this.harnessPrefix()) : m.value);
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
      if (e.key === 'Escape') { e.stopPropagation(); this.closeModelMenu(); }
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
    this._menuEl = menu;
    // Escape goes through dismissPop rather than the input's own handler: that
    // one only fires while the input has focus, and Escape after a list click
    // fell through to whatever ESCAPABLE surface sat underneath
    this._menuUndismiss = dismissPop(menu, () => this.closeModelMenu(), { esc: true });
  },
};

(() => {
  const $ = (id) => document.getElementById(id);

  function render(st) {
    const s = $('or-status');
    const err = $('or-error');
    if (!st) { s.textContent = ''; err.hidden = true; return; }
    // errors get a full-width line under the row — squeezed next to the input
    // they ellipsized into "⚠ that d…"; the inline span keeps only the short
    // happy-path status ("312 models" — the placeholder already says "no key")
    err.textContent = st.error ? '⚠ ' + st.error : '';
    err.hidden = !st.error;
    s.textContent = st.configured ? st.models + ' models' : '';
    // one control set at a time: the input to enter a key, or refresh/forget
    $('or-key-input').hidden = st.configured;
    $('or-key-save').hidden = st.configured;
    $('or-key-refresh').hidden = !st.configured;
    $('or-key-clear').hidden = !st.configured;
    if (!st.error) window.dispatchEvent(new CustomEvent('openrouter:changed', { detail: st }));
  }

  async function save() {
    const key = $('or-key-input').value.trim();
    if (!key) return;
    $('or-status').textContent = 'fetching catalog…';
    const st = await window.swarm.openrouterSetKey(key);
    if (!st.error) $('or-key-input').value = '';
    render(st);
  }

  function init() {
    window.swarm.openrouterStatus().then(render);
    // a key saved *or a catalog refreshed* this session reaches the pickers
    // without a restart: the catalog just landed in config, re-read it and
    // install over whatever was there
    window.addEventListener('openrouter:changed', (e) => {
      if (e.detail && e.detail.configured && e.detail.models) {
        window.swarm.getConfig().then((cfg) => OpenRouterUI.install(cfg.openrouterModels || []));
      }
    });
    $('or-key-save').addEventListener('click', save);
    $('or-key-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
    $('or-key-refresh').addEventListener('click', async () => {
      $('or-status').textContent = 'fetching catalog…';
      render(await window.swarm.openrouterRefresh());
    });
    $('or-key-clear').addEventListener('click', () => {
      Confirm.armOrFire($('or-key-clear'), 'or-key-clear', async () => {
        render(await window.swarm.openrouterClearKey());
      });
    });
    // the Ctrl+N provider setting — options are static in index.html
    const provSel = $('newagent-provider-sel');
    provSel.value = localStorage.getItem('swarmeye.newAgentProvider') || 'ask';
    provSel.addEventListener('change', () => OpenRouterUI.applyNewAgentProvider(provSel.value));
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();

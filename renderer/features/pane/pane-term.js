/* ---- Pane: the terminal ----
 *
 * Split out of pane.js's constructor. The xterm instance and its addons, the
 * key, mouse, wheel, drop and paste handlers on it, the search row, and the
 * methods that only touch the terminal: the GPU renderer and its glyph atlas,
 * cell hit-testing, search, font, refit.
 * The constructor calls buildSearchRow and buildTerm in its original order.
 */

import { elt } from '../../lib/dom.js';
import { Icons } from '../../lib/icons.js';
import { ATLAS_CLEAR_MIN_MS, ATLAS_PAGE_LIMIT, MAX_WEBGL_PANES, MENU_OPTION_RE, droppedPaths, livePanes, webglPanes } from './pane-const.js';
import { activeFontSize, activeFontWeight, activeMinContrast, activeMonoFont, activeXtermTheme, boldFor, setDefaultFontSize } from './pane-theme.js';
import { Pane } from './pane.js';

/* The glyph-atlas counters behind attachWebgl and redrawGlyphs. They are per
 * swarm, not per pane: xterm hands every terminal sharing a font, theme and
 * cell size the *same* texture atlas (acquireTextureAtlas), so pages one pane
 * fills are pages every other pane draws from, and a clear anywhere is a clear
 * everywhere. The limits they are measured against are in pane-const.js with
 * the rest of the vocabulary; the counters are here because this is the only
 * file that moves them. */
let atlasPages = 0;
let atlasClearedAt = 0;
let atlasRebuild = 0; // rAF handle while a rebuild is already scheduled

Object.assign(Pane.prototype, {
  /* The search row's DOM (hidden until toggled). Returns its three buttons,
   * which buildTerm wires once the search addon exists. */
  buildSearchRow() {
    this.searchEl = elt('div', 'pane-search');
    this.searchEl.style.display = 'none';
    this.searchInput = document.createElement('input');
    this.searchInput.placeholder = 'search';
    this.searchInput.spellcheck = false;
    const btn = (iconName, tip) => {
      const b = elt('button');
      b.innerHTML = Icons.markup(iconName);
      b.dataset.tip = tip;
      b.setAttribute('aria-label', tip);
      return b;
    };
    const sPrev = btn('chevron-up', 'Previous match');
    const sNext = btn('chevron', 'Next match');
    const sClose = btn('close', 'Close search (Esc)');
    this.searchEl.append(this.searchInput, sPrev, sNext, sClose);
    return { sPrev, sNext, sClose };
  },

  /* The xterm instance, its addons and every listener on the terminal,
   * in the order the constructor always registered them. */
  buildTerm(session, handlers, { sPrev, sNext, sClose }) {
    this.term = new Terminal({
      // the pty is spawned at 100×30 (see createSession / _launch), and refit()
      // can't correct that until the pane is on screen — an agent started in a
      // workspace nobody is looking at would otherwise take 100-column rows
      // into xterm's 80×24 default and mangle its buffer for good
      cols: 100,
      rows: 30,
      theme: activeXtermTheme,
      // per-cell readability on the light themes — see the pass above
      minimumContrastRatio: activeMinContrast,
      // opaque, so the glyph atlas gets subpixel antialiasing — see paneTheme
      allowTransparency: false,
      fontFamily: activeMonoFont,
      fontSize: activeFontSize,
      fontWeight: activeFontWeight,
      fontWeightBold: boldFor(activeFontWeight),
      lineHeight: 1.15,
      cursorBlink: true,
      // a finished worker's report falls back on this buffer (see
      // getBufferText below) — too small a cap silently evicts the start of a
      // long session before it ever gets captured
      scrollback: 20000,
      allowProposedApi: true,
      // native OSC 8 hyperlinks (an agent can re-open a full link span on
      // every row a long URL wraps across) — without this, xterm's built-in
      // fallback is a confirm() dialog plus window.open, which does nothing
      // useful in Electron. WebLinksAddon below covers plain-text URLs; this
      // covers OSC 8 ones the same way.
      linkHandler: {
        activate: (_event, uri) => window.swarm.openExternal(uri),
      },
    });
    this.fit = new FitAddon.FitAddon();
    this.term.loadAddon(this.fit);
    this.search = new SearchAddon.SearchAddon();
    this.term.loadAddon(this.search);
    this.term.loadAddon(new WebLinksAddon.WebLinksAddon((e, uri) => window.swarm.openExternal(uri)));

    // clicking a numbered menu line (e.g. Claude's "1. Yes  2. No" prompts)
    // sends that option's digit key to the pty, same as typing it
    this.term.registerLinkProvider({
      provideLinks: (lineNum, callback) => {
        const line = this.term.buffer.active.getLine(lineNum - 1);
        const text = line && line.translateToString(true);
        const m = text && MENU_OPTION_RE.exec(text);
        if (!m) return callback(undefined);
        callback([{
          range: { start: { x: m[1].length + 1, y: lineNum }, end: { x: text.length + 1, y: lineNum } },
          text: m[2],
          activate: () => {
            if (this.exited) return;
            window.swarm.writeSession(session.id, m[2]);
          },
        }]);
      },
    });

    // a TUI can switch on terminal mouse reporting (DECSET 1000/1002/1006…),
    // which would make xterm hand every click to the app — breaking text
    // selection, copy, and both link providers above. Nothing here wants raw
    // mouse reporting — clicks are handled client-side, and the one event tmux
    // does act on (the wheel) is synthesized by the wheel listener below — so
    // swallow the requests and keep the mouse local.
    const MOUSE_DECSET = new Set([9, 1000, 1001, 1002, 1003, 1005, 1006, 1015, 1016]);
    for (const final of ['h', 'l']) {
      this.term.parser.registerCsiHandler({ prefix: '?', final }, (params) =>
        params.every((p) => MOUSE_DECSET.has(p)));
    }

    this.term.open(this.termEl);

    // GPU renderer; falls back to the DOM renderer on failure/context loss
    this.webgl = null;
    this.rendererDropped = false; // true while a hidden pane's context is released (see dropRenderer)
    this.attachWebgl();

    // attention: terminal bell, plus OSC 9 / OSC 777 desktop-notification sequences
    this.term.onBell(() => this.flagAttention());
    this.term.parser.registerOscHandler(9, () => { this.flagAttention(); return true; });
    this.term.parser.registerOscHandler(777, () => { this.flagAttention(); return true; });

    // shortcuts are executed by the document-level handler; returning false
    // here just keeps xterm from also acting on the keystroke
    this.term.attachCustomKeyEventHandler((e) => {
      // Ctrl+C with an active selection copies it (Windows Terminal
      // convention) instead of interrupting the agent — xterm itself has no
      // copy path for Ctrl+C: it would send ^C to the pty and clear the
      // selection, making copying from a pane impossible. Interrupt still
      // works with nothing selected (or after a click to deselect).
      if (e.type === 'keydown' && e.code === 'KeyC' && e.ctrlKey
          && !e.shiftKey && !e.altKey && !e.metaKey && this.term.hasSelection()) {
        window.swarm.copyText(this.term.getSelection());
        this.term.clearSelection();
        return false;
      }
      // Ctrl+V pastes on Windows, the other half of that convention. xterm
      // maps Ctrl+V to ^V and calls preventDefault on the keystroke, which
      // also cancels Chromium's own paste — so nothing ever reached the
      // agent. Returning false leaves the default action alone: the browser
      // pastes into xterm's textarea and xterm's paste handler writes it to
      // the pty (bracketed when the TUI asked for it). macOS is untouched —
      // ⌘V is already native there, and Ctrl+V stays a literal ^V.
      if (e.type === 'keydown' && e.code === 'KeyV' && e.ctrlKey
          && !e.altKey && !e.metaKey && !window.swarm.isMac) {
        return false;
      }
      // Shift+Insert, the other terminal paste key. Nothing native to lean
      // on here — xterm turns Insert into an escape sequence — so read the
      // clipboard and paste it, and cancel the keystroke so a browser that
      // does bind Shift+Insert cannot paste a second copy.
      if (e.type === 'keydown' && e.code === 'Insert' && e.shiftKey
          && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault();
        this.pasteClipboard();
        return false;
      }
      return !handlers.onShortcut(e);
    });

    this.term.onData((data) => {
      if (this.exited) return;
      this.lastInputAt = Date.now();
      this.clearAttention();
      this.captureInitialCommand(data);
      window.swarm.writeSession(session.id, data);
    });

    // Wheel over the output scrolls the agent's history; over the input box
    // at the bottom it stays Up/Down, which is what cycles previous prompts.
    //
    // xterm's own scrollback is empty here — the tmux attach client paints on
    // the alternate buffer — and its alternate-scroll fallback turns every
    // notch anywhere into an Up/Down keypress, which is why scrolling used to
    // walk the prompt history instead of the transcript. tmux holds the real
    // scrollback, so forward the notch to it as an SGR mouse event (see
    // WHEEL_LINES in sessions.js). Without tmux there is no alternate buffer
    // and xterm's native scrollback works — leave that case alone.
    //
    // The report carries the real cell, column included: tmux only reads the
    // coordinates to pick a pane, but a harness that asked for the mouse gets
    // the event forwarded and hit-tests it against its own layout. opencode
    // ignores a notch on column 1 — its transcript starts further right — and
    // scrolls on one over the text, which is why a hardcoded column 1 scrolled
    // Claude panes but not opencode ones.
    this.termEl.addEventListener('wheel', (e) => {
      if (this.exited || this.term.buffer.active.type !== 'alternate') return;
      e.preventDefault();
      e.stopPropagation(); // capture phase: keep xterm from also alt-scrolling
      this.lastInputAt = Date.now(); // tmux repaints on scroll — not agent activity
      const up = e.deltaY < 0;
      const [col, row] = this.cellAt(e.clientX, e.clientY);
      if (row >= this.inputBoxTop()) {
        window.swarm.writeSession(session.id, up ? '\x1b[A' : '\x1b[B');
        return;
      }
      window.swarm.writeSession(session.id, `\x1b[<${up ? 64 : 65};${col + 1};${row + 1}M`);
    }, { capture: true, passive: false });

    const sGo = (forward) => {
      const q = this.searchInput.value;
      if (!q) return;
      if (forward) this.search.findNext(q); else this.search.findPrevious(q);
    };
    this.searchInput.addEventListener('input', () => {
      const q = this.searchInput.value;
      if (q) this.search.findNext(q, { incremental: true });
    });
    this.searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { sGo(!e.shiftKey); e.preventDefault(); }
      if (e.key === 'Escape') { this.toggleSearch(false); e.preventDefault(); }
      e.stopPropagation();
    });
    sPrev.addEventListener('click', () => sGo(false));
    sNext.addEventListener('click', () => sGo(true));
    sClose.addEventListener('click', () => this.toggleSearch(false));

    this.el.addEventListener('mousedown', () => {
      document.querySelectorAll('.pane.focused').forEach((p) => p.classList.remove('focused'));
      this.el.classList.add('focused');
      this.clearAttention();
      handlers.onFocus(this);
    });

    // dropping files/images onto the terminal pastes their paths for the agent
    this.termEl.addEventListener('dragover', (e) => {
      if (![...e.dataTransfer.types].includes('Files')) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = this.exited ? 'none' : 'copy';
      this.el.classList.toggle('file-drop', !this.exited);
    });
    this.termEl.addEventListener('dragleave', () => this.el.classList.remove('file-drop'));
    this.termEl.addEventListener('drop', (e) => {
      this.el.classList.remove('file-drop');
      if (![...e.dataTransfer.types].includes('Files')) return;
      e.preventDefault();
      if (this.exited) return;
      const paths = droppedPaths(e);
      if (!paths.length) return;
      // paste, not raw write: respects bracketed-paste mode in the TUI
      this.term.paste(paths.join(' ') + ' ');
      this.focus();
    });

    // Cmd+V / Ctrl+V of a screenshot: xterm only takes text/plain, so an
    // image clipboard would otherwise vanish. Capture so we beat xterm's
    // textarea; text still goes through as a normal paste. Chromium does not
    // always put the image on clipboardData.items, so an empty text paste
    // asks main to read the native clipboard.
    this.termEl.addEventListener('paste', (e) => {
      if (this.exited) return;
      if (e.clipboardData && e.clipboardData.getData('text/plain')) return;
      e.preventDefault();
      e.stopPropagation();
      this.pasteClipboardImage();
    }, true);

    // right-click pastes (the Windows Terminal convention): a pane has no
    // context menu of its own for it to compete with, and the selection is
    // left alone so Ctrl+C still copies it
    this.termEl.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      this.pasteClipboard();
    });

    let fitTimer = null;
    this.observer = new ResizeObserver(() => {
      clearTimeout(fitTimer);
      fitTimer = setTimeout(() => this.refit(), 50);
    });
    this.observer.observe(this.termEl);
  },

  /* Take xterm's GPU renderer, or leave the DOM one in place if the context
   * can't be had. A lost context detaches it exactly the way dropRenderer
   * does, so restoreRenderer can come back for it later.
   *
   * The GPU renderer keeps rasterised glyphs in a texture atlas of a few pages,
   * and once it runs out of pages it merges the least-used ones. That merge has
   * an upstream bug: glyphs that lived on a merged page come back blank, and
   * the pane then draws a screen with, say, every bold `f` missing — a long
   * colourful agent answer in one big pane is exactly what fills the atlas
   * (seen for real on 2026-08-14). Nothing is wrong with the buffer, only with
   * the GPU's cache of already-drawn characters, so the answer is to throw that
   * cache away before the merging starts and let the visible cells rasterise
   * again. A page is only added when the previous one fills, which makes the
   * addon's own page event the cheapest possible signal — no timer, and nothing
   * at all for a pane whose output is modest. */
  attachWebgl() {
    if (this.webgl) return;
    /* Over budget (MAX_WEBGL_PANES): stay on the DOM renderer rather than
     * asking for a context Chromium would answer by killing someone else's.
     * Marked dropped, so the reclaim pass in app.js can hand this pane a
     * context the moment one is free. */
    if (webglPanes.size >= MAX_WEBGL_PANES) { this.rendererDropped = true; return; }
    try {
      const webgl = new WebglAddon.WebglAddon();
      webgl.onContextLoss(() => {
        try { webgl.dispose(); } catch { /* already gone */ }
        webglPanes.delete(this);
        this.webgl = null;
        this.rendererDropped = true; // free to come back when the pass next runs
      });
      webgl.onAddTextureAtlasCanvas(() => {
        if (++atlasPages < ATLAS_PAGE_LIMIT) return;
        if (Date.now() - atlasClearedAt < ATLAS_CLEAR_MIN_MS) return; // never thrash
        atlasPages = 0;
        atlasClearedAt = Date.now();
        this.redrawGlyphs(); // scheduled onto the next frame there
      });
      this.term.loadAddon(webgl);
      this.webgl = webgl;
      webglPanes.add(this);
    } catch { /* DOM renderer it is */ }
  },

  /* Drop the GPU glyph cache and draw the visible rows again. Safe at any
   * time — it costs one re-rasterisation of what is on screen, which is what
   * changing the font size already does.
   *
   * Every pane goes through it, not just this one, because the atlas behind it
   * is shared (see the counters in pane-const.js). A pane that did not ask for
   * the clear keeps a render model whose cells still point at the coordinates
   * their glyphs used to sit on, and its renderer re-rasterises a cell only
   * when the model says it changed — so it goes on drawing whatever landed on
   * those coordinates afterwards, i.e. shredded fragments of other characters
   * (seen for real on 2026-08-14). Clearing every pane's model in the same
   * frame is what makes them all come back correct: no pane can re-fill the
   * atlas until the loop is done and rendering resumes on the next frame. */
  redrawGlyphs() {
    if (!this.webgl || atlasRebuild) return;
    atlasRebuild = requestAnimationFrame(() => {
      atlasRebuild = 0;
      for (const pane of livePanes) {
        if (!pane.webgl) continue;
        try { pane.webgl.clearTextureAtlas(); } catch { /* addon disposed under us */ }
        try { pane.term.refresh(0, pane.term.rows - 1); } catch { /* terminal gone */ }
      }
    });
  },

  /* ---- wheel scrolling (see the wheel listener above) ---- */

  /* 0-based terminal cell [col, row] under a viewport point. Both the screen
   * element and its rect are cached: this runs once per wheel notch — around a
   * hundred a second on a trackpad flick — and getBoundingClientRect forces a
   * layout flush. refit() drops the rect, which covers everything that moves
   * or resizes the terminal. */
  cellAt(x, y) {
    const screen = this.screenEl || (this.screenEl = this.termEl.querySelector('.xterm-screen'));
    if (!screen) return [0, 0];
    const r = this.screenRect || (this.screenRect = screen.getBoundingClientRect());
    const col = Math.floor((x - r.left) / (r.width / this.term.cols));
    const row = Math.floor((y - r.top) / (r.height / this.term.rows));
    return [Math.min(this.term.cols - 1, Math.max(0, col)),
      Math.min(this.term.rows - 1, Math.max(0, row))];
  },

  /* ---- search ---- */

  toggleSearch(show = this.searchEl.style.display === 'none') {
    this.searchEl.style.display = show ? '' : 'none';
    if (show) {
      this.searchInput.focus();
      this.searchInput.select();
    } else {
      this.search.clearDecorations();
      this.term.focus();
    }
    requestAnimationFrame(() => this.refit());
  },

  setFontSize(px) {
    const size = Math.max(8, Math.min(24, px));
    if (size === this.term.options.fontSize) return;
    this.term.options.fontSize = size;
    setDefaultFontSize(size); // pane-theme.js owns the value and its storage
    this.refit();
  },

  setFontWeight(weight) {
    if (weight === this.term.options.fontWeight) return;
    this.term.options.fontWeight = weight;
    this.term.options.fontWeightBold = boldFor(weight);
    this.refit(); // a heavier face can measure a hair wider
  },

  refit() {
    this.screenRect = null; // the terminal moved or resized — see cellAt
    if (!this.el.isConnected) return;
    this.writeSeq++;
    try {
      this.fit.fit();
      // ...and rebuild the glyph atlas while we are redrawing anyway: this is
      // what makes resizing the window cure a pane already showing the blank
      // glyphs described in attachWebgl, which is what anyone would try first
      this.redrawGlyphs();
      if (!this.exited) {
        this.handlers.onResize(this, this.term.cols, this.term.rows);
      }
    } catch { /* pane momentarily hidden */ }
  },

  /* Give up this pane's GPU renderer while nobody is looking at it (app.js
   * arms this for panes in a workspace that has been off screen a while).
   * Chromium caps a page at ~16 live WebGL contexts, and every pane in every
   * workspace holds one — past that the oldest start getting killed under the
   * running app. xterm falls straight back to its DOM renderer, so the buffer,
   * the scrollback and the pty are all untouched; the only thing lost is the
   * GPU acceleration of a terminal that isn't on screen. */
  dropRenderer() {
    if (!this.webgl) return;
    try { this.webgl.dispose(); } catch { /* crashy addon */ }
    webglPanes.delete(this);
    this.webgl = null;
    this.rendererDropped = true;
  },

  /* ... and take it back when the pane is on screen again. */
  restoreRenderer() {
    if (!this.rendererDropped) return;
    this.rendererDropped = false;
    if (this.exited) return;
    this.attachWebgl();
  }
});

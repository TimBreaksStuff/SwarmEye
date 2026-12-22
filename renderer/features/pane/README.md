# `renderer/features/pane/`

An agent pane.

The terminal, its header and everything drawn on it. Eleven ES modules, one of
which is only a front door.

| Concern | File |
|---|---|
| status, attention, prompts, subagents, hooks | `pane-status.js` |
| cost & context, generation speed, model/effort chips | `pane-usage.js` |
| git chip, branch menu, model picker | `pane-git.js` |
| palettes, light-theme contrast, font | `pane-theme.js` |
| Settings mirrors, mode/model/effort tables | `pane-const.js` |
| header row DOM, last-command row, rename, split buttons | `pane-header.js` |
| xterm and its listeners, search row, WebGL/glyph atlas, font, refit | `pane-term.js` |
| the class: constructor steps, mode steering, write/focus/close, statics | `pane.js` |
| the front door that guarantees the mixins are on | `index.js` |

**Import `Pane` from `index.js`, never from `pane.js`.** The class in `pane.js`
has no header, no terminal, no `syncStatus`, no usage panel and no git chip:
those are `Object.assign(Pane.prototype, …)` mixins in separate files, and `index.js`
exists to import them before it re-exports the class. This used to be a matter
of getting the `<script>` order right in `index.html`, with a comment asking
nicely; a module's imports are evaluated before its body, so now it is enforced.

The mixin files import `pane.js` directly rather than `index.js`, because
importing the front door from behind it would be a cycle.

## Files

`index.js`, `lifecycle.js`, `pane-const.js`, `pane-git.js`, `pane-header.js`, `pane-scan.js`, `pane-status.js`, `pane-term.js`, `pane-theme.js`, `pane-usage.js`, `pane.js`, and six sheets (below)

**The constructor is a sequence of build steps, and its order is load-bearing**
(DOM insertion, listener registration, which fields exist when): state, then
`buildHeader`, `buildSearchRow`, `buildSubheader`, `buildUsagePanel`,
`buildTerm` — in `pane-header.js`, `pane-term.js` and `pane-usage.js`. It was one
690-line body; each step is that body's code, moved verbatim. Add to the step
that owns the DOM, not a new one at the end.

`pane-scan.js` is what the pane reads off the bottom of its own terminal —
input box, permission mode, confirmed model and effort, focus pill — and the
dialogs it answers or closes; `scanBuffer()` runs it on every settled write.
A prototype mixin like the others.

`lifecycle.js` is what happens to a pane between its session being created
and its ✕: `mountPane(session)`, the `paneHandlers` every Pane calls back into
(close, restart, status changes and the worker completion they can mean), output
that arrives before its pane exists, `reattachPane`, and main's session events
(data, exit, hook state, git, worktree notices). `init({ state, grid,
syncChrome })` from `app.js`; the other areas' verbs are imported directly.

`pane.css` used to carry `.app-tooltip` too. The hover tooltip is
`lib/tooltip.js`'s, not the pane's, so it moved to `lib/tooltip.css` — which
loads immediately after `pane-flat.css`, exactly where those rules were.

### Sheets

One sheet cut into six **consecutive** pieces, linked in this order in
`index.html` — together they are the old `pane.css` byte for byte (plus one
header comment each), so the cascade is unchanged. Never reorder the links or
move a rule from one piece to another without `style-snapshot --cascade`.

| Sheet | Holds |
|---|---|
| `pane.css` | the grid, gutters, the free canvas and its resize frames, the pane box, header and subheader rows |
| `pane-usage.css` | the bottom usage panel (context, spend, burn pills) |
| `pane-header.css` | the status dot, role and scope chips, title, badge, header buttons, permission-mode select, rename in place |
| `pane-term.css` | the per-pane search row, the terminal box, maximize mode |
| `pane-chips.css` | the git chip and branch menu, model and effort chips, hook status, detached panes, drag-to-swap, file drop |
| `pane-flat.css` | the flat pane — the rules the ponytail sweep moved out of `chrome-clean.css`, appended where that sheet sat |

Its tail, **the agent window** section, is the 3.19 redesign of the chrome
around the terminal. The header runs avatar (initial plus the status dot on its
corner, `.pane-avatar`), name over sub-line (`.pane-name`: the title plus the harness
and model that `syncModelChip` writes), pills, then `Mode` and the actions. The title
is no longer a direct child of `.pane-header`, so anything inserted "before the
title" goes before `.pane-name`. The row never wraps and must fit: the name
holds its width (capped at 40%), the pills stand at `--ctl-h-xs` and the long
ones give way to a readable floor with an ellipsis — the hook status first,
then the branch — and a header under 640px drops the readings it can spare
whole (status sentence, subagents, role, scope label, an orchestrator lead's
workers chip). A new header chip joins that list, or it can push Mode and the
actions off the pane. With one pane (`#grid.single`, or a maximized
one) the pane fills the main area with no padding, frame or far-edge handles.
The transcript is xterm's, so none of it is restyled.

`pane-flat.css` restyles the header, chips, usage panel and actions again, so
one sub-part (say the git chip) has rules in its own sheet *and* in
`pane-flat.css`. That split is the cascade's, not a filing mistake — leave it.

## Public interface

`Pane` from `index.js` — the class with its mixins applied, plus the
statics `app.js` needs to run the swarm (`Pane.applyRendererBudget`,
`Pane.DEFAULT_FONT_SIZE`). `setWorkspaceTag(ws | null)` is the "All agents"
overview's: a header tag naming the pane's workspace, styled in
`features/overview/overview.css`.

**The mode table is `pane-const.js`'s; the model and effort tables come from
`main/models.js` over `models:list` and `pane-const.js` fills them in place at
boot** (`boot.js` calls `installModels` before any feature module runs, because
the launch card and the Settings panel build their selects the moment they are
evaluated). The renderer used to keep its own copy of both lists — same values,
labels only here — so a new tier was two edits in two processes.

**The theme and font state is `pane-theme.js`'s.** Both are exported directly, and
the launch card, the orchestrator, OpenRouter and the Settings panel import them
from there — never off the `Pane` class, which imports `openrouter.js`: reading
them through the class is the cycle that once left `Pane` in the temporal dead
zone while a select was being built. There is one `MODELS` array, which is why
a catalog pushed into it appears in every picker.

The five Settings flags (`showInitialCommand`, `autoOrganize`, `skipPermissions`,
`showUsagePanel`, `usageWindow`) and the theme/font state have exported setters
in the file that declares them. `pane.js` used to assign to them across the file
boundary, which one shared script scope allowed and modules do not.

## Panes nobody is looking at

A pane in another workspace keeps running, unmounted. `features/grid/reclaim.js` tells each one
which side of that line it is on (`setOnScreen`), and three things follow:

- **The settle-time scan** (`scanBuffer`) still auto-accepts blocking dialogs,
  closes Claude Code's diff sidebar and refreshes the prompt options — an agent
  nobody is watching must not sit blocked, that panel costs half a terminal
  wherever it is, and the bell offers its buttons from anywhere — but leaves
  the header chips (mode, model, effort) until the pane is on screen again.
- **The GPU renderer** goes back after a minute off screen, and
  `Pane.applyRendererBudget` caps how many panes hold one at all
  (`MAX_WEBGL_PANES`): past it Chromium starts killing contexts under the
  running app, and a pane whose context was taken draws nothing.
- **Its pty output batches slower** — that half is main's (`queuePtyData`),
  driven by the same visible-set `app.js` computes here.

xterm itself already stops *rendering* a terminal that is off screen (its own
IntersectionObserver), so none of the above is about drawing.

## How to test

`npm start` with an agent running. Watch the status dot through a turn, open the
git chip and the model picker, resize the font with `Ctrl+±`. Paste a screenshot
into the pane: the prompt should receive a quoted path under the app's
`pasted/` folder, not an error from the harness.

The spend pill's third reading is the t/s one (`renderTps`): a local agent on
a llama.cpp endpoint must show `N t/s` beside its `$0.00` within a turn, and
its tooltip must say the *server* reported it; the same model run in opencode
or pi shows a lower, wall-clock number whose tooltip says so. A Claude agent
must show no speed and no divider for one — the pane's own numbers come from
`main/hooks/`, which writes none for a harness that reports no timing.

Moving a method between the mixin files is a cut-and-paste: **a class body
separates methods by nothing, an object literal needs commas.** Check that the
count of `^  }$` terminators still matches the count of method headers.

**Every header and footer `font-size` is `calc(Npx * var(--pane-chrome-text, 1))`.**
That covers the title, subline, pills, mode label and select, command row
(`pane.css`) and the usage strip, in `pane-header.css`, `pane-chips.css`,
`pane-flat.css`, `pane-usage.css` and `pane.css`. Settings' "Agent header & footer
text size" sets `--pane-chrome-text` on the root element (`settings.js`), so
only the text grows: buttons, the avatar and the bar heights keep their size.
A new header or footer rule writes its size the same way, or it ignores the
setting. Popovers (branch menu, in-pane search) and the terminal are not in that set.

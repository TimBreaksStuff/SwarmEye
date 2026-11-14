# `renderer/features/rail/`

The left rail and the top bar.

One area, two files: the workspace tiles, their right-click menu and the
gauges (`topbar.js`), and the fold-out agent rows under a tile (`wsagents.js`).
`rail.html` holds the markup of the one block that came later — the Grok usage
section; the rest of the rail is still in the shell.

The top bar's left-menu toggle (`#leftbar-toggle`, markup in `index.html`,
styled here) is wired in `features/settings/settings.js`, which owns the
expanded/collapsed state and its `swarmeye.leftbarStyle` key.

The cluster next to it (`#topbar-actions`) is styled here and owned in pieces:
the bell by `features/notifications/`, the Telegram button by
`features/telegram/`, whose fragment mounts between them.

`Topbar.renderWorkspaces` runs on the same beat as `syncChrome()` — several
times a second with a busy swarm — so everything on that path reconciles nodes
in place or guards on a signature. Never `innerHTML = ''` unconditionally here:
a wiped node also orphans the tooltip of whatever the cursor is resting on,
because Chromium fires no `mouseout` for a removed element.

A collapsed tile has room for one character: the live agent count while agents
run in that workspace, the workspace's initial when it is idle. The count badge
(`.rail-n`) only shows in the expanded rail, which is why the glyph carries it.

## The three usage sections

Anthropic and OpenRouter both draw a percentage: Claude's usage API reports how
much of a window is spent, OpenRouter reports credits bought against credits
used. The Grok section cannot, and that is a fact about x.ai rather than a gap
here — it reports no allowance figure for a subscription. So that block carries
figures instead: what this machine's grok sessions spent inside the current
usage period (Grok's own `costUsdTicks`, summed in `main/grok.js`), what today
cost, and the countdown to the reset. The one bar it can draw belongs to an
account with an on-demand cap, and stays hidden without one. It is also
expanded-rail only: the 57px rail is a column of mini bars and this section has
none.

Each of the three has its own ⌨ Options switch (`Topbar.setUsageSection`,
`'anthropic' | 'openrouter' | 'grok'`). Off takes the head and the rows out in
both menu sizes and stops that section's poll; on re-reads rather than waiting
out the five-minute interval. Neither of the two polled sections ever unhides
itself — no key and no catalog means it stays gone whatever the switch says.

## Files

`topbar.js`, `wsagents.js`, `rail.html`, `rail.css`

## Public interface

`Topbar.renderWorkspaces`, `.renderNotifications`, `.renderNotifPanel`,
`.updateAgentCap`, `.renderUsage`, `.setUsageSection`, `.fmtIn`;
`WsAgents.reset`, `.attach`, `.sync`. Classic scripts.

## How to test

`npm start` with several workspaces. Drag a tile to reorder, right-click for
the Add agents chips / Open folder / Start dev server / Rename / Remove, collapse the menu from the top bar's
panel button, and watch the gauges while agents run. A chip starts that many agents in the
workspace under the cursor — it becomes the selected one — and chips past the
free slots under the agent cap are greyed out. Open folder shows the workspace
in Explorer / Finder, and Start dev server selects the workspace and opens the
preview dock on it (`renderer/features/preview/`).

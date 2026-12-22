# `renderer/features/rail/`

The chrome around the grid: the dark icon rail at the window edge, the left
menu beside it, and the breadcrumb row over the main area. There is no top bar.

Its markup is `rail.html`, three templates mounted in three places: `iconrail`
(the logo, the left-menu toggle, Preview / Files / Skills / the bell / Telegram
/ Appearance, and Settings at the rail's foot), `leftbar-head` (the search
field's slot and the `+` New agent button, `#add-agent`) and `crumbs`
(`Workspaces / <name>` plus the WSL, Reattach-all and update chips). Every
button keeps the id its owning area looks it up by. The left menu's own frame —
`#leftbar`, the Workspaces head with its `+` Add workspace, `#workspaces` —
is still in the shell.

Two files: the workspace tiles, their right-click menu and the + Agent cap
state (`topbar.js`), and the fold-out agent rows under a tile (`wsagents.js`).
The rail also *holds* the usage sections and the bell, but draws neither: the
usage sections (markup `features/usage/usage.html`, drawing `usage-view.js`)
and the bell's docked panel (`features/notifications/`). The usage
sections' *styles* stay in this area's sheets (`rail-usage.css`,
`leftbar-flat.css`): they interleave with the rail's own rules on the same
properties, so no sheet outside the rail's run can keep the cascade order
(`style-snapshot --cascade` would not come back empty). The rest of the rail's
markup is still in the shell.

The rail's left-menu toggle (`#leftbar-toggle`, markup in `rail.html`,
styled here) is wired in `features/settings/settings.js`, which owns the
expanded/collapsed state and its `swarmeye.leftbarStyle` key.

The buttons under it (`#iconrail-actions`) are styled here and owned in
pieces: the bell by `features/notifications/`, the Telegram button by
`features/telegram/`, whose fragment mounts after the bell. Their popovers open
to the rail's right (`placePop`'s `beside`, `renderer/lib/`).

The rail is dark in every theme: `--rail-bg`, `--rail-icon`, `--rail-hover`,
`--rail-icon-hover`, `--rail-active` and `--rail-icon-active` are set per theme in
`styles/tokens.css` and `native-mac.css`, beside `--sidebar` (the left menu)
and `--card` (the search field, the usage card, the launch card). The active
pair is the one tinted by the theme: a green glow in the dark default and Light,
the accent mixed toward white in the other light themes, teal in Native Apple
style. `--rail-icon-active` is also the focus ring.

Rail icons are a duotone set: a 1.6 stroke over a `currentColor` fill at reduced
opacity, drawn at 22px, all coloured by the button's `color`. A button that
opens a dock or view (Preview, Files, Skills, Settings) gets `.active` and
`aria-pressed` from its owning area. The bell and the Telegram plane carry two
icons each (`.ic-on` / `.ic-off`); their own sheets pick one for muted or
paused.

`renderWorkspaces` runs on the same beat as `syncChrome()` — several
times a second with a busy swarm — so everything on that path reconciles nodes
in place or guards on a signature. Never `innerHTML = ''` unconditionally here:
a wiped node also orphans the tooltip of whatever the cursor is resting on,
because Chromium fires no `mouseout` for a removed element.

Each workspace tile carries its identity colour (`--ws`, from
`main/wscolors.js`): a dot before the name in the expanded rail, a bar on the
left edge of the collapsed tile. The right-click menu's Colour row changes it.
The "All agents" row above the list is `features/overview/`'s, not this
area's; while it is on, `renderWorkspaces` is handed no selected id.

A collapsed tile has room for one character: the live agent count while agents
run in that workspace, the workspace's initial when it is idle. The count badge
(`.rail-n`) only shows in the expanded rail, which is why the glyph carries it.

## Files

`topbar.js`, `wsagents.js`, `rail.html`, and seven sheets.

One sheet cut into seven **consecutive** pieces, linked in this order in
`index.html`. Never reorder the links or move a rule from one piece to another
without `style-snapshot --cascade`.

| Sheet | Holds |
|---|---|
| `rail.css` | the main column, the left menu box, workspace tiles, attention, badges, expanded tile rows, drag to reorder |
| `rail-agents.css` | the fold-out agent rows under a tile, the tile's right-click menu |
| `rail-controls.css` | workspace identity colour, rename in place, `.pill` |
| `rail-usage.css` | the usage widget (mini bars) and the radial gauges |
| `iconrail.css` | the dark icon rail, the breadcrumb row and its chips |
| `leftbar-flat.css` | the flat left bar: its top row and + New agent, the Workspaces head, and the usage card (Anthropic / OpenRouter / Grok) at its foot |
| `leftbar-rows-flat.css` | the flat left bar's rows and the collapsed rail |

The two `*-flat.css` sheets restyle what the first four set up, so the usage
bars and the tiles each have rules in two places. That split is
the cascade's, not a filing mistake — leave it.

## Public interface

`topbar.js`: `renderWorkspaces`, `updateAgentCap`. `wsagents.js`:
`WsAgents.reset`, `.attach`, `.sync`. ES modules.

## How to test

`npm start` with several workspaces. Drag a tile to reorder, right-click for
the Add agents chips / Colour / Open folder / Start dev server / Rename / Remove, collapse the menu from the icon rail's
panel button, and watch the gauges while agents run. A chip starts that many agents in the
workspace under the cursor — it becomes the selected one — and chips past the
free slots under the agent cap are greyed out. Open folder shows the workspace
in Explorer / Finder, and Start dev server selects the workspace and opens the
preview dock on it (`renderer/features/preview/`).

**Every `font-size` in the left-menu sheets (and the search field's two in `search/search.css`) is `calc(Npx * var(--leftbar-text, 1))`.**
Settings' "Left menu text size" sets `--leftbar-text` on `#leftbar`
(`settings.js`), so the text grows and the menu keeps its width. A new
left-menu rule writes its size the same way, or it ignores the setting.
`iconrail.css` is not in that set: the rail scales by zoom ("Icon rail size").

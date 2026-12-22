# `renderer/features/launcher/`

The empty-workspace launch card.

What a workspace with no agents shows: how many to start, on which provider
and model, at what effort, in which scope. Its picks ride the one-launch
`launch` channel rather than changing any default.

## Files

`launcher.js` · `launcher.css`

The sheet used to be the `EMPTY WORKSPACE: LAUNCH CARD` block at the end of
`styles/chrome-clean.css`. It took chrome-clean's half as well as `app.css`'s,
so it loads at slot 5 — immediately after chrome-clean.css, which is where
those rules sat and where they still have to win from.

## Public interface

`Launcher.init(host, headline, hint, onLaunch, openOptions)` (`openOptions` is what the "over your limit" line's link calls) and `Launcher.getSettings()`
→ `{ model, effort, focus, startMode, scope, workspaceId }`. An ES module.

`Launcher.sync({ workspace, free, workspaces })`: `workspaces` is the "All
agents" overview's whole list (`features/overview/`). It shows the Workspace
field, opening on `workspace`, and the Scope field then offers the picked
workspace's folders. Outside the overview it is null and the field is hidden.

The Harness field follows the Provider: the three OpenRouter CLIs (clean,
opencode, pi) for an OpenRouter or local model, and on either subscription that
subscription's own CLI in the clean agent's slot — codex / opencode / pi,
grok / opencode / pi (`features/models/model-menu.js` `subHarnesses`). opencode and pi reach a
subscription on a login of their own (`opencode auth login`, `/login` inside
pi); the card offers them whether or not one exists, because SwarmEye cannot
see those logins — a missing one is that CLI's sign-in screen in the pane.

## How to test

`npm start`, select a workspace with no agents. Change the pickers, press
the launch button, and check the resulting command with
`ps -eo args | grep swarmeye_` — Provider *SuperGrok / X Premium* with Harness
*opencode* must come out as `opencode --model xai/<slug>` (v2: `opencode mini --standalone --model xai/<slug>`), and with *pi* as
`pi --provider xai --model <slug>`.

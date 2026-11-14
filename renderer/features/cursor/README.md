# `renderer/features/cursor/`

The **Cursor CLI** row in ⌨ Options → Model providers: agents that run in `cursor-agent`
itself, on the user's **Cursor plan**. Its models then appear in every model
picker under **Cursor** and in the launch card's Provider list as *Cursor*.
`main/cursor.js` is the other half, `agent/cursor-agent.js` the wrapper that
makes such a pane a normal SwarmEye pane.

| File | What it is |
|---|---|
| `cursor.js` | the row — the install/sign-in state, Connect / ↻ / ✕ |

Same shape as `features/kiro/` (and `features/codex/`, whose README says why
the row has no input). **Connect** runs `cursor-agent models` and keeps every
model it lists, the `-fast` and effort variants included; ✕ forgets the cached
list and never touches the login.

## Public interface

None. The markup is in `features/settings/settings.html` (`#cursor-status`,
`#cursor-connect`, `#cursor-refresh`, `#cursor-clear`, `#cursor-error`);
`app.js` imports this file for its side effect. It talks to
`window.swarm.cursor*` (`main/ipc/cursor.js`) and hands its models to
`OpenRouterUI.installCursor`.

## How to test

With `cursor-agent login` done in the agent shell (inside WSL on Windows),
press **Connect**: the status reads `N models` and *Cursor* unlocks in the
launch card's Provider list. Launch a pane: the provider chip reads
`Cursor · plan`, the dot moves on tool calls and turn ends, spend stays
`$0.00` and there is no context meter — Cursor writes no token counts anywhere
readable.

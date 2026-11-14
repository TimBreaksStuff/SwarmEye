# `renderer/features/kiro/`

The **AWS Kiro CLI** row in ⌨ Options → Model providers: agents that run in `kiro-cli`
itself, billed to the user's **Kiro plan** in credits. Its models then appear
in every model picker under **Kiro** and in the launch card's Provider list as
*Kiro (AWS)*. `main/kiro.js` is the other half, `agent/kiro-agent.js` the
wrapper that makes such a pane a normal SwarmEye pane.

| File | What it is |
|---|---|
| `kiro.js` | the row — the install/sign-in state, Connect / ↻ / ✕ |

Same shape as `features/codex/` (read its README for why the row has no
input). **Connect** runs `kiro-cli chat --list-models -f json`; ✕ forgets the
cached list and never touches the login.

## Public interface

None. The markup is in `features/settings/settings.html` (`#kiro-status`,
`#kiro-connect`, `#kiro-refresh`, `#kiro-clear`, `#kiro-error`); `app.js`
imports this file for its side effect. It talks to `window.swarm.kiro*`
(`main/ipc/kiro.js`) and hands its models to `OpenRouterUI.installKiro`.

## How to test

With `kiro-cli login` done, press **Connect**: the status reads `N models` and
*Kiro (AWS)* unlocks in the launch card's Provider list. Launch a pane: the
provider chip reads `Kiro · credits`, the dot moves on tool calls and turn
ends, the context meter counts against the model's window, and spend stays
`$0.00` — Kiro records credits, not tokens.

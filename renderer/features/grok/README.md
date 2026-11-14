# `renderer/features/grok/`

The **xAI Grok CLI** row in ⌨ Options → Model providers: agents that run in
`grok` itself, billed to the user's **SuperGrok / X Premium+ subscription**
rather than to any API key. Its models then appear in every model picker under
**Grok**. `main/grok.js` is the other half, `agent/grok-agent.js` the wrapper
that makes such a pane a normal SwarmEye pane.

| File | What it is |
|---|---|
| `grok.js` | the row — the install/sign-in state, Connect / ↻ / ✕ |

No CSS of its own: the row reuses `.kbd-row .opt-ctl`, and the line under it is
`.opt-err` (`features/settings/settings.css`), quietened to `.opt-note` while
what it says is an instruction rather than a failure.

## Why this row has no input

The second provider row with nothing to type, and it works exactly like
`features/codex/`: `grok login` has already put an x.ai session in the CLI's
own config, so the row only *reports* — is the CLI installed, is a session
signed in — and **Connect** asks Grok for the catalog that login can see. ✕
forgets that cached list; it never touches the login.

Both unusable states are instructions rather than warnings, because neither is
a mistake the user made in this app:

- not installed → `curl -fsSL https://x.ai/cli/install.sh | bash`, then restart
  SwarmEye
- not signed in → run `grok login` in a terminal, then Connect

## How the sign-in is read

Grok has no `login status` command. What it has is an ACP mode — `grok agent
stdio` — and `main/grok.js` asks it three questions in one handshake: is this
login authenticated, what may it run (with each model's context window), and
which usage period is the account on. `grok models`, whose printed list
prepends **"You are not authenticated."** when signed out, is the fallback for
a CLI too old to answer them; either way `main/grok.js` refuses to save the
signed-out list, which is two public defaults and not the account's own
catalog.

Connect and ✕ both fire a `grok:changed` event on `window`, which is what puts
the rail's Grok usage section on screen or takes it off without waiting for its
five-minute poll.

## Public interface

None. Like the four rows above it, it wires itself on load — the markup is in
`features/settings/settings.html` (`#grok-status`, `#grok-connect`,
`#grok-refresh`, `#grok-clear`, `#grok-error`) and `app.js` imports this file
for its side effect alone. It talks to `window.swarm.grok*`
(`main/ipc/grok.js`) and hands its models to `OpenRouterUI.installGrok`.

## How to test

With `grok login` done, press **Connect**: the status should read `N models`
and a **Grok** group should appear in the Options default-model select, the
board form and the launch card's Provider list (as *SuperGrok / X Premium*),
without a restart.

Then launch a pane on one. The provider chip should read `Grok · subscription`, `X · opencode`, or `X · pi`
depending on the harness chosen, the spend should stay `$0.00` (a subscription
turn carries no per-token bill, the same reason a local agent shows nothing),
and the context meter has nothing to scale against because the CLI reports no
context window.

**Watch the status dot and the cost panel closely the first time**: the half of
`agent/grok-agent.js` that reads Grok's session log was written from Grok's
documentation, not from captured files — see `agent/README.md`. The pane, the
TUI and the resume path are ordinary; the readings are the unproven part.

# `renderer/features/codex/`

The **OpenAI Codex CLI** row in ⌨ Options → Setup: agents that run in
`codex` itself, billed to the user's **ChatGPT subscription** rather than to
any API key. Its models then appear in every model picker under **Codex**.
`main/codex.js` is the other half, `agent/codex-agent.js` the wrapper that
makes such a pane a normal SwarmEye pane.

| File | What it is |
|---|---|
| `codex.js` | the row — the install/sign-in state, Connect / ↻ / ✕ |

No CSS of its own: the row reuses `.kbd-row .opt-ctl` and the line under it is
styled like `#or-error` (`features/openrouter/openrouter.css`).

## Why this row has no input

It is one of four provider rows with nothing to type (Codex CLI, Grok CLI, Kiro
CLI, Cursor CLI). The others take a key or a URL; this one takes nothing, because
`codex login` has already put a ChatGPT session in the CLI's own config and
every launch inherits it. So the row only *reports* — is the CLI installed, is a
session signed in — and **Connect** asks Codex for the catalog that login can see
(`codex debug models`). ✕ forgets that cached list; it never touches the login.

Both unusable states are instructions rather than warnings, because neither is
a mistake the user made in this app:

- not installed → `npm i -g @openai/codex`, then restart SwarmEye
- not signed in → run `codex login` in a terminal, then Connect

SwarmEye cannot do either for them: the sign-in is a browser flow, and the
CLI has to be on the agent shell's `PATH` — the same `~/.local/bin` that
`opencode` and `pi` install themselves into.

## Public interface

None. Like the three rows above it, it wires itself on load — the markup is in
`features/settings/settings.html` (`#codex-status`, `#codex-connect`,
`#codex-refresh`, `#codex-clear`, `#codex-error`) and `app.js` imports this
file for its side effect alone. It talks to `window.swarm.codex*`
(`main/ipc/codex.js`) and hands its models to `OpenRouterUI.installCodex`.

## How to test

With `codex login` done, press **Connect**: the status should read `N models`
and a **Codex** group should appear in the Options default-model select, the
board form and the launch card's Provider list (as *ChatGPT Subscription*),
without a restart.

Launch a pane on one and watch the status dot and the cost panel. The provider
chip should read `ChatGPT · subscription`, `ChatGPT · opencode`, or `ChatGPT · pi`,
depending on the harness, the dot should move as it works, the
context meter should count against the model's real window — and the spend
should stay `$0.00`, because a subscription turn carries no per-token bill.
That is the same reason a local agent shows nothing, and it is deliberate: an
invented dollar figure would be worse than none.

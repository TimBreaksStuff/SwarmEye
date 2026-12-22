# `renderer/features/addagent/`

The + Agent button's menu.

What kind of agent to start. The Provider section leads the menu — one row
per upstream, the Anthropic subscription first, then OpenRouter, OpenAI, the
ChatGPT subscription (Codex), SuperGrok / X Premium (Grok), Kiro (AWS), Cursor and the local
endpoint, each only once it has models installed. A provider row opens
`openModelMenu` narrowed to that upstream (`only`), with the harness chips
only where there is a CLI to choose (OpenRouter, local, and the subscription
providers Codex and Grok). The role presets
below are flavours of the Anthropic row. The last entry starts no agent
directly: **Orchestrator** starts a lead agent that delegates to workers.

## Files

`addagent.js` · `launch.js` · `inject.js` · `addagent.css`

`launch.js` is how every agent starts: `addAgent(opts)` (+ Agent, a pane's
split, the menus above), `newAgentShortcut()` (Ctrl+N, with its provider
question), `cloneActiveAgent()` (Ctrl+M) and `spawnAgents(n, launch)` (the
empty workspace's launch card). `startPrompted({ workspaceId, text, model,
role, effort, focus, startMode })` starts an agent on a prompt of its own —
the orchestrator's lead and workers, Telegram's `/new` — and resolves to
`{ pane }` or `{ reason }` (`cap`, or main's launch refusal). There is no
queue: at the agent cap the caller is told and decides what to say.
`init({ state, liveAgentCount })` from `app.js`; it mounts through
`features/pane/lifecycle.js`.

`inject.js` is the launch sequence: what a just-created agent is typed before
it works — active skills, the starting permission mode, the typed-only effort
levels, `/focus`, then the prompt for a prompted one — in an order that keeps
the startup turns' Stop hooks from reading as the prompt's own turn ending.
`launch.js` starts a sequence (`armPrompt`, `startManualSession`,
`noteManualLaunch`); `features/pane/lifecycle.js` reports the session events
that drive it:

| Verb | When |
|---|---|
| `noteSessionStarted(id)` | `SessionStart` — claude's CLI is up and reading keys |
| `noteAgentTurn(id)` | any hook event but `Stop`/`SessionStart`: the agent is live on the prompt |
| `isStartingUp(id)` | a `Stop` landing now belongs to an injection, not to the prompt |
| `forgetSession(id)` | the session ended — all its bookkeeping at once, because a partial forget leaves a dead id gating the *next* session |
| `promptOf(id)` | the prompt it was started on, for the pane header |

Its sets and maps are not exported: when another file reached into them by
hand, neither owned the sequence and either could leave it half-torn-down.

The sheet is the role editor's one row adjustment, cut out of
`styles/chrome-clean.css`. Slot 5, after chrome-clean.css: the menu is built
from the shared branch-row shapes and this only nudges the row carrying a role.

## Public interface

`init({ toast, addAgent, selectedWorkspace })` — an ES module imported by
`app.js`. `selectedWorkspace()` is async and resolves to null when there is
nothing to work in (it has said why): in the "All agents" overview it asks
which workspace first (`features/overview/`). The role list comes from
`roles:list` once and is shared with the orchestrator card.

## How to test

Press **+ Agent**. The menu should show Provider and Roles sections, close on
a click outside or a second press, and each row should start what it names.
Each connected provider has its own row and is absent until it has models;
its picker lists only that provider's models. For the launch sequence, set an
Settings default mode of auto and start an agent with an active skill: the
skill's `/command` goes in first, then the mode settles — not interleaved.

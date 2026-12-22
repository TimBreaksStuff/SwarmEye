# `renderer/features/local/`

The **Local model endpoint** row in ⚙ Settings → Model providers: an OpenAI-compatible
server of the user's own (vLLM, Ollama, llama.cpp) whose models then appear in
every model picker under **Local** and run in whichever harness is picked
beside them — the clean agent (`agent/clean.js`), opencode or pi — billed to
nobody. `main/upstreams/local.js` is the other half.

| File | What it is |
|---|---|
| `local.js` | the row — save / refresh / forget, and the status line |

No CSS of its own: the row reuses `.kbd-row .opt-ctl` and the error line under
it is styled by the shared `.opt-err` rule (`features/settings/settings.css`).

## Public interface

None. Like `features/openrouter/openrouter.js` it wires itself on load — the
markup lives in `features/settings/settings.html` (`#local-url-input`,
`#local-key-input`, `#local-ctx-input`, `#local-save`, `#local-refresh`,
`#local-clear`, `#local-status`, `#local-error`) and `app.js` imports this file
for its side effect alone.

It talks to `window.swarm.local*` (`main/ipc/local.js`) and hands the models it
gets to `features/models/catalog.js` (`setLocalHost(baseUrl)`, `install('local', models)`),
which owns the app's model table. The URL comes back down — it is shown in the status line and names the
host on a local agent's pane chip — the key never does.

## How to test

Save an endpoint and watch the status line: it should read `N models · host`,
the three inputs should give way to ↻ and ✕, and a **Local** group should be in
the Settings default-model select and the launch card's
Provider list — without a restart. A URL nothing answers must show
`⚠ could not reach …` and install nothing; ✕ (twice) must take the group back
out. Every picker that offers a **Harness** offers it for a local model too:
the pane chip should then read `Local · opencode` (or `· pi`) and the agent
should still cost nothing.

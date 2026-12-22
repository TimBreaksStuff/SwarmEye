# `renderer/features/openai/`

The **OpenAI API key** row in ⚙ Settings → Model providers: a key from
platform.openai.com whose GPT models then appear in every model picker under
**OpenAI** and run in the clean agent (`agent/clean.js`), billed per token to
that key. `main/upstreams/openai.js` is the other half.

| File | What it is |
|---|---|
| `openai.js` | the row — save / refresh / forget, and the status line |

No CSS of its own: the row reuses `.kbd-row .opt-ctl` and the error line under
it is styled by the shared `.opt-err` rule (`features/settings/settings.css`).

## Public interface

None. Like `features/openrouter/openrouter.js` and `features/local/local.js` it
wires itself on load — the markup lives in `features/settings/settings.html`
(`#oai-key-input`, `#oai-key-save`, `#oai-key-refresh`, `#oai-key-clear`,
`#oai-status`, `#oai-error`) and `app.js` imports this file for its side effect
alone.

It talks to `window.swarm.openai*` (`main/ipc/openai.js`) and hands the models
it gets to `features/models/catalog.js` `install('openai', models)`, which owns
the app's model table. The key never crosses IPC in either direction.

## Why there is no harness picker here

`oai:<id>` is the whole family. The three harness chips are the CLIs an
**OpenRouter or local** model can run in; only the clean agent talks to
api.openai.com, so `canPickHarness` (`features/models/grammar.js`) is false for an `oai:` value
and `withHarness` leaves one alone. Rewriting it would send the value to
openrouter.ai, where the model does not exist under that name.

## How to test

Save a key and watch the status line: it should read `N models`, the input
should give way to ↻ and ✕, and an **OpenAI** group should be in the Settings
default-model select and the launch card's Provider list —
without a restart. A key OpenAI rejects must show `⚠ OpenAI rejected that key`
and install nothing; ✕ (twice) must take the group back out.

Launch a pane on one: the provider chip should read `OpenAI · clean`, the
context meter should use the model's real window, and the cost panel should
show a non-zero dollar figure (unlike a local agent, this one is billed).

# `main/hooks/`

Agent state from Claude Code hooks, and each agent's tokens, cost, context and
closing summary from its transcript — the source of truth the panes draw.

Every launch runs with `--settings <hook-settings.json>`; its hooks write their
JSON into `<userData>/hook-state/<sessionId>-<token>.json`, which this folder
watches and turns into events. On every `Stop` it reads what the transcript
gained since the last turn. A foreign harness (`agent/`) earns the same pane by
writing those two artifacts itself.

| File | What it is |
|---|---|
| `index.js` | `HookMonitor` — constructor, `init` (settings file, watcher, 3s sweep), `sweep`, `cleanup`, `stop`; attaches the other two files' methods |
| `settings.js` | the launch side: `HOOK_EVENTS`, the scoped settings files, `claudeCmd` and its per-launch token, `ownerOf` / `safeTranscript` — what a state file may claim |
| `usage.js` | the per-session totals, `usage.json` persistence, `refreshFromTranscript`, the settled closing summary |
| `transcript.js` | pure readers: `readNew`, `closingText`, `swarmeyeTps`, `swarmeyeContext`, `toolTarget`, `toolFailed` |
| `pricing.js` | `priceFor(model)` — the only file that requires the upstream modules (openrouter, local, openai, codex, grok) |

`settings.js` and `usage.js` export plain method objects that `index.js`
assigns onto `HookMonitor.prototype`, so `this` is the one monitor throughout.

## Public interface

```js
const { HookMonitor } = require('./hooks');
const hooks = new HookMonitor({ onEvent, debugLog });
```

`onEvent(sessionId, payload)` gets every hook event plus the bookkeeping
`UsageUpdate` / `ModelUpdate` ones (they ride `session:state`). `main.js`
calls `init()`, `claudeCmd(id, cmd, opts)` (as the pty manager's
`decorateCmd`), `turnsOf(id)`, `cleanup(id)` and `stop()`;
`main/ipc/sessions.js` calls `pruneUsage(liveIds)`, `snapshot(id)` and reads
`stateDir`.

## How to test

`npm test` covers `pricing.js` (`test/hooks-pricing.test.js`) and the
artifacts the harnesses write (`test/harness.test.js`). The rest needs a live
agent: start one, its status dot should follow working / waiting / done, and
after a turn the cost panel should show tokens and the model chip its model.

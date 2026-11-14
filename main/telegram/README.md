# `main/telegram/`

The phone half of the bell: every agent event out to one Telegram chat, every
reply back into the agent it answers.

An agent that stops to ask a question stops until somebody is at the machine.
This bridge takes the same event stream the notification bell draws — a
decision an agent is waiting on, a finished turn with its closing summary, an
agent that exited — sends it to one chat, and turns a reply to any of those
messages into keystrokes in that agent's pane.

| File | What it is |
|---|---|
| `api.js` | the six Bot API calls this uses, over plain HTTPS, no dependency |
| `telegram.js` | `TelegramBridge` — the event fan-out, the long poll, the routing |
| `commands.js` | `/ws`, `/new`, `/agents`, `/usage` — what the chat can ask for without replying to anything |

## Public interface

```js
const { TelegramBridge } = require('./telegram/telegram');
const bridge = new TelegramBridge({ write, sessionInfo, list, usage, toRenderer, debugLog });
```

`write(id, data)` types at one agent (`PtyManager.write`), `sessionInfo(id)`
names it (`PtyManager.info`), `list()` is every live session
(`PtyManager.list`), `usage()` is the Anthropic usage monitor's last good
snapshot (`UsageMonitor.lastGood`), and `toRenderer(channel, payload)` pushes to the window —
returning false when there is none. Then: `start()`, `stop()`, `restart()`,
`status()`, `setToken(token)`, `setEnabled(on)`, `clear()`, `test()`, and the
three feeds —
`onEvent(sessionId, payload)` from `main/hooks.js`, `onExit(sessionId,
exitCode, detached)` from the pty manager — it returns whether the pane should
close, which `main.js` passes on as `session:exit`'s `close` — and `onSpawned(res)`, the
renderer's answer to a `/new`. `main/ipc/telegram.js` is the renderer's way in;
`main.js` owns the instance.

## How the two ends meet

- **Out.** `onEvent` forwards three of the hook events and nothing else:
  `Notification` (the agent is waiting), `Stop` (a turn finished — held for
  `SUMMARY_WAIT_MS` so the closing summary, which settles a beat later on its
  own event, can ride along) and the pty's own exit. The per-tool traffic is
  deliberately dropped: it would be hundreds of messages an hour and says
  nothing a person away from the machine can act on.
- **In.** Every message sent is remembered as `message_id -> session id`, so a
  reply routes itself — no agent has to be named. A reply to anything else gets
  one line saying so. Newlines are flattened to spaces before the text is typed:
  Enter submits in an agent, so a multi-line reply would arrive as several
  prompts. The text and the Enter go in as **two** writes 150ms apart — one
  `text + \r` write arrives as a single chunk that Claude's input box reads as
  a paste with a newline in it, which fills the box and submits nothing (the
  scheduler's prompt injection splits them for the same reason).
- **The switch.** ⌨ Options carries **Send agent events to Telegram**, its own
  row under the token
  (`telegramEnabled`, default on). Off keeps the token and the adopted chat and
  stops the bridge dead — nothing is sent, and the poll stops with it, because a
  reply is only answerable by replying to a message that went out. **Test**
  ignores it: testing a bridge you have paused is a fair thing to want.
- **Commands.** A message that is not a reply to an agent is a command
  (`commands.js`); the same list is the phone's `/` menu (`setMyCommands` on
  every start). `/ws` draws the workspaces as inline buttons and a tap saves
  the pick as `telegramWorkspaceId` — the id is looked up in config again,
  since `callback_data` is only text the phone sends back. `/new <prompt>`
  starts an agent there: main pushes `telegram:spawn` and the renderer
  (`features/telegram/remote.js`) creates a board task started now, so the
  scheduler, the agent cap and the prompt injection all apply, and answers
  `telegram:spawned` with the pane's session id. The `🚀 started` message is
  routed to it like any event, so replying to it is the next prompt. No window
  (macOS runs on with every window closed) or no answer within 30s is said so,
  never guessed. `/agents` is one message per live agent, each routed, with
  the state the hook events last left it in. A reply to an agent's message
  always goes to the agent, even one starting with `/` — `/compact` typed at
  an agent is the agent's command.
- **`/usage` reads, never polls.** The Anthropic rows are the usage monitor's
  last good snapshot with its age on it — that endpoint 429s anything faster
  than about a minute, and a second caller would push the monitor's own poll
  into backoff. OpenRouter (`providers.fetchSpend`) and Grok (`grok.usage`)
  are asked live, each behind its own one-minute cache; a section with no key
  or no Grok install is left out, one that fails says why.
- **`/exit` closes the pane.** An exited pane normally stays open with its
  last output until someone clicks ✕ — nobody will when the `/exit` came from
  the phone. So a reply starting `/exit` or `/quit` marks that agent for
  `CLOSE_WAIT_MS` (60s); an exit inside it returns `close: true` and the
  renderer closes the pane as ✕ would (landing its worktree, an active task
  going to Completed as stopped). A mark that expires unused — a `/exit` the
  agent never acted on — closes nothing, so a later crash still leaves its
  output on screen. A `/exit` typed in the app itself is untouched.
- **No webhook.** `getUpdates` long-polls for 30s at a time, so nothing has to
  be reachable from the internet and no port is opened.

## What holds the security down

A reply here is literal keystrokes in an agent that may be running with
permissions skipped, so:

- **Only the configured chat is acted on.** Every other update is dropped
  without an answer — a stranger who finds the bot's name learns nothing.
- **The chat id is adopted once**, from an explicit `/start`, and only while
  none is saved. After that the bridge is deaf to every other chat. Saving a
  different token clears it, because chat ids are per-bot.
- **The token never crosses IPC.** It lives in `config.json` under `userData`
  with the other keys; `status()` reports that one is saved, the bot's
  `@username` and the adopted chat id — never the token.

## How to test

⌨ Options → Setup → **Telegram bridge**: paste a token from @BotFather, save
(the row should show `@yourbot · send it /start`), send the bot `/start` from
your own chat (it should answer, and the row should show the chat id), then
**Test**. Start an agent: its finished turns should arrive with their summary,
and replying to one of those messages should put your text in that pane and
come back as `➡ sent to <agent>`.

Commands: send `/ws` and tap a workspace (it should answer `Working in …`, and
a second `/ws` should show ✓ on it). `/new say hello` should put a task on the
board, start its agent and answer `🚀 <agent> started`; reply to that and the
text should land in the pane. `/agents` should list it with its state. With
the window closed on macOS, `/new` must answer that nothing was started.
`/usage` should show the same percentages and reset times as the rail's usage
section, plus OpenRouter and Grok when those are set up.

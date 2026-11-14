# `renderer/features/telegram/`

The **Telegram bridge** row in ⌨ Options → Setup: a bot token, the chat that
claimed it, a test and a forget — and the top bar's on/off button beside the
bell. `main/telegram/` is the other half — these files only drive the UI.

| File | What it is |
|---|---|
| `telegram.js` | the row — save / test / forget, the status line, and the top bar button |
| `telegram.html` | the top bar button, mounted after `#notif-btn` |
| `telegram.css` | that button's two states: gone, and struck through |
| `remote.js` | the chat's `/new`: turns main's `telegram:spawn` into a board task started now, and answers with the pane's session id |

The row itself has no CSS: it reuses `.kbd-row .opt-ctl` and the error line
under it is styled like `#or-error` (`features/openrouter/openrouter.css`).
`telegram.css` is only the top bar button, whose size and hover chip come from
the cluster (`features/rail/rail.css`).

## Public interface

None. Like `features/local/local.js` it wires itself on load — the row's markup
lives in `features/settings/settings.html` (`#tg-token-input`, `#tg-save`,
`#tg-test`, `#tg-clear`, `#tg-status`, `#tg-error`, and the switch's own row
`#tg-on-row` / `#tg-on`), because the row belongs to the Options popover, and
`app.js` imports this file for its side effect alone. The button's markup is
this folder's own `telegram.html`, mounted into `#topbar-actions` from
`lib/fragments.js`.

`remote.js` is imported by `telegram.js` for its side effect too. It listens
on `window.swarm.onTelegramSpawn` and calls the scheduler's `createTask` with
the Options defaults (`swarmeye.defaultModel`, `swarmeye.defaultStartMode`),
the way the coordinator does, and `closeOnComplete: false` — the phone keeps
talking to that agent after its first turn. It answers
`window.swarm.telegramSpawned` with `{ sessionId }`, or `{ reason }`: `failed`,
`pending` (not started — the cap), or the error.

It talks to `window.swarm.telegram*` (`main/ipc/telegram.js`). The token goes
up and never comes back down; the status line shows the bot's `@name` and the
adopted chat id, or `send it /start` while the bot has no chat yet — the chat
is claimed by messaging the bot, never picked here.

**Send agent events to Telegram** is the bridge's on/off, a row of its own under
the token row: it appears once a token is saved, and off leaves the token and
the chat in place while nothing is forwarded — the status line then reads
`@yourbot · paused`.

`#tg-btn` in the top bar is that same switch, one click instead of opening
Options. One `render(st)` draws the row and the button from the one status, so
they cannot disagree; with no token saved there is nothing to switch and the
button is `hidden`.

## How to test

Save a token: the paper plane should appear in the top bar between the bell and
⚙, and clicking it should strike it through and clear the Options switch (and
back). The field should give way to the switch, **Test** and ✕, and the line should
read `@yourbot · send it /start`. Send the bot `/start`; the next status read
(reopen Options) should name the chat. A bad token must show
`⚠ Unauthorized` and save nothing. ✕ (twice) must take the row back to empty.

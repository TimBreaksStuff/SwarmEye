# `renderer/features/telegram/`

The **Telegram bridge** row in ⚙ Settings → Setup & integrations: a bot token, the chat that
claimed it, a test and a forget — and the icon rail's on/off button under the
bell. `main/telegram/` is the other half — these files only drive the UI.

| File | What it is |
|---|---|
| `telegram.js` | the row — save / test / forget, the status line, and the rail button |
| `telegram.html` | the rail button, mounted after `#notif-btn` |
| `telegram.css` | that button's two states: gone, and paused (dimmed, the plane with pause bars) |
| `remote.js` | the chat's `/new`: turns main's `telegram:spawn` into an agent started on that prompt, and answers with the pane's session id |

The row itself has no CSS: it reuses `.kbd-row .opt-ctl` and the error line
under it is styled by the shared `.opt-err` rule (`features/settings/settings.css`).
`telegram.css` is only the rail button, whose size and hover square come from
the rail (`features/rail/iconrail.css`).

## Public interface

None. Like `features/local/local.js` it wires itself on load — the row's markup
lives in `features/settings/settings.html` (`#tg-token-input`, `#tg-save`,
`#tg-test`, `#tg-clear`, `#tg-status`, `#tg-error`, and the switch's own row
`#tg-on-row` / `#tg-on`), because the row belongs to the Settings view, and
`app.js` imports this file for its side effect alone. The button's markup is
this folder's own `telegram.html`, mounted into `#iconrail-actions` from
`lib/fragments.js`.

`remote.js` is imported by `telegram.js` for its side effect too. It listens
on `window.swarm.onTelegramSpawn` and calls `startPrompted`
(`features/addagent/launch.js`) with the Settings defaults
(`swarmeye.defaultModel`, `swarmeye.defaultStartMode`); the pane stays open
after its first turn, since the phone keeps talking to it. It answers
`window.swarm.telegramSpawned` with `{ sessionId }`, or `{ reason }`: `cap`
(the agent limit — there is no queue to wait in), main's launch refusal, or the
error.

It talks to `window.swarm.telegram*` (`main/ipc/telegram.js`). The token goes
up and never comes back down; the status line shows the bot's `@name` and the
adopted chat id, or `send it /start` while the bot has no chat yet — the chat
is claimed by messaging the bot, never picked here.

**Send agent events to Telegram** is the bridge's on/off, a row of its own under
the token row: it appears once a token is saved, and off leaves the token and
the chat in place while nothing is forwarded — the status line then reads
`@yourbot · paused`.

`#tg-btn` in the icon rail is that same switch, one click instead of opening
Settings. One `render(st)` draws the row and the button from the one status, so
they cannot disagree; with no token saved there is nothing to switch and the
button is `hidden`.

## How to test

Save a token: the paper plane should appear in the icon rail under the bell, and clicking it should dim it, show the pause bars and clear the Settings switch (and
back). The field should give way to the switch, **Test** and ✕, and the line should
read `@yourbot · send it /start`. Send the bot `/start`; the next status read
(reopen Settings) should name the chat. A bad token must show
`⚠ Unauthorized` and save nothing. ✕ (twice) must take the row back to empty.

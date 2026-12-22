# `renderer/features/harness/`

The ⚙ Settings → Model providers rows of the CLIs that own their own login: Codex, Grok,
Kiro and Cursor.

Nothing to type — `<cli> login` puts the session in the CLI's own config. A row
reports whether the CLI is installed and signed in, and offers **Connect**,
which asks the CLI for the model catalog that login can see.

| File | What it is |
|---|---|
| `harness.html` | one row template, mounted into the Model providers section (Command-line agents card) of `features/settings/settings.html` (`cli-harness-rows`) |
| `harness.js` | `ROWS` — one entry per CLI (name, binary, install hint, Connect tip) — and the row logic, stamped once per entry |

Talks only to `window.swarm.harnessStatus / harnessRefresh / harnessClear(id)`
(`main/ipc/harness.js`). A connected catalog reaches the pickers through
`features/models/catalog.js` `install(id, …)`, and every render fires `<id>:changed` on `window`
(the rail's Grok usage section listens for `grok:changed`). A Grok catalog
that is already connected is re-asked at boot — the CLI's list grows and the
launch card never visits Settings Refresh.

A new CLI of this shape is one `ROWS` entry here and one `cliHarness` spec in
`main/upstreams/cliharness.js`.

## Testing

`node scripts/boot-check.js --probe "document.querySelectorAll('#cli-harness-rows > .set-row').length"` → 4

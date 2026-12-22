# `renderer/features/models/`

The non-Claude models in the renderer: what a value means, which catalogs are
installed, and the two menus that pick from them.

| File | What it is |
|---|---|
| `grammar.js` | what a model value means — see below |
| `catalog.js` | one list per upstream: `install(upstream, models)`, `models(upstream)`, `hasAny()`, `ctxOf(slug)`, `localHost()` / `setLocalHost(url)` |
| `model-menu.js` | `openModelMenu(anchor, onPick, { extra, only })` / `closeModelMenu`, and the harness toggle: `HARNESSES`, `subHarnesses(kind)`, `harnessPrefix()` / `setHarnessPrefix(slot)` (the remembered habit) |
| `provider-menu.js` | Ctrl+N's Claude-or-other question: `openProviderMenu(anchor, onPick)` / `closeProviderMenu`, `applyNewAgentProvider(v)` |
| `models.css` | the two menus and the harness chips |

`install()` both stores the list and extends the model table (`MODELS`,
pane-const.js) and the two selects built at load, one `<optgroup>` per
upstream, re-runnable. An empty OpenRouter list is "not fetched" and installs
nothing; an empty list for any other upstream clears its rows.

## `grammar.js`

The model-value grammar. The table is main's (`main/upstreams/harnesses.js`
`SPELLINGS`), handed over `models:list` and installed by `boot.js` before any
feature module runs — so the prefixes are written down once, in main, and the
renderer only reads them.

A value names an **upstream** (who serves the model: `openrouter`, `local`,
`openai`, `codex`, `grok`, `kiro`, `cursor`) and a **harness** (what runs it:
`clean`, `opencode`, `pi`, or the subscription CLI itself). A bare value
(`opus`) is a Claude tier and matches no row.

| Export | Answers |
|---|---|
| `parse(model)` | `{ prefix, upstream, harness, slug }`, or null for a Claude tier |
| `upstreamOf`, `harnessOf`, `slugOf` | one field of that |
| `spelling(upstream, slot)` | the prefix an upstream uses in a harness-picker slot (`'oc:'`, `'opencode:'`, `'pi:'`), null when it has none |
| `slotOf(model)` / `withHarness(model, slot)` | which slot a value sits in / the same model in another slot, on the same server |
| `harnessKey(model)` | CLI and upstream in one string — a conversation cannot be resumed across a change of either |
| `isBare(model)` | not a Claude Code agent on a Claude tier |
| `canPickHarness(model)` | the flat clean/opencode/pi select applies (OpenRouter and local values only) |
| `launchRefusal(reason)` | main's refusal code (`main/upstreams/harnesses.js launchRefusal`) as a sentence |

Only the prefix is matched here; main re-checks every slug before it reaches a
shell.

## Testing

`node scripts/boot-check.js --probe "import('./features/models/grammar.js').then((g) => g.harnessKey('codex-pi:m'))"`

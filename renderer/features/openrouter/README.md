# `renderer/features/openrouter/`

OpenRouter in the renderer.

The provider and model pickers over the catalog main fetched, and the slug
decoding every picker needs. A catalog pick is a **clean** agent (`oc:`,
`agent/clean.js`) — no Claude Code harness around it.

The key itself never crosses IPC; this module only ever sees the catalog. The
old `or:` spelling (a catalog model inside Claude Code) decodes as a clean
agent and is offered nowhere.

It also owns the app's one model table, so the rows for the other two
upstreams are installed through it — the user's own endpoint (`lm:`,
`features/local/`) via `installLocal`, and OpenAI's own API (`oai:`,
`features/openai/`) via `installOpenai`, both counterparts of `install`. The
decoders below answer for those prefixes too.

The Codex CLI (`codex:`, `features/codex/`) and the Grok CLI (`grok:`,
`features/grok/`) install the same way, via `installCodex` and `installGrok`,
and so does the Kiro CLI (`kiro:`, `features/kiro/`) via `installKiro` — with
no opencode/pi spellings, so `withHarness` leaves a `kiro:` value alone —
and the Cursor CLI (`cursor:`, `features/cursor/`) via `installCursor`, the same way.

None of them is a fourth entry in `HARNESSES`: those three are the CLIs an
OpenRouter model can run in. A local model has all three (one spelling each);
an OpenAI model has only the clean agent, so `canPickHarness` is false for it
and `withHarness` leaves it alone — rewriting it would send the value to a
server that has never heard of the model.

A subscription has three of its own, and the clean agent is not among them: it
authenticates with an API key, and a subscription has none to give. So the
`'oc:'` slot holds *that subscription's own CLI* — `subHarnesses('codex')`
reads codex / opencode / pi, `subHarnesses('grok')` grok / opencode / pi — and
`withHarness` moves a value between the three spellings of its family
(`codex:` ↔ `codex-opencode:` ↔ `codex-pi:`, and the same for `grok`). opencode
and pi reach either subscription on **their own login** (`opencode auth login`;
`/login` inside pi), which SwarmEye cannot see: a missing one is that CLI's own
sign-in screen in the pane, never a fallback to something else. `canPickHarness`
stays false for a subscription because it answers for the flat three-CLI
*select* (the board's, the orchestrator's), whose first row says "clean".

## Files

`openrouter.js` · `openrouter.css`

The sheet is the key row in **Options → Setup**, the model menu and the harness
chips, cut out of the end of `styles/chrome-clean.css`. Slot 5, after
chrome-clean.css, where those rules were written.

## Public interface

`OpenRouterUI.models`, `.localModels`, `.localHost`, `.openaiModels`,
`.codexModels`, `.grokModels`, `.kiroModels`, `.cursorModels`, `.install(models)`, `.installLocal(models, baseUrl)`,
`.installOpenai(models)`, `.installCodex(models)`, `.installGrok(models)`, `.installKiro(models)`, `.installCursor(models)`,
`.hasBareModels()`, `.ctxOf(slug)`, `.openModelMenu(anchor, onPick, { extra, only })`,
`.openProviderMenu(anchor, onPick)`, `.harnessOf`, `.harnessKey`, `.slugOf`,
`.harnessPrefixOf`, `.withHarness(model, prefix)`, `.HARNESSES`,
`.subHarnesses(kind)`, `.isBare`, `.isOpenRouter`,
`.isLocal`, `.isOpenAI`, `.isCodex`, `.isGrok`, `.isKiro`, `.isCursor`, `.canPickHarness`,
`.launchRefusal(reason)`, `.applyNewAgentProvider`. An ES module.

`hasBareModels()` is the "is there anything non-Claude to pick" question every
gate that used to read `models.length` was really asking — asking one list by
name is how a user with only an endpoint, or only an OpenAI key, found the
model picker refusing to open. `ctxOf(slug)` is the same fix for the context
meter: the slug has lost its prefix by then, so every catalog is searched.

A model value carries two facts: the CLI and the upstream. `harnessOf` answers
the first ('clean' | 'opencode' | 'pi' | 'codex' | 'grok' | 'kiro' | 'cursor'), `isLocal`,
`isOpenAI`, `isCodex`, `isGrok`, `isKiro` and `isCursor` the second, and `harnessKey` both at once
('clean', 'local-clean', 'openai-clean', 'codex', 'codex-pi', 'grok-opencode',
…) — which is what a caller asking "can this conversation be resumed onto that
model" needs, since a store belongs to one CLI talking to one server.

`withHarness` is what every harness picker rewrites through: the pickers offer
three CLIs and it puts the value back in the family it came from, so a local
model stays on the user's endpoint instead of being sent to openrouter.ai,
where it does not exist — and a subscription model stays on the subscription,
moving only between the CLIs that can sign in to it.

## How to test

Save a key in **Options → Setup**. The catalog should extend every model
select, and **+ Agent → OpenRouter** should offer it. With no key, none of
those rows exist.

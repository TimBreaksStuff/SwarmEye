# `renderer/features/addagent/`

The + Agent button's menu.

What kind of agent to start. The Provider section leads the menu — one row
per upstream, the Anthropic subscription first, then OpenRouter, OpenAI, the
ChatGPT subscription (Codex), SuperGrok / X Premium (Grok), Kiro (AWS), Cursor and the local
endpoint, each only once it has models installed. A provider row opens
`openModelMenu` narrowed to that upstream (`only`), with the harness chips
only where there is a CLI to choose (OpenRouter, local, and the subscription
providers Codex and Grok). The role presets
below are flavours of the Anthropic row. The last two entries start no agent
directly: **Coordinator** splits a request into board tasks, **Orchestrator**
starts a lead agent that delegates to workers.

## Files

`addagent.js` · `addagent.css`

The sheet is the role editor's one row adjustment, cut out of
`styles/chrome-clean.css`. Slot 5, after chrome-clean.css: the menu is built
from the shared branch-row shapes and this only nudges the row carrying a role.

## Public interface

`init({ toast, addAgent, selectedWorkspace })` — an ES module imported by
`app.js`. The role list comes from `roles:list` once and is shared with both
cards.

## How to test

Press **+ Agent**. The menu should show Provider and Roles sections, close on
a click outside or a second press, and each row should start what it names.
Each connected provider has its own row and is absent until it has models;
its picker lists only that provider's models.

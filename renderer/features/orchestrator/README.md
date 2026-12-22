# `renderer/features/orchestrator/`

A lead agent and its workers.

A real agent in a pane that reads the repo, decides what the work is, and
hands each piece to a worker on whatever model workers are worth. The lead
stays live and is told how each worker went, so it can start a second wave or
call the job done.

Nothing here is a new kind of agent. The lead and every worker start through
`startPrompted` (`features/addagent/launch.js`), so the agent cap, the launch
sequence and the billing rules all apply unchanged. The only new mechanism is
the plan file, which `main/orchestrator.js` watches.

There is no queue. A wave starts every row it can at once; when main refuses
at the agent cap, the rest are reported back to the lead unstarted and it can
write them again once workers finish. A worker is closed when its prompt's turn
ends, and its report is its settled closing summary (or, failing that, the last
thing it printed). A worker whose agent exits before then is reported as such —
nothing restarts it.

## Files

`card.js` (the launch card: request, lead/worker models, the brief), `orchestrator.js` (a running job: leads, waves, reports, the crew in the lead's cell), `orchestrator.css`

## Public interface

`card.js`: `open(...)`, `close()` (registers its own Escape entry, rank 40). `orchestrator.js`: `init(ctx)`,
`restore()`, `onWorkerDone(pane)` (true when the pane was a worker — the
lifecycle then closes it), `isCrewWorker`, `hiddenIds`, `paintCrew`, and
`register` for the card. ES modules imported by `app.js`.

## How to test

**+ Agent → Orchestrator**, give it a brief. The lead should appear as a
pane; workers should start at once, share the lead's cell, and report back on
finishing. Set Max agents below the wave's size: the rows that did not fit are
reported to the lead as not started. Leads survive an app restart via
`restore()`.

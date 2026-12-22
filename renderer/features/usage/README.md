# `renderer/features/usage/`

Quota warnings.

One toast when the Anthropic quota crosses a threshold. The rail's gauges
already colour themselves amber past 75% and red past 90%, but that only helps
while you are looking at them; with a swarm running you can walk into the
ceiling and only find out when agents start failing mid-turn.

Same two thresholds as the gauges, so the warning and the gauge always agree.
It fires only on the way up; dropping back below, or the window resetting,
re-arms it.

## The three usage sections

Anthropic and OpenRouter both draw a percentage: Claude's usage API reports how
much of a window is spent, OpenRouter reports credits bought against credits
used. The Grok section cannot, and that is a fact about x.ai rather than a gap
here — it reports no allowance figure for a subscription. So that block carries
figures instead: what this machine's grok sessions spent inside the current
usage period (Grok's own `costUsdTicks`, summed in `main/upstreams/grok.js`), what today
cost, and the countdown to the reset. The one bar it can draw belongs to an
account with an on-demand cap, and stays hidden without one. It is also
expanded-rail only: the 57px rail is a column of mini bars and this section has
none.

Each of the three has its own ⚙ Settings switch (`setUsageSection`,
`'anthropic' | 'openrouter' | 'grok'`). Off takes the head and the rows out in
both menu sizes and stops that section's poll; on re-reads rather than waiting
out the five-minute interval. Neither of the two polled sections ever unhides
itself — no key and no catalog means it stays gone whatever the switch says.

## Files

`usage-warnings.js` · `usage-live.js` · `usage-view.js`

`usage.html` is the three sections' markup, mounted into the left menu as one
card (`#usage-card`) pinned to its foot; with every section switched off the
card goes too. `usage-view.js` draws them (their styles
stay in `features/rail/rail-usage.css` and `leftbar-flat.css` — see the rail README): `renderUsage(snapshot)`, `setUsageSection(which, on)`,
`fmtIn(ms)`. The OpenRouter and Grok sections poll on their own.

`usage-live.js` takes each snapshot main pushes (or a click on the number or
the gauges asks for) to the rail and the warning check.

## Public interface

`check(snapshot, toast)` (usage-warnings.js); `init()` (usage-live.js). ES
modules imported by `app.js`.

## How to test

Hard to force honestly — a degraded or stale snapshot must produce *no*
warning and must not clear an armed level, which is the case worth checking by
hand in `usage-warnings.js`.

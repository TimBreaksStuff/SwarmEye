# Styling

Loaded in this order, and order is whole design:

1. `styles/tokens.css` — design tokens and three colour themes (Dark, Orange, Light).
2. `styles/app.css` — now only chassis: shell, health banner, reattach pill. 121 lines, down from 4497 (update pill and global search moved to own area sheets).
3. `features/<area>/<area>.css` — one sheet per area (rail, pane, preview, message, skills), cut out of `app.css`, linked in `app.css`'s own order. Rail and pane are each a run of consecutive pieces (7 and 6), linked in order — together byte-identical to the one sheet they were; their READMEs list which piece holds what.
4. `styles/chrome-clean.css` — current design language: flat opaque `--surface`, no glass or blur, 6/8/10/12px radii, one chip shape in three tones, `:focus-visible` on everything. Hold only what genuinely shared — `.pill`, chips, icon sizing, focus rings. Its 229 per-area rules moved to their area sheet in the ponytail sweep, appended at the sheet's end so they still land where chrome-clean sat; what stayed either span two areas or lose a same-specificity race against a shared rule that follow it.
5. `features/settings/settings.css`, `features/notifications/notifications.css`, `features/orchestrator/orchestrator.css` — areas that took **both** halves, so self-contained and belong after chrome-clean, not before.
6. `styles/native-mac.css` — "Native Apple style", every rule scoped to `:root[data-native="on"]`, so with the option off the sheet cost nothing. Last, because its whole job is overriding everything above, tokens included.

**Position in that list load-bearing.** `chrome-clean.css` exist to override `app.css`, so area sheet carrying only app.css's half must load **before** it (slot 3) or every one of those overrides flip at once. Sheet may move to slot 5 only if it took chrome-clean's half too — then watch for *shared* rule it relied on (`#kbd-pop` and `#notif-pop` both sat on chrome-clean "flat popovers" list, had to carry those two declarations themselves).

Bulk CSS moves verified, not reasoned about: drive app over CDP, record every element computed style across all views and both themes, move rules, record again, require diff empty. Run snapshot **twice on identical code** first — usage bars and toggle states drift between runs, that noise floor tell you which differences real. That how 4048-line split shown computed-identical across 22,532 element records, and the ponytail sweep's 229-rule move across 17,685.

So: **new component styled in its area's `features/<area>/*.css`**; `chrome-clean.css` for what genuinely shared across areas; `app.css` only for chassis. New colours belong in tokens, not inline. Anything text-carrying must clear WCAG AA against `--bg` on Light theme too — whole ramp re-picked in 1.35.1 after it failed.

Anything reaching shell command line (terminal dimensions, model names and slugs, paths, branch names, agent names, session ids) re-validated in `main/` even when renderer already checked — see `toDim` and model regex in `harnesses.js`, `SLUG_RE` in `openrouter.js`, `SAFE_ARG_RE` in `launchkit.js`.

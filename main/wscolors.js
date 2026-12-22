/* Workspace identity colours — what the "All agents" overview tells its panes
 * apart by, and the dot each rail tile carries so the two can be matched.
 *
 * Main owns the palette: it gives each workspace its default, validates every
 * pick against it (the value ends up inline in the renderer's styles), and
 * hands the list to the renderer over config:get, so there is no second copy.
 * Mid-lightness on purpose — each one has to read as a border and a dot on the
 * dark chassis and on the light themes alike. */

const WORKSPACE_COLORS = ['#e5484d', '#e5822d', '#d4a72c', '#46a758', '#12a594', '#3d8bf0', '#7c5cff', '#d6409f'];

/* The least-used colour, earliest in the palette on a tie — so the first eight
 * workspaces never share one, and removing one frees its colour for the next. */
function nextColor(workspaces) {
  const used = new Map(WORKSPACE_COLORS.map((c) => [c, 0]));
  for (const ws of workspaces) if (used.has(ws.color)) used.set(ws.color, used.get(ws.color) + 1);
  let best = WORKSPACE_COLORS[0];
  for (const c of WORKSPACE_COLORS) if (used.get(c) < used.get(best)) best = c;
  return best;
}

/* Gives every workspace in `list` a palette colour, counted against `among`.
 * A colour from outside the palette — a pre-1.63.45 config still carries the
 * old eleven — is replaced like a missing one. True when anything changed. */
function backfill(list, among) {
  let changed = false;
  for (const ws of list) {
    if (WORKSPACE_COLORS.includes(ws.color)) continue;
    ws.color = nextColor(among);
    changed = true;
  }
  return changed;
}

module.exports = { WORKSPACE_COLORS, nextColor, backfill };

/* renderer/lib/escape.js — what Escape can close. Each area registers its own
 * surface where it owns the element; features/shortcuts/ walks escapables()
 * and the first open (not hidden) one wins. Higher rank is checked first, so
 * a surface that sits on top of another needs the higher number. Ties keep
 * registration order. `el` is a getter, read only on Escape. The rank table is
 * in lib/README.md. */

const entries = [];

export function registerEscapable({ rank, el, close }) {
  entries.push({ rank, el, close });
}

export function escapables() {
  return [...entries].sort((a, b) => b.rank - a.rank);
}

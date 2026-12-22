/* main/winbounds.js — the saved window rectangle, checked against the
 * displays that exist now.
 *
 * windowBounds is written on every move and read back at the next launch. A
 * monitor unplugged in between (a laptop off its dock) leaves the rectangle
 * on a screen that is gone, and the window opens where nobody can see or
 * reach it. Pure: main.js hands in `screen.getAllDisplays()` work areas. */

const DEFAULT = { width: 1600, height: 950 };
// how much of the title strip must land on a display for the window to count
// as reachable — enough to grab and drag
const GRAB = 80;

function overlap(a, b) {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? { w, h } : null;
}

/* The saved bounds when their top strip is on some display, the saved size
 * alone (centred by Electron) when it is not, the default when nothing usable
 * was saved. */
function restore(saved, workAreas) {
  const ok = saved && ['width', 'height'].every((k) => Number.isFinite(saved[k]) && saved[k] > 0);
  if (!ok) return { ...DEFAULT };
  const size = { width: saved.width, height: saved.height };
  if (!Number.isFinite(saved.x) || !Number.isFinite(saved.y)) return size;
  const strip = { x: saved.x, y: saved.y, width: saved.width, height: Math.min(saved.height, 40) };
  const reachable = (workAreas || []).some((area) => {
    const o = overlap(strip, area);
    return o && o.w >= Math.min(GRAB, saved.width);
  });
  return reachable ? { ...size, x: saved.x, y: saved.y } : size;
}

module.exports = { restore, DEFAULT };

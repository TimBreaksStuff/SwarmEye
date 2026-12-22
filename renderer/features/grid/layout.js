/* renderer/features/grid/layout.js — the grid's arithmetic, with no DOM.
 *
 * Every rectangle is {x, y, w, h} in fractions of the grid (0..1), so a layout
 * scales with the window. Pixel floors and gutters come in already converted
 * to fractions of the axis they apply to (GridController.frac). Pure, so
 * test/grid-layout.test.js can pin it. */

// rows of `cols` panes each, last one holding the remainder
export function denseRowCounts(n, cols) {
  const counts = [];
  for (let i = 0; i < n; i += cols) counts.push(Math.min(cols, n - i));
  return counts;
}

// the auto-organize shape for n panes: as square as it gets
export const squareCounts = (n) => denseRowCounts(n, Math.max(1, Math.ceil(Math.sqrt(n))));

// a rectangle keeps its size (down to the floors) and is pulled back inside the canvas
export function clampRect(r, minW, minH) {
  const w = Math.min(1, Math.max(minW, r.w));
  const h = Math.min(1, Math.max(minH, r.h));
  return {
    x: Math.min(Math.max(0, r.x), 1 - w),
    y: Math.min(Math.max(0, r.y), 1 - h),
    w,
    h,
  };
}

/* Where a pane goes when it arrives beside `ref`: snug against that edge and
 * the same size, out of the free space the canvas has there. Only when there
 * is none does `ref` give up half of its own rectangle — an arriving agent
 * has to come from somewhere, and taking it from the one pane the user
 * pointed at beats resizing the layout. `ref` is a live entry of the caller's
 * rects, so that half is taken by writing to it. */
export function placeBeside(ref, dir, { gapX, gapY, minW, minH }) {
  const after = dir === 'right' || dir === 'down';
  const col = dir === 'right' || dir === 'left';
  const pos = col ? 'x' : 'y';
  const len = col ? 'w' : 'h';
  const gap = col ? gapX : gapY;
  const min = col ? minW : minH;
  const r = { ...ref };

  const room = after ? 1 - (ref[pos] + ref[len] + gap) : ref[pos] - gap;
  if (room >= min) {
    r[len] = Math.min(ref[len], room);
    r[pos] = after ? ref[pos] + ref[len] + gap : ref[pos] - gap - r[len];
    return clampRect(r, minW, minH);
  }
  const half = (ref[len] - gap) / 2;
  if (half < min) return clampRect(r, minW, minH); // nothing left to split: overlap
  r[len] = half;
  ref[len] = half;
  if (after) r[pos] = ref[pos] + half + gap;
  else ref[pos] = r[pos] + half + gap;
  return clampRect(r, minW, minH);
}

// n panes in even rows, the shape auto-organize would give, as rectangles
export function packRects(n, gapX, gapY) {
  const counts = squareCounts(n);
  const h = (1 - gapY * (counts.length - 1)) / counts.length;
  const rects = [];
  counts.forEach((count, r) => {
    const w = (1 - gapX * (count - 1)) / count;
    for (let c = 0; c < count; c++) rects.push({ x: c * (w + gapX), y: r * (h + gapY), w, h });
  });
  return rects;
}

/* Keep one width per pane and one height per row, padding anything new with a
 * full share and dropping what the layout no longer has. */
export function fitTracks(counts, { colFr, rowFr, tailColFr }) {
  return {
    rowFr: counts.map((_, r) => rowFr[r] ?? 1),
    tailColFr: counts.map((_, r) => tailColFr[r] ?? 0),
    colFr: counts.map((count, r) => {
      const fr = colFr[r] ? [...colFr[r]] : [];
      while (fr.length < count) fr.push(1);
      fr.length = count;
      return fr;
    }),
  };
}

/* Which part of a pane a drag is over, from the pointer's position inside it
 * (fractions): within 20% of an edge it is that edge, else the middle. */
export function dropZoneAt(x, y) {
  const edges = [['left', x], ['right', 1 - x], ['up', y], ['down', 1 - y]];
  const [zone, d] = edges.reduce((a, b) => (b[1] < a[1] ? b : a));
  return d < 0.2 ? zone : 'swap';
}

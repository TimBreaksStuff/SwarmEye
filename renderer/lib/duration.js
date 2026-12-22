/* renderer/lib/duration.js — a span of time as "1d 3h", "1h 12m" or "3m".
 * Elapsed time rounds down; time remaining rounds up (pass Math.ceil), so a
 * countdown never shows "0m" while it still has seconds left on it. Used by
 * the notification rows and the usage countdowns. */

export function fmtDur(ms, round = Math.floor) {
  const minutes = round(ms / 60000);
  const d = Math.floor(minutes / 1440);
  const h = Math.floor((minutes % 1440) / 60);
  const min = minutes % 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${min}m`;
  return `${min}m`;
}

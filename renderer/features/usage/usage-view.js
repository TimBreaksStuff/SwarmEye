/* renderer/features/usage/usage-view.js — the rail's usage sections:
 * Anthropic's two windows as mini bars and gauges, OpenRouter's spend and
 * credits, Grok's period spend. The OpenRouter and Grok sections poll on
 * their own; the Anthropic snapshot arrives through usage-live.js. */

import { fmtDur } from '../../lib/duration.js';

const usageEl = document.getElementById('usage');
let lastUsage = null;

// time remaining rounds up, so a countdown never shows "0m" while it still has
// seconds left on it. Public: usage-warnings.js dates its toasts with it
export const fmtIn = (ms) => (ms <= 0 ? 'now' : fmtDur(ms, Math.ceil));

// the expanded rail labels each bar with its level and a one-unit countdown
// ("3h", "2d") — the collapsed rail hides that head and shows the bar alone
function fmtCountdown(ms) {
  const min = Math.max(0, Math.ceil(ms / 60000));
  if (min >= 1440) return `${Math.floor(min / 1440)}d`;
  if (min >= 60) return `${Math.floor(min / 60)}h`;
  return `${min}m`;
}

function renderRow(rowId, data) {
  const fill = document.getElementById(rowId).querySelector('.u-fill');
  const pctEl = document.getElementById(rowId + '-pct');
  const inEl = document.getElementById(rowId + '-in');
  if (!data || data.usedPct == null) {
    fill.style.setProperty('--u', '0%');
    fill.classList.remove('warn', 'crit');
    pctEl.textContent = '—';
    inEl.textContent = '';
    return null;
  }
  const p = Math.max(0, Math.min(100, data.usedPct));
  fill.style.setProperty('--u', p + '%');
  pctEl.textContent = p + '%';
  inEl.textContent = data.resetsAt ? fmtCountdown(new Date(data.resetsAt) - Date.now()) : '';
  fill.classList.toggle('warn', p >= 75 && p < 90);
  fill.classList.toggle('crit', p >= 90);
  return p;
}

// radial-dial equivalent of renderRow, for the expanded rail's usage gauges
const GAUGE_CIRC = 201; // 2 * PI * r(32), matches the SVGs' stroke-dasharray
function renderGauge(gaugeId, subId, data) {
  const fill = document.getElementById(gaugeId).querySelector('.gauge-fill');
  const pctEl = document.getElementById(gaugeId).querySelector('.gauge-pct');
  const subEl = document.getElementById(subId);
  if (!data || data.usedPct == null) {
    fill.style.strokeDashoffset = String(GAUGE_CIRC);
    fill.classList.remove('warn', 'crit');
    pctEl.textContent = '—';
    subEl.textContent = '';
    return;
  }
  const p = Math.max(0, Math.min(100, data.usedPct));
  fill.style.strokeDashoffset = String(Math.round(GAUGE_CIRC * (1 - p / 100)));
  fill.classList.toggle('warn', p >= 75 && p < 90);
  fill.classList.toggle('crit', p >= 90);
  pctEl.textContent = p + '%';
  subEl.textContent = data.resetsAt ? `resets in ${fmtIn(new Date(data.resetsAt) - Date.now())}` : '';
}

const usageGaugesEl = document.getElementById('usage-gauges');

export function renderUsage(snapshot) {
  if (snapshot) lastUsage = snapshot;
  const s = lastUsage;
  if (!s) return;

  // the collapsed rail has no room for text — the mini bars carry the
  // levels and the full detail lives in the tooltip; the expanded rail's
  // gauges spell out the percentage and reset countdown directly
  // a degraded snapshot blanks every widget — renderRow/renderGauge already
  // treat "no data" as empty, so the failure case is just an absent window
  const u = s.ok ? s : {};
  renderRow('usage-5h', u.fiveHour);
  renderRow('usage-7d', u.weekly);
  renderGauge('gauge-5h', 'gauge-5h-sub', u.fiveHour);
  renderGauge('gauge-7d', 'gauge-7d-sub', u.weekly);
  usageEl.dataset.tip = usageGaugesEl.dataset.tip = 'click to refresh';
}

// keep "resets in" countdowns fresh between polls
setInterval(() => { renderUsage(null); renderGrokUsage(null); }, 30000);

/* --- OpenRouter usage: the second section under the Anthropic bars -------
 * Two rows — what today cost, as a bare figure, and a bar for what is left
 * of the credits bought. A key whose account balance is unreadable falls
 * back to that key's own spend limit; with neither, the bar stays empty and the dollar
 * figures still show. Five-minute poll — since 1.60.32 this is the app's
 * only OpenRouter spend request; main still caches it for a minute, which
 * is what keeps a click on the block from hammering the endpoint. */
const usageTitleEl = document.getElementById('usage-title');
const orTitleEl = document.getElementById('or-usage-title');
const orEl = document.getElementById('usage-or');
const fmtUsd = (v) => (v == null ? '—' : '$' + (v < 10 ? v.toFixed(2) : Math.round(v)));
let orSectionOn = true; // ⌨ Options; see setUsageSection below

function renderOrRow(rowId, pct, text) {
  const fill = document.getElementById(rowId).querySelector('.u-fill');
  const p = pct == null ? null : Math.max(0, Math.min(100, Math.round(pct)));
  fill.style.setProperty('--u', (p == null ? 0 : p) + '%');
  fill.classList.toggle('warn', p != null && p >= 75 && p < 90);
  fill.classList.toggle('crit', p != null && p >= 90);
  document.getElementById(rowId + '-pct').textContent = p == null ? '—' : p + '%';
  document.getElementById(rowId + '-in').textContent = text;
}

function renderOrUsage(s) {
  const total = s.credits ? s.credits.total : s.limit;
  const used = s.credits ? s.credits.used
    : (s.limit != null && s.remaining != null ? s.limit - s.remaining : null);
  const left = total != null && used != null ? total - used : s.remaining;
  const share = (v) => (total > 0 && v != null ? (v / total) * 100 : null);
  document.getElementById('usage-or-today-in').textContent = fmtUsd(s.daily);
  renderOrRow('usage-or-credits', share(used), left == null ? '—' : fmtUsd(left) + ' left');
  orEl.dataset.tip = 'OpenRouter — today ' + fmtUsd(s.daily) + ' · week ' + fmtUsd(s.weekly)
    + ' · month ' + fmtUsd(s.monthly)
    + (total != null ? ' · ' + fmtUsd(left) + ' of ' + fmtUsd(total) + ' credits left' : '')
    + ' — click to refresh';
  // a poll in flight when the section was switched off must not unhide it
  orTitleEl.hidden = orEl.hidden = !orSectionOn;
}

async function pollOrUsage() {
  if (!orSectionOn) return;
  const s = await window.swarm.openrouterSpend();
  if (s) { renderOrUsage(s); return; }
  // main answers null both for "no key saved" and for a failed fetch — only
  // the first should hide the section; a transient error keeps the last
  // numbers on screen rather than flickering the rail
  const st = await window.swarm.openrouterStatus();
  if (!st.configured) orTitleEl.hidden = orEl.hidden = true;
}
pollOrUsage();
setInterval(pollOrUsage, 5 * 60 * 1000);
// a key saved or forgotten in Options reaches the rail without a poll's wait
window.addEventListener('openrouter:changed', pollOrUsage);
orEl.addEventListener('click', pollOrUsage);

/* --- Grok usage: the third section, under the OpenRouter one -----------
 * It is shaped differently from the two above on purpose. x.ai reports no
 * allowance figure for a subscription — no percentage used, no included
 * limit — so there is nothing to fill a bar with, and inventing one would be
 * the one thing this panel must never do. What it does report is the usage
 * period the account is on, and Grok itself writes down what every turn
 * cost; main sums those inside the period (see main/upstreams/grok.js usage()).
 *
 * So: what this period has cost, what today has cost, and the countdown to
 * the reset. A bar appears only for an account with an on-demand cap, which
 * is the one ceiling here that is real. The section is expanded-rail only —
 * the 57px rail shows bars, and this section has none to show.
 */
const grokTitleEl = document.getElementById('grok-usage-title');
const grokEl = document.getElementById('usage-grok');
let lastGrokUsage = null;
let grokSectionOn = true; // ⌨ Options; see setUsageSection below

function renderGrokUsage(snapshot) {
  if (snapshot) lastGrokUsage = snapshot;
  const s = lastGrokUsage;
  if (!s) return;
  document.getElementById('usage-grok-period-label').textContent = s.periodLabel || 'Period';
  document.getElementById('usage-grok-period-pct').textContent = fmtUsd(s.periodSpend);
  document.getElementById('usage-grok-period-in').textContent = s.resetsAt
    ? fmtCountdown(s.resetsAt - Date.now()) : '';
  document.getElementById('usage-grok-today-in').textContent = fmtUsd(s.todaySpend);

  // the only honest bar in this section, and most accounts have no cap at all
  const capped = s.onDemandCap > 0;
  document.getElementById('u-grok-ondemand').hidden = !capped;
  if (capped) {
    const used = s.onDemandUsed || 0;
    renderOrRow('usage-grok-ondemand', (used / s.onDemandCap) * 100,
      fmtUsd(s.onDemandCap - used) + ' left');
  }

  grokEl.dataset.tip = (s.tier ? s.tier + ' — ' : '')
    + 'what grok recorded on this machine: ' + fmtUsd(s.todaySpend) + ' today, '
    + fmtUsd(s.periodSpend) + ' this ' + (s.periodLabel || 'period').toLowerCase()
    + (s.resetsAt ? ', resets in ' + fmtIn(s.resetsAt - Date.now()) : '')
    + (s.prepaid ? ' · ' + fmtUsd(s.prepaid) + ' prepaid' : '')
    + ' — x.ai reports no allowance figure for a subscription, so there is no'
    + ' percentage to show. Click to refresh.';
  grokTitleEl.hidden = grokEl.hidden = !grokSectionOn;
}

async function pollGrokUsage() {
  if (!grokSectionOn) return;
  // null means no Grok catalog is saved — the section belongs to an account
  // that connected one, exactly as the OpenRouter block belongs to a key
  const s = await window.swarm.grokUsage();
  if (s) renderGrokUsage(s);
  else if (!lastGrokUsage) grokTitleEl.hidden = grokEl.hidden = true;
}
pollGrokUsage();
setInterval(pollGrokUsage, 5 * 60 * 1000);
// Connect or Forget in Options reaches the rail without a poll's wait
window.addEventListener('grok:changed', () => { lastGrokUsage = null; pollGrokUsage(); });
grokEl.addEventListener('click', pollGrokUsage);

/* ⌨ Options can switch any of the three sections out of the rail entirely —
 * head and rows, in both menu sizes. Switching a polled one off also stops
 * its poll; switching it back on re-reads rather than waiting five minutes.
 * Neither of those two ever *unhides* by itself: no key and no catalog means
 * the section stays gone whatever this says. */
export function setUsageSection(which, on) {
  if (which === 'anthropic') {
    usageTitleEl.hidden = usageEl.hidden = usageGaugesEl.hidden = !on;
    return;
  }
  if (which === 'grok') {
    grokSectionOn = on;
    if (on) pollGrokUsage();
    else grokTitleEl.hidden = grokEl.hidden = true;
    return;
  }
  orSectionOn = on;
  if (on) pollOrUsage();
  else orTitleEl.hidden = orEl.hidden = true;
}

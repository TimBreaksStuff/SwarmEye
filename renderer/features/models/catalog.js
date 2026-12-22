/* renderer/features/models/catalog.js — the non-Claude models this renderer
 * knows about, one list per upstream, as main last handed them over.
 *
 * install(upstream, models) extends the model pickers with a catalog: rows
 * pushed into MODELS (pane-const.js) cover selects built later from that
 * table, and an <optgroup> per upstream goes into the one select built
 * synchronously at load (the Options default model). The launch card
 * and the + Agent menu read models(upstream) per pick instead. Values are the
 * upstream's own spelling plus the slug (grammar.js spelling()). */

import { MODELS } from '../pane/pane-const.js';
import { Launcher } from '../launcher/launcher.js';
import { spelling } from './grammar.js';

const GROUP = {
  openrouter: 'OpenRouter', local: 'Local', openai: 'OpenAI',
  codex: 'Codex', grok: 'Grok', kiro: 'Kiro', cursor: 'Cursor',
};
const LISTS = Object.fromEntries(Object.keys(GROUP).map((id) => [id, []]));
let endpointHost = '';

export const models = (upstream) => LISTS[upstream];

/* The local endpoint's host, for the pane chip that has to name where an
 * agent's tokens are actually going. */
export const localHost = () => endpointHost;
export function setLocalHost(baseUrl) {
  endpointHost = String(baseUrl || '').replace(/^https?:\/\//, '').replace(/\/.*$/, '');
}

/* Re-runnable by construction: the previous rows come out before the new ones
 * go in, so a refreshed catalog — or an endpoint that just lost its models —
 * is reflected without a restart. Each upstream has its own group, matched by
 * label, so installing one never eats another's. */
function installRows(prefix, groupLabel, list) {
  for (let i = MODELS.length - 1; i >= 0; i--) {
    if (MODELS[i][0].startsWith(prefix)) MODELS.splice(i, 1);
  }
  for (const m of list) MODELS.push([prefix + m.id, m.id]);
  for (const sel of [document.getElementById('default-model-sel')]) {
    if (!sel) continue;
    const was = sel.value; // swapping a group drops a selected row of its own
    const old = sel.querySelector(`optgroup[label="${groupLabel}"]`);
    if (!list.length) {
      if (old) old.remove();
    } else {
      const grp = document.createElement('optgroup');
      grp.label = groupLabel;
      for (const m of list) {
        const opt = document.createElement('option');
        opt.value = prefix + m.id;
        opt.textContent = m.id;
        grp.appendChild(opt);
      }
      if (old) sel.replaceChild(grp, old); else sel.appendChild(grp);
    }
    if (was) sel.value = was;
  }
}

export function install(upstream, list) {
  if (!(upstream in LISTS)) throw new Error('no such upstream: ' + upstream);
  list = Array.isArray(list) ? list : [];
  // an OpenRouter catalog only ever grows in: no key means no fetch, and the
  // key row says so — an empty list here is "not fetched", not "none"
  if (upstream === 'openrouter' && !list.length) return;
  LISTS[upstream] = list;
  installRows(spelling(upstream), GROUP[upstream], list);
  // the launch card's Provider select unlocks that upstream's option
  if (Launcher.catalogChanged) Launcher.catalogChanged();
  if (upstream === 'openrouter') restoreDefault();
}

/* Every catalog main keeps (config:get's `<upstream>Models`), at boot. */
export function installFromConfig(cfg) {
  setLocalHost(cfg.localBaseUrl);
  for (const id of Object.keys(GROUP)) install(id, cfg[id + 'Models'] || []);
}

/* A stored OpenRouter default was unappliable while the options didn't exist
 * yet — the select fell back to its first row; set it right. A default saved
 * before clean-everywhere ('or:') migrates once. */
function restoreDefault() {
  let want = localStorage.getItem('swarmeye.defaultModel');
  if (want && want.startsWith('or:')) {
    want = 'oc:' + want.slice(3);
    localStorage.setItem('swarmeye.defaultModel', want);
  }
  if (want && want.startsWith('oc:')) {
    const sel = document.getElementById('default-model-sel');
    if (sel) sel.value = want;
    Launcher.setDefaults({ defaultModel: want });
  }
}

/* Whether any non-Claude model is installed at all. Asking one list by name
 * is how a user with only a local endpoint (or only an OpenAI key) found the
 * model picker refusing to open. */
export const hasAny = () => Object.values(LISTS).some((l) => l.length > 0);

/* The context window a catalog knows for a bare slug, 0 when none carries one
 * (the meter then falls back to the Claude guess). Every catalog is searched:
 * the caller has already thrown the prefix away, and asking one list by name
 * was how a local pane's meter kept measuring against a 200k window its
 * server never had. */
export function ctxOf(slug) {
  if (!slug) return 0;
  for (const list of Object.values(LISTS)) {
    const known = list.find((m) => m.id === slug);
    if (known && known.ctx > 0) return known.ctx;
  }
  return 0;
}

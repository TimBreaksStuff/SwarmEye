/* Explorer: a dock on the right of the grid with the selected workspace's
 * folder as a tree, and a plain-text editor for the file picked in it.
 *
 * Folders load as they are expanded; .git and whatever the repo's .gitignore
 * ignores stay out (main/files.js). Agents edit these same files, so a save
 * only lands on the version that was opened — anything newer on disk turns
 * the save into a question: overwrite it, or reload theirs. */

import { dragWidth, elt } from '../../lib/dom.js';
import { Icons } from '../../lib/icons.js';
import { modHeld } from '../../lib/keys.js';

export const Explorer = (() => {
  const $ = (id) => document.getElementById(id);
  const el = $('explorer');
  const btnEl = $('explorer-btn');
  const treeEl = $('explorer-tree');
  const msgEl = $('explorer-msg');
  const newForm = $('explorer-new');
  const newLabel = $('explorer-new-label');
  const newName = $('explorer-new-name');
  const editorEl = $('explorer-editor');
  const fileNameEl = $('explorer-file-name');
  const saveBtn = $('explorer-save');
  const askEl = $('explorer-ask');
  const askText = $('explorer-ask-text');
  const askBtns = $('explorer-ask-btns');
  const textEl = $('explorer-text');
  const fileMsgEl = $('explorer-file-msg');
  const titleEl = $('explorer-title');
  const filterEl = $('explorer-filter-input');
  const countEl = $('explorer-count');
  const selEl = $('explorer-sel');

  const MIN_WIDTH = 280;

  const CHEVRON = '<svg class="ex-cv" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" '
    + 'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';
  const FOLDER = '<svg class="ex-icon" viewBox="0 0 24 24" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true">'
    + '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';
  const FILE = '<svg class="ex-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" '
    + 'stroke-linejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/>'
    + '<path d="M14 3v5h5"/></svg>';
  // extension -> [tag, tint]; any other extension shows itself, untinted
  const TYPES = {
    md: ['MD', 'blue'], ts: ['TS', 'blue'], json: ['JSON', 'orange'],
    js: ['JS', 'yellow'], mjs: ['JS', 'yellow'], cjs: ['JS', 'yellow'],
    todo: ['TODO', 'violet'], command: ['SH', ''],
  };

  let workspaceId = null;
  const listing = new Map(); // folder rel ('' = root) -> files:list result
  const expanded = new Set(); // folder rels shown open
  let selected = null; // { rel, dir } — where "new file" goes
  let doc = null; // the open file: { wsId, rel, mtimeMs, saved, crlf, tab }
  let shown = null; // { wsId, rel } of what the editor area shows, readable or not
  let creating = null; // 'file' | 'dir' while the name box is up
  let filter = ''; // lower-cased "Filter files…" text
  let getWorkspaceName = () => '';

  const join = (dir, name) => (dir ? dir + '/' + name : name);
  const parentOf = (rel) => (rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '');
  const isDirty = () => !!doc && textEl.value !== doc.saved;

  function setMsg(node, text) {
    node.textContent = text || '';
    node.hidden = !text;
  }

  /* ---- tree ---- */

  async function fetchDir(rel) {
    const ws = workspaceId;
    const r = await window.swarm.listDir(ws, rel);
    if (ws === workspaceId) listing.set(rel, r); // a switch mid-flight drops it
  }

  async function refresh() {
    if (!workspaceId) { render(); return; }
    await Promise.all(['', ...expanded].map(fetchDir));
    render();
  }

  function fileType(name) {
    const lower = name.toLowerCase();
    if (lower.startsWith('.git')) return ['GIT', ''];
    const dot = lower.lastIndexOf('.');
    const ext = dot > 0 ? lower.slice(dot + 1) : '';
    return TYPES[ext] || [ext.length <= 4 ? ext.toUpperCase() : '', ''];
  }

  const indent = (node, depth) => { node.style.paddingLeft = 10 + depth * 16 + 'px'; };

  function note(depth, text, err) {
    const r = elt('div', 'ex-row ex-note' + (err ? ' ex-err' : ''));
    indent(r, depth);
    r.append(elt('span', 'ex-cv'), elt('span', 'ex-name', text));
    return r;
  }

  function entryRow(depth, e, child, open) {
    const node = elt('button', 'ex-row ' + (e.dir ? 'ex-dir' : 'ex-file'));
    indent(node, depth);
    node.type = 'button';
    node.dataset.rel = child;
    node.dataset.dir = e.dir ? '1' : '';
    node.setAttribute('role', 'treeitem');
    const sel = selected?.rel === child;
    node.classList.toggle('sel', sel);
    node.setAttribute('aria-selected', String(sel));
    node.classList.toggle('current', !!shown && shown.wsId === workspaceId && shown.rel === child);
    if (e.dir) {
      node.setAttribute('aria-expanded', String(open));
      node.innerHTML = CHEVRON + FOLDER;
      node.append(elt('span', 'ex-name', e.name));
    } else {
      const [tag, tint] = fileType(e.name);
      node.innerHTML = '<span class="ex-cv"></span>' + FILE;
      if (tint) node.dataset.tint = tint;
      node.append(elt('span', 'ex-name', e.name), elt('span', 'ex-tag', tag));
    }
    return node;
  }

  /* A filter only sees folders already loaded (open ones): an entry shows if
   * its name matches or something open below it does. A folder whose own name
   * matches shows everything open under it. */
  function hit(rel, e) {
    if (e.name.toLowerCase().includes(filter)) return true;
    const child = join(rel, e.name);
    const r = e.dir && expanded.has(child) && listing.get(child);
    return !!(r && r.ok && r.entries.some((c) => hit(child, c)));
  }

  function renderDir(rel, depth, out, all) {
    const r = listing.get(rel);
    if (!r) { out.push(note(depth, 'loading…')); return; }
    if (!r.ok) { out.push(note(depth, r.reason, true)); return; }
    if (!r.entries.length && rel) out.push(note(depth, 'empty'));
    let group = null;
    for (const e of r.entries) {
      if (!all && !hit(rel, e)) continue;
      // the top level reads as two groups, folders first (main sorts them so)
      if (!rel && group !== e.dir) {
        group = e.dir;
        out.push(elt('div', 'ex-grp', e.dir ? 'Folders' : 'Files'));
      }
      const child = join(rel, e.name);
      const open = e.dir && expanded.has(child);
      out.push(entryRow(depth, e, child, open));
      if (open) renderDir(child, depth + 1, out, all || e.name.toLowerCase().includes(filter));
    }
  }

  function renderFoot() {
    const r = listing.get('');
    const n = (k, one) => k + ' ' + one + (k === 1 ? '' : 's');
    if (r?.ok) {
      const dirs = r.entries.filter((e) => e.dir).length;
      countEl.textContent = n(dirs, 'folder') + ' · ' + n(r.entries.length - dirs, 'file');
    } else countEl.textContent = '';
    selEl.textContent = selected ? selected.rel.slice(selected.rel.lastIndexOf('/') + 1) : '';
  }

  function render() {
    titleEl.textContent = workspaceId ? getWorkspaceName(workspaceId) || '' : '';
    if (!workspaceId) {
      treeEl.replaceChildren();
      renderFoot();
      setMsg(msgEl, 'open a workspace first');
      return;
    }
    const out = [];
    renderDir('', 0, out, !filter);
    if (filter && !out.length) out.push(note(0, 'no match in the open folders'));
    treeEl.replaceChildren(...out);
    renderFoot();
    setMsg(msgEl, listing.get('')?.warning || '');
  }

  async function toggleDir(rel) {
    if (expanded.has(rel)) { expanded.delete(rel); render(); return; }
    expanded.add(rel);
    render();
    await fetchDir(rel);
    render();
  }

  /* ---- editor ---- */

  function syncDirty() {
    saveBtn.disabled = !isDirty();
    editorEl.classList.toggle('dirty', isDirty());
  }

  function showFile(rel, wsId) {
    shown = { wsId, rel };
    editorEl.hidden = false;
    el.classList.add('has-file');
    const other = wsId !== workspaceId ? '(other workspace) ' : '';
    fileNameEl.textContent = other + rel;
    fileNameEl.title = rel;
    hideAsk();
  }

  async function load(rel, ws = workspaceId) {
    selected = { rel, dir: false };
    const r = await window.swarm.readFile(ws, rel);
    showFile(rel, ws);
    if (!r.ok) {
      doc = null;
      textEl.hidden = true;
      saveBtn.hidden = true;
      setMsg(fileMsgEl, 'not opened: ' + r.reason);
      render();
      return;
    }
    // a textarea normalizes CRLF to LF; the file gets its own endings back on save
    const crlf = r.text.includes('\r\n');
    const text = crlf ? r.text.replace(/\r\n/g, '\n') : r.text;
    doc = { wsId: ws, rel, mtimeMs: r.mtimeMs, saved: text, crlf, tab: /^\t/m.test(text) ? '\t' : '  ' };
    textEl.hidden = false;
    saveBtn.hidden = false;
    textEl.value = text;
    textEl.scrollTop = 0;
    textEl.setSelectionRange(0, 0);
    setMsg(fileMsgEl, '');
    syncDirty();
    render();
  }

  function closeFile() {
    doc = null;
    shown = null;
    textEl.value = '';
    editorEl.hidden = true;
    el.classList.remove('has-file');
    hideAsk();
    render();
  }

  /* true when written. A refusal because the file moved on disk asks what to
   * do rather than failing; `then` runs once it is resolved by a write. */
  async function save(force = false, then = null) {
    if (!doc) return false;
    const text = textEl.value;
    const target = doc;
    const out = target.crlf ? text.replace(/\n/g, '\r\n') : text;
    const r = await window.swarm.writeFile(target.wsId, target.rel, out, target.mtimeMs, force);
    if (r.ok) {
      target.mtimeMs = r.mtimeMs;
      target.saved = text;
      setMsg(fileMsgEl, '');
      syncDirty();
      return true;
    }
    if (r.reason === 'changed' || r.reason === 'deleted') {
      ask(`${target.rel} was ${r.reason} on disk since you opened it.`, [
        ['Overwrite', async () => { if (await save(true) && then) then(); }],
        ['Reload theirs', () => load(target.rel, target.wsId)],
        ['Cancel', null],
      ]);
      return false;
    }
    setMsg(fileMsgEl, 'not saved: ' + r.reason);
    return false;
  }

  function ask(text, buttons) {
    askText.textContent = text;
    askBtns.replaceChildren(...buttons.map(([label, fn]) => {
      const b = elt('button', '', label);
      b.addEventListener('click', () => { hideAsk(); if (fn) fn(); });
      return b;
    }));
    askEl.hidden = false;
  }

  function hideAsk() {
    askEl.hidden = true;
    askBtns.replaceChildren();
  }

  /* Anything that would replace the open file goes through here first. */
  function guard(action) {
    if (!isDirty()) { action(); return; }
    ask(`Unsaved changes to ${doc.rel}.`, [
      ['Save', async () => { if (await save(false, action)) action(); }],
      ['Discard', action],
      ['Cancel', null],
    ]);
  }

  /* ---- new file / folder ---- */

  function targetDir() {
    if (!selected) return '';
    return selected.dir ? selected.rel : parentOf(selected.rel);
  }

  function startCreate(kind) {
    if (!workspaceId) return;
    creating = kind;
    newLabel.textContent = `new ${kind === 'dir' ? 'folder' : 'file'} in ${targetDir() || '/'}`;
    newName.value = '';
    newForm.hidden = false;
    setMsg(msgEl, '');
    newName.focus();
  }

  function endCreate() {
    creating = null;
    newForm.hidden = true;
  }

  async function submitCreate() {
    const dir = targetDir();
    const kind = creating;
    const r = await window.swarm.createEntry(workspaceId, dir, newName.value, kind);
    if (!r.ok) { setMsg(msgEl, r.reason); newName.focus(); return; }
    endCreate();
    if (dir) expanded.add(dir);
    if (kind === 'dir') expanded.add(r.rel);
    selected = { rel: r.rel, dir: kind === 'dir' };
    await refresh();
    if (kind === 'file') guard(() => load(r.rel));
  }

  /* ---- dock ---- */

  function toggle(show) {
    el.hidden = !show;
    btnEl.classList.toggle('active', show);
    btnEl.setAttribute('aria-pressed', String(show));
    if (show) refresh(); // agents add files while it is closed
  }

  /* The tree follows the selected workspace. An open file with unsaved
   * changes stays put and still saves to its own workspace; a clean one
   * belongs to the old tree and closes with it. */
  function setWorkspace(id) {
    if (id === workspaceId) return;
    workspaceId = id;
    listing.clear();
    expanded.clear();
    selected = null;
    endCreate();
    setMsg(msgEl, '');
    if (shown && !isDirty()) closeFile();
    else if (shown) showFile(shown.rel, shown.wsId);
    if (!el.hidden) refresh();
  }

  function init({ getWorkspaceId, getWorkspaceName: nameOf }) {
    workspaceId = getWorkspaceId();
    getWorkspaceName = nameOf;
    Icons.set($('explorer-new-file'), 'file-plus');
    Icons.set($('explorer-new-dir'), 'folder-plus');
    Icons.set($('explorer-refresh'), 'refresh');
    Icons.set($('explorer-close'), 'close');
    Icons.set($('explorer-file-close'), 'close');
    dragWidth($('explorer-resizer'), el, { key: 'swarmeye.explorerWidth', min: MIN_WIDTH });

    btnEl.addEventListener('click', () => toggle(el.hidden));
    $('explorer-close').addEventListener('click', () => toggle(false));
    $('explorer-refresh').addEventListener('click', refresh);
    $('explorer-new-file').addEventListener('click', () => startCreate('file'));
    $('explorer-new-dir').addEventListener('click', () => startCreate('dir'));
    $('explorer-file-close').addEventListener('click', () => guard(closeFile));
    saveBtn.addEventListener('click', () => save());

    treeEl.addEventListener('click', (e) => {
      const node = e.target.closest('.ex-row[data-rel]');
      if (!node) return;
      const rel = node.dataset.rel;
      if (node.dataset.dir) {
        selected = { rel, dir: true };
        toggleDir(rel);
      } else if (!(shown && shown.wsId === workspaceId && shown.rel === rel)) {
        guard(() => load(rel));
      }
    });

    filterEl.addEventListener('input', () => {
      filter = filterEl.value.trim().toLowerCase();
      render();
    });
    filterEl.addEventListener('keydown', (e) => {
      e.stopPropagation(); // typing a filter must not cycle agents
      if (e.key === 'Escape' && filterEl.value) { filterEl.value = ''; filter = ''; render(); }
    });

    newForm.addEventListener('submit', (e) => { e.preventDefault(); submitCreate(); });
    newName.addEventListener('keydown', (e) => {
      e.stopPropagation(); // typing a name must not cycle agents
      if (e.key === 'Escape') { endCreate(); setMsg(msgEl, listing.get('')?.warning || ''); }
    });

    textEl.addEventListener('input', syncDirty);
    textEl.addEventListener('keydown', (e) => {
      // the editor owns the keyboard while focused: Tab indents here, it does
      // not move to the next agent
      e.stopPropagation();
      if (modHeld(e) && !e.shiftKey && e.code === 'KeyS') { e.preventDefault(); save(); return; }
      if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && doc) {
        e.preventDefault();
        // insertText keeps the textarea's own undo stack intact
        document.execCommand('insertText', false, doc.tab);
      }
    });
  }

  return { init, setWorkspace };
})();

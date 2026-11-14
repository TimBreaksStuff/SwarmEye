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

  const MIN_WIDTH = 280;

  let workspaceId = null;
  const listing = new Map(); // folder rel ('' = root) -> files:list result
  const expanded = new Set(); // folder rels shown open
  let selected = null; // { rel, dir } — where "new file" goes
  let doc = null; // the open file: { wsId, rel, mtimeMs, saved, crlf, tab }
  let shown = null; // { wsId, rel } of what the editor area shows, readable or not
  let creating = null; // 'file' | 'dir' while the name box is up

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

  function row(depth, cls, text) {
    const r = elt('div', 'ex-row ' + cls);
    r.style.paddingLeft = 8 + depth * 12 + 'px';
    r.append(elt('span', 'ex-caret'), elt('span', 'ex-name', text));
    return r;
  }

  function renderDir(rel, depth, out) {
    const r = listing.get(rel);
    if (!r) { out.push(row(depth, 'ex-note', 'loading…')); return; }
    if (!r.ok) { out.push(row(depth, 'ex-note ex-err', r.reason)); return; }
    if (!r.entries.length && rel) out.push(row(depth, 'ex-note', 'empty'));
    for (const e of r.entries) {
      const child = join(rel, e.name);
      const open = e.dir && expanded.has(child);
      const node = row(depth, e.dir ? 'ex-dir' : 'ex-file', e.name);
      node.dataset.rel = child;
      node.dataset.dir = e.dir ? '1' : '';
      node.setAttribute('role', 'treeitem');
      if (e.dir) node.firstChild.textContent = open ? '▾' : '▸';
      node.classList.toggle('sel', selected?.rel === child);
      node.classList.toggle('current', !!shown && shown.wsId === workspaceId && shown.rel === child);
      out.push(node);
      if (open) renderDir(child, depth + 1, out);
    }
  }

  function render() {
    if (!workspaceId) {
      treeEl.replaceChildren();
      setMsg(msgEl, 'open a workspace first');
      return;
    }
    const out = [];
    renderDir('', 0, out);
    treeEl.replaceChildren(...out);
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

  function init({ getWorkspaceId }) {
    workspaceId = getWorkspaceId();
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

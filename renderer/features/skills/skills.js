/* Skills screen: install Claude Code skills from a GitHub repo URL, toggle
 * whether they're symlinked into every agent (~/.claude/skills/) or left for
 * manual per-project use, optionally mark one "active" so it's auto-invoked
 * at the start of every new agent instead of waiting on the model's own
 * judgment (see getActiveSkills/app.js), and surface background update checks.
 * Also lists skills found on disk that SwarmEye never installed — the ones an
 * agent writes itself — each under a header for the folder it was found in.
 * Fully self-contained — owns its own list and talks to window.swarm
 * directly; no other screen needs to know about skill state. Exports
 * `Skills`, which the launch sequence (addagent/inject.js) reads. */

import { Confirm } from '../../lib/confirm.js';
import { elt } from '../../lib/dom.js';
import { Icons } from '../../lib/icons.js';
import { toast } from '../../lib/toast.js';

export const Skills = (() => {
  const listEl = document.getElementById('skills-list');
  const emptyEl = document.getElementById('skills-empty');
  const emptyTitleEl = document.getElementById('skills-empty-title');
  const emptyAddBtn = document.getElementById('skills-empty-add');
  const addBtn = document.getElementById('skills-add-btn');
  const formEl = document.getElementById('skills-form');
  const urlEl = document.getElementById('skills-form-url');
  const cancelBtn = document.getElementById('skills-form-cancel');
  const submitBtn = document.getElementById('skills-form-submit');
  const statsTotalEl = document.getElementById('skills-stats-total');
  const statsEnabledEl = document.getElementById('skills-stats-enabled');
  const statsActiveEl = document.getElementById('skills-stats-active');
  const statsUpdatesEl = document.getElementById('skills-stats-updates');
  const searchEl = document.getElementById('skills-search');
  const updateAllBtn = document.getElementById('skills-update-all-btn');
  const updateAllNEl = document.getElementById('skills-update-all-n');

  let skills = [];
  let loaded = false; // list fetched at least once — see getActiveSkills
  let query = ''; // the filter box, lowercased

  /* repoIds currently collapsed by the user — toggled without a full
   * render() so the click is a single class flip, not a rebuild */
  const collapsedRepos = new Set();

  const { armOrFire, restoreArmed } = Confirm; // click-twice-to-confirm remove buttons

  /* A loading switch in the LOADING column: a real checkbox drawn as a small
   * switch, its label beside it. `onChange` gets the new checked state. */
  function makeLoadSwitch(label, tip, checked, onChange) {
    const wrap = elt('label', 'skill-load');
    wrap.dataset.tip = tip;
    const box = elt('input', 'skill-switch skill-switch-sm');
    box.type = 'checkbox';
    box.checked = !!checked;
    box.addEventListener('change', async () => {
      box.disabled = true;
      await onChange(box.checked);
    });
    wrap.appendChild(box);
    wrap.appendChild(elt('span', null, label));
    return wrap;
  }

  /* A 36px ghost icon button for the row's right-hand column. */
  function iconBtn(cls, icon, label) {
    const btn = elt('button', 'skill-icon-btn ' + cls);
    Icons.set(btn, icon);
    btn.setAttribute('aria-label', label);
    return btn;
  }

  const repoName = (url) => String(url || '').replace(/^https:\/\/github\.com\//, '');

  const refOf = (skill) => skill.branch + (skill.commit ? '@' + skill.commit : '');

  /* One row of a repo card: ON switch, name + description, the two loading
   * switches, actions. `groupRef` is the ref the card's header shows — a row
   * only repeats its own when it differs. */
  function makeRow(skill, groupRef) {
    const row = elt('div', 'skill-row');
    // tint + "Active" badge: auto-invoked at start (the old accent left edge)
    if (skill.active) row.classList.add('skill-row-is-active');
    if (!skill.enabled && !skill.local && !skill.active) row.classList.add('skill-row-is-off');

    /* A local skill is live purely by sitting where it does, so there's no
     * enable switch to offer — the ON cell stays empty. */
    const on = elt('div', 'skill-row-on');
    if (skill.local) {
      on.dataset.tip = 'Found on disk at ' + skill.dir + ' — already loaded for ' +
        (skill.workspaceId ? 'agents in this workspace' : 'every agent') + ', nothing to enable.';
    } else {
      const checkbox = elt('input', 'skill-switch');
      checkbox.type = 'checkbox';
      checkbox.checked = !!skill.enabled;
      checkbox.setAttribute('aria-label', 'Enable ' + skill.name);
      checkbox.dataset.tip = 'Load this skill for every agent. Claude Code and opencode discover it ' +
        'from ~/.claude/skills/; a pi launch is handed the same folder, because pi does not scan that ' +
        'directory itself. The model loads the full text only when the task matches. Only new agents ' +
        'pick it up — already-running agents need a restart.';
      checkbox.addEventListener('change', async () => {
        checkbox.disabled = true;
        const res = await window.swarm.setSkillEnabled(skill.id, checkbox.checked);
        if (!res || !res.ok) toast('could not update: ' + (res && res.reason), { error: true });
        await refresh();
      });
      on.appendChild(checkbox);
    }
    row.appendChild(on);

    const main = elt('div', 'skill-row-main');
    const title = elt('div', 'skill-row-title');
    title.appendChild(elt('span', 'skill-row-name', skill.name));
    if (skill.active) title.appendChild(elt('span', 'skill-badge-active', 'Active'));
    // provenance: a local skill's folder, or an installed skill's ref when it
    // is not the one its repo card already shows
    const ref = skill.local ? skill.dir : refOf(skill);
    if (skill.local || ref !== groupRef) {
      const chip = elt('span', 'skill-ref', ref);
      if (!skill.local) chip.dataset.tip = skill.repoUrl;
      title.appendChild(chip);
    }
    main.appendChild(title);
    if (skill.description) main.appendChild(elt('div', 'skill-row-desc', skill.description));
    row.appendChild(main);

    // Claude agents only — a typed /command means nothing to the bare
    // harnesses, which is what the toggle beside this one is for
    const BARE_NOTE = ' Claude agents only: for clean, opencode and pi use the next toggle.';
    const activeTip = (skill.local
      ? `Auto-invoke this skill ("/${skill.invokeName}") right when a new agent starts` +
        (skill.workspaceId ? ' in this workspace' : '') + ', instead of waiting on the model to notice it\'s relevant.'
      : `Auto-invoke this skill ("/${skill.id}") right when every new agent starts, instead of ` +
        'waiting on the model to notice it\'s relevant. Turning this on also enables the skill.') + BARE_NOTE;
    // the second switch: inject this skill into bare-harness agents at launch
    // (they have no on-demand skill mechanism — startup is the only way in)
    const orTip = 'Put this skill\'s full text in every new clean, opencode and pi agent\'s '
      + 'system prompt. Enabled already makes it discoverable there; this is the always-on copy, paid '
      + 'on every turn — leave off unless it earns its tokens.'
      + (skill.local ? '' : ' Turning this on also enables the skill.');
    const loading = elt('div', 'skill-row-loading');
    loading.appendChild(makeLoadSwitch('Active in new sessions', activeTip, skill.active, async (v) => {
      const res = await window.swarm.setSkillActive(skill.id, v);
      if (!res || !res.ok) toast('could not update: ' + (res && res.reason), { error: true });
      await refresh();
    }));
    loading.appendChild(makeLoadSwitch('In OpenRouter agents', orTip, skill.orStartup, async (v) => {
      const res = await window.swarm.setSkillOrStartup(skill.id, v);
      if (!res || !res.ok) toast('could not update: ' + (res && res.reason), { error: true });
      await refresh();
    }));
    row.appendChild(loading);

    const actions = elt('div', 'skill-row-actions');

    if (skill.updateAvailable && !skill.local) {
      const updateBtn = iconBtn('skill-update-btn', 'refresh', 'Update ' + skill.name);
      updateBtn.dataset.tip = 'Pull the latest commit for this skill';
      updateBtn.addEventListener('click', async () => {
        updateBtn.disabled = true;
        const res = await window.swarm.updateSkill(skill.id);
        if (!res || !res.ok) toast('update failed: ' + (res && res.reason), { error: true });
        else if (res.movedTo) toast(repoName(skill.repoUrl) + ' moved — relinked to ' + repoName(res.movedTo));
        await refresh();
      });
      actions.appendChild(updateBtn);
    }

    if (!skill.enabled && !skill.local) {
      const copyBtn = iconBtn('skill-copy-btn', 'copy', 'Copy ' + skill.name);
      copyBtn.dataset.tip = 'Copy a command to load this skill in one project\'s terminal';
      copyBtn.addEventListener('click', async () => {
        const cmd = await window.swarm.skillTerminalCommand(skill.id);
        window.swarm.copyText(cmd);
        toast('command copied — paste it into an agent\'s terminal');
      });
      actions.appendChild(copyBtn);
    }

    const removeBtn = iconBtn('skill-remove-btn', 'trash', 'Remove ' + skill.name);
    removeBtn.dataset.tip = skill.local
      ? 'Delete this skill\'s folder from disk (click twice) — there\'s no clone to restore it from'
      : 'Remove this skill (click twice)';
    removeBtn.addEventListener('click', () => {
      armOrFire(removeBtn, 'del:' + skill.id, async () => {
        const res = await window.swarm.removeSkill(skill.id);
        if (!res || !res.ok) toast('could not remove: ' + (res && res.reason), { error: true });
        await refresh();
      });
    });
    // a background skill-update result rebuilds this row mid-confirm — without
    // this the armed look is lost and the next click deletes on the spot
    restoreArmed(removeBtn, 'del:' + skill.id);
    actions.appendChild(removeBtn);

    row.appendChild(actions);
    return row;
  }

  /* Groups the flat skill list by repoId, preserving first-seen order —
   * every skill from the same install shares repoId (see main/skills.js).
   * Filesystem-discovered skills reuse the same mechanism, with their source
   * directory standing in for a repo, so each lands under its own header
   * instead of being mixed into an installed repo's list. */
  function groupByRepo(list) {
    const groups = [];
    const byId = new Map();
    for (const skill of list) {
      let group = byId.get(skill.repoId);
      if (!group) {
        group = {
          repoId: skill.repoId,
          repoUrl: skill.repoUrl,
          local: !!skill.local,
          repoGone: !!skill.repoGone,
          label: skill.local ? skill.sourceLabel : skill.repoUrl,
          skills: [],
        };
        byId.set(skill.repoId, group);
        groups.push(group);
      }
      group.skills.push(skill);
    }
    return groups;
  }

  // the dark rounded tile in front of a repo's name
  const REPO_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" '
    + 'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
    + '<path d="M4 5a2 2 0 0 1 2-2h13v15H6a2 2 0 0 0-2 2z"/><path d="M4 20a2 2 0 0 0 2 2h13v-4"/></svg>';

  /* The ref a repo card shows once in its header: the one most of its skills
   * are on. Skills of one install share it; a row on another shows its own. */
  function commonRef(group) {
    const counts = new Map();
    for (const s of group.skills) counts.set(refOf(s), (counts.get(refOf(s)) || 0) + 1);
    let best = null;
    for (const [ref, n] of counts) if (best === null || n > counts.get(best)) best = ref;
    return best;
  }

  function makeRepoGroup(group) {
    const wrap = elt('section', 'skill-repo-group');
    wrap.setAttribute('aria-label', group.local ? group.label : group.repoUrl);
    const collapsed = collapsedRepos.has(group.repoId);
    if (collapsed) wrap.classList.add('skill-repo-group-collapsed');

    const header = elt('header', 'skill-repo-header');

    const name = group.local ? group.label : repoName(group.repoUrl);
    const chevron = elt('button', 'skill-icon-btn skill-repo-chevron');
    chevron.innerHTML = Icons.markup('chevron');
    chevron.setAttribute('aria-expanded', String(!collapsed));
    chevron.setAttribute('aria-label', 'Collapse ' + name);
    chevron.dataset.tip = 'Collapse/expand this repo\'s skills';
    chevron.addEventListener('click', () => {
      const isCollapsed = wrap.classList.toggle('skill-repo-group-collapsed');
      chevron.setAttribute('aria-expanded', String(!isCollapsed));
      chevron.setAttribute('aria-label', (isCollapsed ? 'Expand ' : 'Collapse ') + name);
      if (isCollapsed) collapsedRepos.add(group.repoId);
      else collapsedRepos.delete(group.repoId);
    });
    header.appendChild(chevron);

    const icon = elt('span', 'skill-repo-icon');
    icon.innerHTML = group.local ? Icons.markup('folder') : REPO_ICON;
    header.appendChild(icon);

    if (group.local) {
      /* No repo to link to and no "Remove all" — deleting a whole source
       * directory is not something to put one click away. */
      header.appendChild(elt('span', 'skill-repo-label skill-repo-label-local', name));
    } else {
      const label = elt('a', 'skill-repo-label', name);
      label.href = group.repoUrl;
      label.dataset.tip = 'Open ' + group.repoUrl;
      label.addEventListener('click', (e) => {
        e.preventDefault();
        window.swarm.openExternal(group.repoUrl);
      });
      header.appendChild(label);
    }

    const n = group.skills.length;
    header.appendChild(elt('span', 'skill-repo-count', n + (n === 1 ? ' skill' : ' skills')));

    const groupRef = group.local ? null : commonRef(group);
    if (group.local) {
      const badge = elt('span', 'skill-ref', 'on disk');
      badge.dataset.tip = 'Skills found in this folder rather than installed from a repo — ' +
        'anything an agent creates here shows up after reopening this screen';
      header.appendChild(badge);
    } else {
      const chip = elt('span', 'skill-ref', groupRef);
      chip.dataset.tip = 'Branch and commit these skills are on';
      header.appendChild(chip);

      if (group.repoGone) {
        const gone = elt('span', 'skill-ref skill-ref-gone', 'source gone');
        gone.dataset.tip = 'GitHub answers 404 for this repo: deleted, or private. ' +
          'The installed copy keeps working but can no longer update.';
        header.appendChild(gone);
      }

      const removeAllBtn = elt('button', 'skill-repo-remove-btn');
      Icons.set(removeAllBtn, 'trash', 'Remove all');
      removeAllBtn.dataset.tip = 'Remove every skill from this repo (click twice)';
      removeAllBtn.addEventListener('click', () => {
        armOrFire(removeAllBtn, 'delrepo:' + group.repoId, async () => {
          const res = await window.swarm.removeSkillRepo(group.repoId);
          if (!res || !res.ok) toast('could not remove: ' + (res && res.reason), { error: true });
          await refresh();
        });
      });
      restoreArmed(removeAllBtn, 'delrepo:' + group.repoId);
      header.appendChild(removeAllBtn);
    }

    wrap.appendChild(header);

    // the column heads and the rows share one grid, so every row's columns line up
    const rows = elt('div', 'skill-repo-rows');
    const cols = elt('div', 'skill-cols');
    cols.setAttribute('aria-hidden', 'true');
    for (const t of ['On', 'Skill', 'Loading', '']) cols.appendChild(elt('span', null, t));
    rows.appendChild(cols);
    for (const skill of group.skills) rows.appendChild(makeRow(skill, groupRef));
    wrap.appendChild(rows);

    return wrap;
  }

  /* The filter box matches anything you'd recognise a skill by — what it's
   * called, what it says it does, the command you'd type, and where it came
   * from. Substring, case-insensitive; the stat cards keep counting the whole
   * library, since "12 installed" shouldn't change as you type. */
  function matches(skill) {
    if (!query) return true;
    return [skill.name, skill.description, skill.id, skill.invokeName, skill.repoUrl, skill.dir, skill.sourceLabel]
      .some((s) => s && String(s).toLowerCase().includes(query));
  }

  function render() {
    listEl.innerHTML = '';
    const visible = skills.filter(matches);
    emptyEl.hidden = visible.length > 0;
    // the same block says both: a first-run invitation, or — with skills
    // installed and a filter typed — just that nothing matched
    emptyEl.classList.toggle('is-filtered', skills.length > 0);
    emptyTitleEl.textContent = skills.length ? 'No skill matches that filter' : 'No skills yet';
    for (const group of groupByRepo(visible)) listEl.appendChild(makeRepoGroup(group));
    statsTotalEl.textContent = skills.length;
    // counts the symlink this screen controls, so local skills — which are
    // loaded by living where they do, not by anything toggled here — are out
    statsEnabledEl.textContent = skills.filter((s) => s.enabled && !s.local).length;
    statsActiveEl.textContent = skills.filter((s) => s.active).length;
    const updates = skills.filter((s) => s.updateAvailable).length;
    statsUpdatesEl.textContent = updates;
    statsUpdatesEl.closest('.skills-stat').classList.toggle('has-updates', updates > 0);
    updateAllNEl.textContent = updates;
    updateAllBtn.hidden = updates === 0;
  }

  /* Every skill currently marked active — read by app.js right after a new
   * agent session starts, to auto-invoke each one. Returns objects rather
   * than bare ids because a workspace-local skill needs both its own invoke
   * name (the folder, not our synthetic id) and the workspace it's scoped to:
   * `/that-skill` doesn't resolve in an agent running anywhere else.
   * Loads the list on first use: opening the Skills screen is what normally
   * fills it, so without this a fresh app run injects nothing until the user
   * happens to visit that screen. */
  async function getActiveSkills() {
    if (!loaded) await refresh();
    return skills.filter((s) => s.active).map((s) => ({
      command: s.invokeName || s.id,
      workspaceId: s.workspaceId || null,
      fork: !!s.fork,
    }));
  }

  async function refresh() {
    skills = (await window.swarm.listSkills()) || [];
    loaded = true;
    render();
    window.swarm.checkSkillUpdates(); // background — results stream in via onSkillUpdateStatus
  }

  function showForm(show) {
    formEl.hidden = !show;
    if (show) { urlEl.value = ''; urlEl.focus(); }
  }

  addBtn.addEventListener('click', () => showForm(formEl.hidden));
  emptyAddBtn.addEventListener('click', () => showForm(true));
  cancelBtn.addEventListener('click', () => showForm(false));
  submitBtn.addEventListener('click', async () => {
    const url = urlEl.value.trim();
    if (!url) return;
    submitBtn.disabled = true;
    const res = await window.swarm.installSkill(url);
    submitBtn.disabled = false;
    if (!res || !res.ok) { toast('install failed: ' + (res && res.reason), { error: true }); return; }
    showForm(false);
    await refresh();
  });
  urlEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submitBtn.click();
  });

  /* The filter box. Esc clears the filter rather than closing the whole
   * screen, as long as there is something to clear; every other key is kept off
   * the document-level shortcut handler, since a bare Tab there would move
   * focus into a terminal mid-typing. */
  searchEl.addEventListener('input', () => { query = searchEl.value.trim().toLowerCase(); render(); });
  searchEl.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') e.stopPropagation();
    if (e.key === 'Escape' && searchEl.value) {
      searchEl.value = '';
      query = '';
      render();
      e.stopPropagation();
    }
  });

  /* Update all: one pull per repo that has an update flagged (a multi-skill
   * repo is one clone), one at a time — each is a wsl.exe spawn on Windows.
   * One toast at the end names what failed and what was relinked. */
  updateAllBtn.addEventListener('click', async () => {
    const perRepo = new Map();
    for (const s of skills) if (s.updateAvailable && !s.local && !perRepo.has(s.repoId)) perRepo.set(s.repoId, s);
    if (!perRepo.size) return;
    updateAllBtn.disabled = true;
    const failed = [];
    const moved = [];
    for (const s of perRepo.values()) {
      const res = await window.swarm.updateSkill(s.id);
      if (!res || !res.ok) failed.push(repoName(s.repoUrl) + ' (' + (res && res.reason) + ')');
      else if (res.movedTo) moved.push(repoName(s.repoUrl) + ' → ' + repoName(res.movedTo));
    }
    updateAllBtn.disabled = false;
    const done = perRepo.size - failed.length;
    const parts = [done + (done === 1 ? ' repo' : ' repos') + ' updated'];
    if (moved.length) parts.push('relinked: ' + moved.join(', '));
    if (failed.length) parts.push('failed: ' + failed.join(', '));
    toast(parts.join(' · '), { error: failed.length > 0 });
    await refresh();
  });

  /* A background check result. A moved repo arrives once per sibling skill
   * with its new URL — the first one rewrites every sibling, so the toast
   * fires once. */
  window.swarm.onSkillUpdateStatus(({ id, updateAvailable, repoUrl, repoGone }) => {
    const skill = skills.find((s) => s.id === id);
    if (!skill) return;
    const moved = !!repoUrl && repoUrl !== skill.repoUrl;
    if (skill.updateAvailable === updateAvailable && !!skill.repoGone === !!repoGone && !moved) return;
    if (moved) {
      toast(repoName(skill.repoUrl) + ' moved — relinked to ' + repoName(repoUrl));
      for (const s of skills) if (s.repoId === skill.repoId) s.repoUrl = repoUrl;
    }
    skill.updateAvailable = updateAvailable;
    skill.repoGone = !!repoGone;
    render();
  });

  return { refresh, getActiveSkills };
})();

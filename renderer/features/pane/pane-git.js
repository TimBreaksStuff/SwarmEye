/* ---- Pane: the git context chip, branch menu and model picker ----
 *
 * Split out of the one 2416-line pane.js. The branch/dirty chip in the pane header, the branch switcher behind
 * it, and the restart-on-another-model menu.
 */

import { dismissPop, elt, placePop } from '../../lib/dom.js';
import { Icons } from '../../lib/icons.js';
import { toast } from '../../lib/toast.js';
import * as Catalog from '../models/catalog.js';
import { harnessKey, isBare } from '../models/grammar.js';
import { openModelMenu } from '../models/model-menu.js';
import { Scope } from '../scope/scope.js';
import { MODELS } from './pane-const.js';
import { Pane } from './pane.js';

Object.assign(Pane.prototype, {
  /* ---- git context chip ---- */

  setGit(info) {
    this.gitInfo = info || null;
    if (!info || !info.branch) {
      this.gitEl.style.display = 'none';
      this.gitEl.textContent = '';
      return;
    }
    this.gitEl.style.display = '';
    // an icon rather than '⎇': the system font on a Mac has no glyph for it and
    // draws a box, and the chip is the header's most-read chip
    this.gitEl.innerHTML = Icons.markup('branch');
    this.gitEl.append(elt('span', 'pane-git-name', info.branch));
    this.gitEl.classList.toggle('dirty', !!info.dirty);
    // dirty is null when the status check timed out — saying "clean" there is a lie
    this.gitEl.dataset.tip = (info.dirty === null
      ? `branch ${info.branch} — could not read status`
      : info.dirty
        ? `branch ${info.branch} — uncommitted changes`
        : `branch ${info.branch} — clean`) + ' · click to switch branch';
  },

  /* Click on the git chip: the repo's branches (local + remote, see
   * main/git.js listBranches). Picking one runs `git checkout` in the
   * workspace; the chip updates via the git:update push that follows. */
  async openBranchMenu() {
    if (this.branchMenuEl) { this.closeBranchMenu(); return; }
    const menu = document.createElement('div');
    menu.className = 'branch-menu';
    const listEl = elt('div', 'branch-list', 'fetching branches…');
    menu.append(listEl);
    // fixed-position (the pane clips overflow), anchored under the chip — and
    // flipped above it for a pane low in the grid, since the branch list can
    // be tall. See dom.js placePop.
    document.body.appendChild(menu);
    placePop(menu, this.gitEl, { flip: true });
    this.branchMenuEl = menu;
    this._branchDismiss = dismissPop(menu, () => this.closeBranchMenu(), { keep: [this.gitEl] });

    const branches = await window.swarm.listBranches(this.session.workspaceId);
    if (this.branchMenuEl !== menu) return; // dismissed while the fetch ran
    if (!branches || !branches.length) {
      listEl.textContent = 'no branches found';
      return;
    }
    const current = this.gitInfo && this.gitInfo.branch;
    listEl.textContent = '';
    for (const b of branches) {
      const row = elt('button', 'branch-item' + (b === current ? ' current' : ''), b);
      if (b !== current) row.addEventListener('click', () => this.pickBranch(b));
      listEl.appendChild(row);
    }

    // "+ new branch…" swaps itself for an input; Enter runs checkout -b
    const divider = document.createElement('div');
    divider.className = 'branch-menu-divider';
    listEl.appendChild(divider);
    const add = elt('button', 'branch-item new', '+ new branch…');
    add.addEventListener('click', () => {
      const input = document.createElement('input');
      input.className = 'branch-new-input';
      input.placeholder = 'new branch name';
      input.spellcheck = false;
      input.addEventListener('keydown', (e) => {
        e.stopPropagation(); // typing must not trigger app shortcuts
        if (e.key === 'Enter') {
          const name = input.value.trim();
          if (name) this.pickBranch(name, { create: true });
        } else if (e.key === 'Escape') {
          this.closeBranchMenu();
        }
      });
      add.replaceWith(input);
      input.focus();
    });
    listEl.appendChild(add);
  },

  closeBranchMenu() {
    if (!this.branchMenuEl) return;
    this.branchMenuEl.remove();
    this.branchMenuEl = null;
    this._branchDismiss();
    this._branchDismiss = null;
  },

  async pickBranch(branch, { create = false } = {}) {
    this.closeBranchMenu();
    const res = await window.swarm.checkoutBranch(this.session.workspaceId, branch, create);
    if (res && res.ok) toast(create ? `created ${branch}` : `switched to ${branch}`);
    else toast(res && res.error ? res.error : 'checkout failed', { error: true });
  },

  /* ---- model picker ---- */

  /* Switch this agent's model from the chip: the Claude tiers plus the whole
   * OpenRouter catalog, in the filterable menu the + Agent button already
   * uses. The pick is a restart with --continue — not a typed `/model` — for
   * the reason launchCommand passes the model as a launch flag (main/upstreams/harnesses.js):
   * `/model` saves the choice as the user's default for *new* sessions, so an
   * OpenRouter slug picked inside a running agent leaks into every Claude
   * agent started afterwards, which then fails with "It may not exist or you
   * may not have access to it". A restart changes nothing outside this pane,
   * and it is also the only way to reach the rest of the catalog: against a
   * foreign base URL `/model` can only list the four tier aliases the launch
   * env carries (main/upstreams/openrouter.js). */
  openModelPicker() {
    if (this.detached) return; // a restart would reattach, ignoring the pick
    if (!Catalog.hasAny()) {
      toast('add an OpenRouter key, an OpenAI key or a local endpoint in ⌨ Options to switch models');
      return;
    }
    // whichever of the two spellings of the chip is the visible one
    const anchor = this.llmEl.style.display === 'none' ? this.usageModelEl : this.llmEl;
    openModelMenu(anchor, (model) => {
      // a bare harness's conversation lives in a store only that same harness
      // can read — resuming a Claude relaunch would `--continue` whatever
      // unrelated claude conversation this folder saw last, and switching
      // between clean/opencode/pi is just as much a different conversation
      // harnessKey, not harnessOf: the same CLI on the other upstream is a
      // different conversation store too, so moving between them ends the
      // conversation exactly as switching CLI does
      const was = harnessKey(this.session.model);
      const resume = !(isBare(this.session.model) && harnessKey(model) !== was);
      this.handlers.onRestart(this, { resume, model });
      // the Claude tiers only: every installed catalog appends its own rows
      // to MODELS, and the menu lists those itself. isBare, not a prefix
      // test — the literal one this replaced knew only 'or:'/'oc:', so every
      // other spelling was offered twice
    }, { extra: MODELS.filter(([v]) => v !== 'default' && !isBare(v)) });
  },

  /* ---- scope picker ---- */

  /* Switch which folder this agent may edit inside, from its scope chip: the
   * same areas+folders menu + Agent offers (renderer/features/scope/scope.js), with "whole
   * workspace" lifting the boundary. Like the model pick it is a restart with
   * --continue — the deny rules live in the per-session settings file claude
   * read at startup, so a running agent cannot be re-fenced in place. */
  openScopePicker() {
    if (this.detached) return; // a restart would reattach, ignoring the pick
    const cur = this.session.scope && this.session.scope.paths;
    Scope.open(this.scopeEl, this.session.workspaceId, (scope) => {
      // the boundary it already has — nothing to restart for
      if (!scope && !cur) return;
      if (scope && cur && scope.paths.join('\n') === cur.join('\n')) return;
      this.handlers.onRestart(this, { resume: true, scope: scope || null });
    });
  }
});

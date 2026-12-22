const { app } = require('electron');
const fs = require('fs');
const os = require('os');
const { IS_WIN, exec, shQuote, toShellPath } = require('./platform');
const path = require('path');
const config = require('./config');
const { resolveMovedRepo } = require('./repo-moved');
const { slug, parseRepoUrl, readSkillMeta, localSkillsIn } = require('./skillmeta');

/* Installs Claude Code skills from a GitHub repo as a local git clone, and —
 * when enabled — symlinks them into ~/.claude/skills/<id>/ so every agent
 * auto-discovers them via Claude Code's own skill resolution (/skill-name,
 * or the model's own judgment) instead of SwarmEye reinventing prompt
 * injection. Disabled skills just sit in the clone folder; the Skills screen
 * offers a copy-paste command to symlink one into a single project's
 * .claude/skills/ instead.
 *
 * git/find/ln all run in the shell, so every host path handed to one goes
 * through toShellPath first (a no-op on macOS, C:\ -> /mnt/c on Windows).
 *
 * A repo can itself be a single skill (SKILL.md at its root) or a pack of
 * several (SKILL.md nested under skills/<name>/, plugins/<name>/, etc. — the
 * shape real-world "skill" repos actually ship, confirmed against
 * github.com/juliusbrussee/caveman, which has no root SKILL.md at all).
 * install() discovers every SKILL.md up to 4 levels deep and registers one
 * toggleable entry per skill found, all sharing one clone (grouped by
 * repoId) so a multi-skill repo isn't cloned once per skill and isn't left
 * on disk until every one of its skills has been removed. */

/* Quote a host path for a shell command, or null when it can't be reached
 * from the shell at all (Windows paths that aren't drive-letter paths). */
function pathQ(p) {
  const sp = toShellPath(p);
  return sp === null ? null : shQuote(sp);
}

/* A clone's branch and short commit in one shell round trip — two execs is two
 * `wsl.exe` spawns for two lines of output. Command substitution strips the
 * trailing newlines, so printf always yields exactly two lines even when a
 * rev-parse fails and its half comes back empty. */
async function headInfo(dirQ) {
  const out = await exec(`printf '%s\\n%s\\n' "$(git -C ${dirQ} rev-parse --abbrev-ref HEAD 2>/dev/null)"`
    + ` "$(git -C ${dirQ} rev-parse --short HEAD 2>/dev/null)"`);
  const [branch = '', commit = ''] = String(out || '').split('\n');
  return { branch: branch.trim(), commit: commit.trim() };
}

const GLOBAL_SOURCE = 'local-global';

// how many repos checkAllUpdates fetches at once
const CHECK_PARALLEL = 3;

class SkillsManager {
  constructor({ debugLog }) {
    this.debugLog = debugLog;
    this.root = path.join(app.getPath('userData'), 'skills');
    this.checkingAll = false;
  }

  /* Installed-from-a-repo skills only — what the update/enable/symlink
   * machinery below operates on. Local ones have none of that. */
  _configSkills() {
    return config.loadSkills();
  }

  /* Re-scanned on every call rather than cached: an agent can create a skill
   * at any moment, and the Skills screen refreshes on open (renderer/features/skills/skills.js
   * refresh()), which is exactly when a fresh answer is wanted. Two small
   * readdirs per workspace is cheaper than a watcher's bookkeeping. */
  listLocal() {
    const cfg = config.load();
    const activeIds = new Set(cfg.localActiveSkills || []);
    const orIds = new Set(cfg.localOrSkills || []);
    // On Windows the agents' ~/.claude/skills lives inside WSL, which
    // os.homedir() does not point at — scanning the Windows home would list
    // the wrong folder (usually an empty one). Workspace-local skills below
    // are real host paths, so those work on both platforms.
    const found = IS_WIN ? [] : localSkillsIn(path.join(os.homedir(), '.claude', 'skills'), {
      sourceId: GLOBAL_SOURCE,
      sourceLabel: '~/.claude/skills',
    });
    for (const ws of cfg.workspaces || []) {
      if (!ws.path) continue;
      found.push(...localSkillsIn(path.join(ws.path, '.claude', 'skills'), {
        sourceId: 'local-ws-' + ws.id,
        sourceLabel: (ws.name || ws.path) + '/.claude/skills',
        workspaceId: ws.id,
      }));
    }
    for (const s of found) {
      s.active = activeIds.has(s.id);
      s.orStartup = orIds.has(s.id);
    }
    return found;
  }

  /* `fork` is re-read off disk instead of stored with the rest of the entry:
   * it decides whether a skill can share one message with others at agent
   * start, and a `git pull` can flip it under an entry saved at install time. */
  list() {
    const installed = this._configSkills().map((s) => ({
      ...s,
      fork: readSkillMeta(this._skillDir(s), s.name).fork,
    }));
    return [...installed, ...this.listLocal()];
  }

  _findLocal(id) {
    return this.listLocal().find((s) => s.id === id) || null;
  }

  _skillDir(skill) {
    return skill.relPath ? path.join(this.root, skill.repoId, skill.relPath) : path.join(this.root, skill.repoId);
  }

  /* Every SKILL.md under a freshly-cloned repo, as paths relative to its
   * root ('' for one sitting at the repo root itself). */
  async _findSkillDirs(dest) {
    const out = await exec(
      `find ${shQuote(dest)} -mindepth 1 -maxdepth 4 -type f -iname SKILL.md -not -path '*/node_modules/*' 2>/dev/null`,
      20000
    );
    if (!out) return [];
    return out.trim().split('\n').filter(Boolean).map((p) => {
      const dir = p.slice(0, p.length - '/SKILL.md'.length);
      return dir.slice(dest.length).replace(/^\/+/, '');
    }).sort();
  }

  async install(repoUrl) {
    const parsed = parseRepoUrl(repoUrl);
    if (!parsed) return { ok: false, reason: 'invalid-url' };
    const repoId = slug(parsed.owner + '-' + parsed.repo);
    if (config.loadSkills().some((s) => s.repoId === repoId)) return { ok: false, reason: 'already-installed' };

    const dest = path.join(this.root, repoId);
    fs.mkdirSync(this.root, { recursive: true });

    const destQ = pathQ(dest);
    if (!destQ) return { ok: false, reason: 'bad-path' };
    // fileMode off: WSL git reads every file on a Windows drive as executable,
    // so with it on the clone looks fully modified and every pull aborts
    const cloneOut = await exec(`git clone -c core.fileMode=false --depth 1 ${shQuote(repoUrl)} ${destQ} 2>&1; echo EXIT:$?`, 60000);
    if (cloneOut == null || !/EXIT:0/.test(cloneOut)) {
      try { fs.rmSync(dest, { recursive: true, force: true }); } catch { /* ignore */ }
      this.debugLog('[skills] clone failed for ' + repoUrl + ': ' + (cloneOut || 'shell unreachable'));
      return { ok: false, reason: 'clone-failed' };
    }

    const head = await headInfo(destQ);
    const branch = head.branch || 'main';
    const commit = head.commit;

    const relPaths = await this._findSkillDirs(toShellPath(dest));
    if (!relPaths.length) {
      try { fs.rmSync(dest, { recursive: true, force: true }); } catch { /* ignore */ }
      return { ok: false, reason: 'no-skill-md' };
    }

    const found = relPaths.map((relPath) => {
      const skillDest = relPath ? path.join(dest, relPath) : dest;
      const fallbackName = relPath ? path.basename(relPath) : parsed.repo;
      const meta = readSkillMeta(skillDest, fallbackName);
      const id = relPath ? repoId + '-' + slug(path.basename(relPath)) : repoId;
      return {
        id,
        repoId,
        relPath,
        name: meta.name,
        description: meta.description,
        repoUrl,
        branch,
        enabled: false,
        active: false,
        commit,
        updateAvailable: false,
      };
    });
    config.saveSkills([...config.loadSkills(), ...found]);
    return { ok: true, skills: found };
  }

  async setEnabled(id, enabled) {
    // a local skill is enabled by existing where it does — there's no symlink
    // to add or remove, so there's nothing to toggle
    if (String(id).startsWith('local:')) return { ok: false, reason: 'local' };
    const list = config.loadSkills();
    const skill = list.find((s) => s.id === id);
    if (!skill) return { ok: false, reason: 'not-found' };
    const destQ = pathQ(this._skillDir(skill));
    if (!destQ) return { ok: false, reason: 'bad-path' };
    if (enabled) {
      await exec(`mkdir -p ~/.claude/skills && ln -sfn ${destQ} ~/.claude/skills/${shQuote(id)}`);
    } else {
      await exec(`rm -f ~/.claude/skills/${shQuote(id)}`);
    }
    skill.enabled = !!enabled;
    // a disabled skill can't be auto-invoked at session start (its /id
    // command wouldn't resolve) — active never outlives enabled
    if (!enabled) skill.active = false;
    config.saveSkills(list);
    return { ok: true, skill };
  }

  /* Active = auto-invoked (`/<id>`) right after every new agent starts,
   * instead of waiting on the model to notice it's relevant on its own.
   * Requires the skill to be enabled first — turning active on enables it
   * too rather than making the user flip both toggles. */
  async setActive(id, active) {
    const cfg = config.load();
    if (String(id).startsWith('local:')) {
      const local = this._findLocal(id);
      if (!local) return { ok: false, reason: 'not-found' };
      const ids = new Set(cfg.localActiveSkills || []);
      if (active) ids.add(id); else ids.delete(id);
      cfg.localActiveSkills = [...ids];
      config.save(cfg);
      return { ok: true, skill: { ...local, active: !!active } };
    }
    const list = config.loadSkills();
    const skill = list.find((s) => s.id === id);
    if (!skill) return { ok: false, reason: 'not-found' };
    if (active && !skill.enabled) {
      const res = await this.setEnabled(id, true);
      if (!res.ok) return res;
    }
    skill.active = !!active;
    config.saveSkills(list);
    return { ok: true, skill };
  }

  /* orStartup = injected into every new *bare-harness* agent's system prompt
   * at launch — clean, opencode and pi. None of the three has an on-demand
   * skill mechanism SwarmEye can drive (a typed `/skill` would just be
   * submitted as a prompt there), so launch injection is the only way a skill
   * reaches one. Same storage split and same enable rule as setActive above. */
  async setOrStartup(id, on) {
    const cfg = config.load();
    if (String(id).startsWith('local:')) {
      const local = this._findLocal(id);
      if (!local) return { ok: false, reason: 'not-found' };
      const ids = new Set(cfg.localOrSkills || []);
      if (on) ids.add(id); else ids.delete(id);
      cfg.localOrSkills = [...ids];
      config.save(cfg);
      return { ok: true, skill: { ...local, orStartup: !!on } };
    }
    const list = config.loadSkills();
    const skill = list.find((s) => s.id === id);
    if (!skill) return { ok: false, reason: 'not-found' };
    if (on && !skill.enabled) {
      const res = await this.setEnabled(id, true);
      if (!res.ok) return res;
    }
    skill.orStartup = !!on;
    config.saveSkills(list);
    return { ok: true, skill };
  }

  /* The skill folders a bare-harness agent (clean, opencode, pi) launching in
   * `workspaceId` should load, as shell paths — every route into the three
   * names a file and lets the harness read it, so skill content never touches
   * the command line. Workspace-local skills only reach agents in their
   * workspace, like the claude injection path. */
  orSkillDirs(workspaceId) {
    return this.list()
      .filter((s) => s.orStartup && (s.local || s.enabled)
        && (!s.workspaceId || s.workspaceId === workspaceId))
      .map((s) => toShellPath(s.local ? s.dir : this._skillDir(s)))
      .filter(Boolean);
  }

  /* Enabled skills, as pi and opencode should discover them — the same set
   * Claude Code already sees via ~/.claude/skills, not the full-text
   * injection orSkillDirs is. Two lists because the two CLIs do not scan the
   * same folders:
   *
   *   pi never looks in ~/.claude/skills, so every folder goes on its
   *     command as --skill. The real clone path, which the shell can name
   *     on both platforms (the WSL symlink is not a host path on Windows).
   *   opencode does scan ~/.claude/skills and <cwd>/.claude/skills. Handing
   *     it the clone path as well registers a second skill of the same name,
   *     so it gets the symlink it already scans when that link exists, and
   *     the real path only when the scan would miss it (no link yet, or a
   *     workspace-local skill whose folder is not the launch cwd — a
   *     worktree). On Windows the symlink lives in the WSL home, which this
   *     process cannot name, and the scan still finds it, so enabled skills
   *     are left to that scan. */
  harnessSkillDirs(workspaceId) {
    const pi = [];
    const opencode = [];
    const homeSkills = IS_WIN ? null : path.join(os.homedir(), '.claude', 'skills');
    for (const s of this.list()) {
      if (!(s.local || s.enabled)) continue;
      if (s.workspaceId && s.workspaceId !== workspaceId) continue;
      const real = toShellPath(s.local ? s.dir : this._skillDir(s));
      if (!real) continue;
      pi.push(real);
      const link = !s.local && homeSkills ? path.join(homeSkills, s.id) : null;
      const linkShell = link && fs.existsSync(link) ? toShellPath(link) : null;
      if (linkShell) opencode.push(linkShell);
      else if (!IS_WIN || s.workspaceId) opencode.push(real);
    }
    return { pi, opencode };
  }

  /* Checks the shared clone once and applies the result to every skill
   * entry sharing it (a multi-skill repo updates as one git repo). */
  /* Resolves the repo's state as the Skills screen shows it:
   * { updateAvailable, repoUrl, repoGone }, or null when there is no such
   * skill. A failed fetch asks GitHub where the repo went (_relink) and, if it
   * moved, checks once more against the new URL. */
  async checkUpdate(id, relinked = false) {
    const list = config.loadSkills();
    const skill = list.find((s) => s.id === id);
    if (!skill) return null;
    const dirQ = pathQ(path.join(this.root, skill.repoId));
    if (!dirQ) return null;
    const out = await exec(
      `git -C ${dirQ} fetch --quiet origin ${shQuote(skill.branch)} 2>/dev/null && ` +
      `git -C ${dirQ} rev-parse HEAD && git -C ${dirQ} rev-parse ${shQuote('origin/' + skill.branch)}`,
      30000
    );
    if (out === null) {
      const fix = await this._relink(skill.repoId);
      if (fix === 'moved' && !relinked) return this.checkUpdate(id, true);
      return this._repoState(skill.repoId);
    }
    const lines = out.trim().split('\n').filter(Boolean);
    const updateAvailable = lines.length === 2 && lines[0] !== lines[1];
    // almost every sweep finds the flags already right — don't rewrite the
    // registry per repo just to store the value it already holds
    let changed = false;
    for (const s of list) {
      if (s.repoId !== skill.repoId) continue;
      if (!!s.updateAvailable !== updateAvailable || s.repoGone) {
        s.updateAvailable = updateAvailable;
        s.repoGone = false;
        changed = true;
      }
    }
    if (changed) config.saveSkills(list);
    return this._repoState(skill.repoId);
  }

  _repoState(repoId) {
    const s = config.loadSkills().find((x) => x.repoId === repoId);
    return s ? { updateAvailable: !!s.updateAvailable, repoUrl: s.repoUrl, repoGone: !!s.repoGone } : null;
  }

  /* After a fetch or pull failed: ask GitHub where the repo lives now
   * (main/repo-moved.js). Moved: point the clone's origin at the new URL and
   * store it for every sibling skill, without asking — the clone folder and
   * repoId keep the old name, so symlinks and ids stay valid. Gone (404):
   * flag it, so the Skills screen shows a chip; nothing is deleted. Any other
   * answer leaves everything as it was. Returns the status. */
  async _relink(repoId) {
    const list = config.loadSkills();
    const first = list.find((s) => s.repoId === repoId);
    if (!first) return 'unknown';
    const r = await resolveMovedRepo(first.repoUrl);
    if (r.status === 'moved') {
      const dirQ = pathQ(path.join(this.root, repoId));
      const ok = dirQ && await exec(`git -C ${dirQ} remote set-url origin ${shQuote(r.url)} && echo OK`);
      if (!ok) return 'unknown';
      this.debugLog('[skills] ' + first.repoUrl + ' moved to ' + r.url + ' — relinked');
      for (const s of list) if (s.repoId === repoId) { s.repoUrl = r.url; s.repoGone = false; }
      config.saveSkills(list);
    } else if (r.status === 'gone' && list.some((s) => s.repoId === repoId && !s.repoGone)) {
      this.debugLog('[skills] ' + first.repoUrl + ' answers 404 — marked gone');
      for (const s of list) if (s.repoId === repoId) s.repoGone = true;
      config.saveSkills(list);
    }
    return r.status;
  }

  /* Fires one check per distinct repo (not per skill entry — a multi-skill
   * repo would otherwise re-fetch once per skill), then fans each result out
   * to every sibling id so the Skills screen can light up "Update" buttons as
   * results trickle in.
   *
   * The renderer re-fires this on install, enable, active, update, remove and
   * every time the Skills screen opens, so it is guarded twice: one sweep at
   * a time app-wide, and CHECK_PARALLEL fetches within a sweep. Unbounded, a
   * dozen repos and a few toggles meant dozens of overlapping `git fetch`es,
   * each finishing with a whole-config.json rewrite. */
  checkAllUpdates(onEach) {
    if (this.checkingAll) return;
    const firstIdOf = new Map(); // repoId -> one skill id that stands for it
    for (const skill of this._configSkills()) {
      if (!firstIdOf.has(skill.repoId)) firstIdOf.set(skill.repoId, skill.id);
    }
    const queue = [...firstIdOf];
    if (!queue.length) return;
    this.checkingAll = true;
    const next = () => {
      const item = queue.shift();
      if (!item) return Promise.resolve();
      const [repoId, id] = item;
      return this.checkUpdate(id).then((state) => {
        if (!state) return;
        for (const s of this._configSkills()) if (s.repoId === repoId) onEach(s.id, state);
      }).catch(() => {}).then(next);
    };
    Promise.all(Array.from({ length: CHECK_PARALLEL }, next))
      .then(() => { this.checkingAll = false; });
  }

  /* Pulls the shared clone once, then re-parses every sibling skill's own
   * SKILL.md (each can change independently even though the pull is one
   * git operation). */
  async update(id, relinked = false) {
    const list = config.loadSkills();
    const skill = list.find((s) => s.id === id);
    if (!skill) return { ok: false, reason: 'not-found' };
    const cloneDir = path.join(this.root, skill.repoId);
    const dirQ = pathQ(cloneDir);
    if (!dirQ) return { ok: false, reason: 'bad-path' };
    // config first: heals clones made before install() set fileMode off
    const out = await exec(`git -C ${dirQ} config core.fileMode false; git -C ${dirQ} pull --ff-only 2>&1; echo EXIT:$?`, 30000);
    if (out == null || !/EXIT:0/.test(out)) {
      this.debugLog('[skills] pull failed for ' + skill.repoUrl + ': ' + (out || 'shell unreachable'));
      const fix = await this._relink(skill.repoId);
      if (fix === 'moved' && !relinked) return this.update(id, true);
      return { ok: false, reason: fix === 'gone' ? 'repo-gone' : 'pull-failed' };
    }

    const head = await headInfo(dirQ);
    const branch = head.branch || skill.branch;
    const commit = head.commit || skill.commit;
    for (const s of list) {
      if (s.repoId !== skill.repoId) continue;
      const meta = readSkillMeta(this._skillDir(s), s.name);
      s.name = meta.name;
      s.description = meta.description;
      s.branch = branch;
      s.commit = commit;
      s.updateAvailable = false;
      s.repoGone = false;
    }
    config.saveSkills(list);
    return { ok: true, skill, movedTo: relinked ? skill.repoUrl : null };
  }

  /* Drops just this entry (and its symlink); the shared clone is only
   * deleted from disk once no sibling skill still references it. */
  async remove(id) {
    const cfg = config.load();
    /* A local skill has no clone to fall back on — removing it means deleting
     * the folder the agent wrote. The Skills screen arms this behind a
     * click-twice confirm like every other destructive button there. */
    if (String(id).startsWith('local:')) {
      const local = this._findLocal(id);
      if (!local) return { ok: false, reason: 'not-found' };
      try { fs.rmSync(local.dir, { recursive: true, force: true }); } catch { return { ok: false, reason: 'delete-failed' }; }
      cfg.localActiveSkills = (cfg.localActiveSkills || []).filter((x) => x !== id);
      // ids are deterministic (source + folder name), so a stale flag here
      // would silently auto-inject a future same-named skill into clean agents
      cfg.localOrSkills = (cfg.localOrSkills || []).filter((x) => x !== id);
      config.save(cfg);
      return { ok: true };
    }
    const skill = config.loadSkills().find((s) => s.id === id);
    if (!skill) return { ok: false, reason: 'not-found' };
    await exec(`rm -f ~/.claude/skills/${shQuote(id)}`);
    const left = config.loadSkills().filter((s) => s.id !== id);
    if (!left.some((s) => s.repoId === skill.repoId)) {
      try { fs.rmSync(path.join(this.root, skill.repoId), { recursive: true, force: true }); } catch { /* ignore */ }
    }
    config.saveSkills(left);
    return { ok: true };
  }

  /* Removes every skill sharing repoId in one shot — same net effect as
   * calling remove() for each entry, but the shared clone is only ever
   * deleted once instead of racing remove()'s per-skill "last one out"
   * check. */
  async removeRepo(repoId) {
    const toRemove = config.loadSkills().filter((s) => s.repoId === repoId);
    if (!toRemove.length) return { ok: false, reason: 'not-found' };
    const rmCmd = toRemove.map((s) => `rm -f ~/.claude/skills/${shQuote(s.id)}`).join(' && ');
    await exec(rmCmd);
    config.saveSkills(config.loadSkills().filter((s) => s.repoId !== repoId));
    try { fs.rmSync(path.join(this.root, repoId), { recursive: true, force: true }); } catch { /* ignore */ }
    return { ok: true };
  }

  /* Boot-time: re-link every still-enabled skill, in case ~/.claude/skills
   * was wiped or a symlink was deleted by hand. */
  async ensureSymlinks() {
    const enabled = this._configSkills().filter((s) => s.enabled);
    if (!enabled.length) return;
    const links = enabled
      .map((s) => {
        const q = pathQ(this._skillDir(s));
        return q ? `ln -sfn ${q} ~/.claude/skills/${shQuote(s.id)}` : '';
      })
      .filter(Boolean)
      .join(' && ');
    if (links) await exec(`mkdir -p ~/.claude/skills && ${links}`);
  }

  /* Copy-paste command for a disabled skill: symlinks it into just the
   * current project instead of every agent everywhere. */
  terminalCommand(id) {
    const skill = this._configSkills().find((s) => s.id === id);
    if (!skill) return '';
    // null = the shell can't reach this path — no command beats a command
    // that symlinks a literal "null"
    const shellDir = toShellPath(this._skillDir(skill));
    if (shellDir === null) return '';
    return `mkdir -p .claude/skills && ln -sfn "${shellDir}" .claude/skills/${id}`;
  }
}

module.exports = { SkillsManager };

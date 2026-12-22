/* main/skillmeta.js — what a skill folder says about itself, read with
 * plain fs and no shell: SKILL.md's frontmatter, the skills sitting in a
 * .claude/skills folder, and the GitHub URL a repo skill is installed from.
 *
 * Split out of skills.js, whose SkillsManager owns the clones, symlinks and
 * config; this half is pure reading, so it is tested on its own
 * (test/skillmeta.test.js). */

const fs = require('fs');
const path = require('path');

function slug(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9-]/g, '-');
}

function parseRepoUrl(url) {
  const m = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(\.git)?\/?$/.exec(String(url || '').trim());
  if (!m) return null;
  return { owner: m[1], repo: m[2] };
}

/* SKILL.md's YAML frontmatter (---\n name: ...\n description: ...\n ---) —
 * covers both an inline value and a block scalar (`description: >` or `|`,
 * with the text on indented continuation lines — what most real skills use
 * for anything longer than a sentence). No real yaml parser for two fields. */
function readSkillMeta(dest, fallbackName) {
  let raw = '';
  try { raw = fs.readFileSync(path.join(dest, 'SKILL.md'), 'utf8'); } catch { /* no SKILL.md */ }
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw);
  let name = fallbackName;
  let description = '';
  let fork = false;
  if (fm) {
    // `context: fork` runs the skill as its own subagent, which ends claude's
    // skill-stacking run — such a skill has to be sent on its own line (see
    // tryInjectSkills in renderer/app.js)
    fork = /^context:\s*fork\b/m.test(fm[1]);

    const lines = fm[1].split(/\r?\n/);
    const nameLine = lines.find((l) => /^name:/.test(l));
    if (nameLine) name = nameLine.replace(/^name:\s*/, '').trim().replace(/^["']|["']$/g, '') || name;

    const descIdx = lines.findIndex((l) => /^description:/.test(l));
    if (descIdx !== -1) {
      const inline = lines[descIdx].replace(/^description:\s*/, '').trim();
      if (inline && !/^[|>]/.test(inline)) {
        description = inline.replace(/^["']|["']$/g, '');
      } else {
        // block scalar (| or >, with optional chomping like |- or >+) —
        // fold the indented continuation lines into one line
        const cont = [];
        for (let i = descIdx + 1; i < lines.length; i++) {
          if (/^\s+\S/.test(lines[i])) cont.push(lines[i].trim());
          else if (lines[i].trim() === '') continue;
          else break;
        }
        description = cont.join(' ').trim();
      }
    }
  }
  return { name, description, fork };
}

/* Skills that exist on disk without SwarmEye having installed them — the ones
 * an agent writes itself, in a terminal or while running a task. Claude Code
 * already picks these up (they're in a .claude/skills/ it reads), so there's
 * nothing to enable; the Skills screen's job is purely to make them visible
 * and let one be marked auto-invoke. Symlinked entries are skipped on purpose:
 * those are SwarmEye's own repo-skill links (setEnabled/terminalCommand), and
 * listing them again here would double every enabled skill.
 *
 * Two sources, each its own group header: ~/.claude/skills (every agent sees
 * these) and <workspace>/.claude/skills (only agents in that folder do) — the
 * distinction matters for auto-invoke, since a project-local /skill doesn't
 * resolve in an agent running somewhere else. */
function localSkillsIn(dir, { sourceId, sourceLabel, workspaceId = null }) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
  const found = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue; // isDirectory() is false for a symlink — SwarmEye's own link, skip
    const skillDir = path.join(dir, entry.name);
    if (!fs.existsSync(path.join(skillDir, 'SKILL.md'))) continue;
    const meta = readSkillMeta(skillDir, entry.name);
    found.push({
      id: 'local:' + sourceId + ':' + entry.name,
      repoId: sourceId, // the renderer groups on repoId; a source is a group
      local: true,
      invokeName: entry.name, // what `/x` resolves to — the folder name, not our synthetic id
      workspaceId,
      sourceLabel,
      dir: skillDir,
      name: meta.name,
      description: meta.description,
      fork: meta.fork,
      enabled: true, // on disk in a .claude/skills Claude Code reads = already live
      active: false, // filled in by listLocal from config
      updateAvailable: false,
    });
  }
  return found.sort((a, b) => a.invokeName.localeCompare(b.invokeName));
}

module.exports = { slug, parseRepoUrl, readSkillMeta, localSkillsIn };

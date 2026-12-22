/* Where a GitHub repo lives now, asked of the GitHub API. Called by
 * main/skills.js only after a git fetch or pull against the stored URL has
 * failed. git already follows GitHub's redirect for a plain rename, so a failure
 * usually means the redirect is gone (the old name was taken again, or the repo
 * was transferred and then renamed) or the repo is deleted or private. The API's
 * repo endpoint still redirects to the current owner/name in those cases, and
 * fetch follows that redirect.
 *
 * Answers one of:
 *   { status: 'moved', url }  - the repo answers under another owner/name
 *   { status: 'same' }        - the repo answers under the stored name; the
 *                               failure was something else (branch, network)
 *   { status: 'gone' }        - 404: deleted, or private to this client
 *   { status: 'unknown' }     - no answer (offline, rate limit, bad URL)
 *
 * Kept out of skills.js so it can be tested without Electron. */

const { parseRepoUrl } = require('./skillmeta');

async function resolveMovedRepo(repoUrl, fetchFn = fetch) {
  const parsed = parseRepoUrl(repoUrl);
  if (!parsed) return { status: 'unknown' };
  let res;
  try {
    res = await fetchFn(`https://api.github.com/repos/${parsed.owner}/${parsed.repo}`, {
      headers: { Accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    return { status: 'unknown' };
  }
  if (res.status === 404) return { status: 'gone' };
  if (!res.ok) return { status: 'unknown' };
  let body;
  try { body = await res.json(); } catch { return { status: 'unknown' }; }
  const fullName = body && typeof body.full_name === 'string' ? body.full_name : '';
  if (!/^[\w.-]+\/[\w.-]+$/.test(fullName)) return { status: 'unknown' };
  if (fullName.toLowerCase() === (parsed.owner + '/' + parsed.repo).toLowerCase()) return { status: 'same' };
  return { status: 'moved', url: 'https://github.com/' + fullName };
}

module.exports = { resolveMovedRepo };

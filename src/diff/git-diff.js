const { execFileSync } = require('child_process');

/**
 * Thin wrapper over `git diff`. Two modes:
 *   - staged  (pre-commit hook): git diff --cached
 *   - base <ref> (CI / branch):  git diff <ref>
 *   - default (local uncommitted): git diff HEAD
 * We use --unified=0 so hunk headers give exact new-side line ranges.
 */

function git(args, cwd) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 });
}

function diffArgs(opts) {
  if (opts.staged) return ['diff', '--cached'];
  if (opts.base) return ['diff', opts.base];
  return ['diff', 'HEAD'];
}

/** Component files (.tsx/.jsx, excluding test files) that changed. */
function changedFiles(opts = {}) {
  const cwd = opts.cwd || process.cwd();
  const out = git([...diffArgs(opts), '--name-only', '--diff-filter=d'], cwd);
  return out
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)
    .filter((f) => /\.(t|j)sx$/.test(f) && !/\.test\.|\.spec\./.test(f));
}

/**
 * New-side changed line ranges for one file, parsed from @@ hunk headers.
 * `@@ -a,b +c,d @@` -> { start: c, end: c + d - 1 }. d omitted means 1 line.
 */
function changedLines(file, opts = {}) {
  const cwd = opts.cwd || process.cwd();
  let out;
  try {
    out = git([...diffArgs(opts), '--unified=0', '--', file], cwd);
  } catch {
    return [];
  }
  const ranges = [];
  const re = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm;
  let m;
  while ((m = re.exec(out)) !== null) {
    const start = parseInt(m[1], 10);
    const count = m[2] === undefined ? 1 : parseInt(m[2], 10);
    if (count === 0) continue; // pure deletion — nothing on new side
    ranges.push({ start, end: start + count - 1 });
  }
  return ranges;
}

function isRepo(cwd = process.cwd()) {
  try {
    git(['rev-parse', '--is-inside-work-tree'], cwd);
    return true;
  } catch {
    return false;
  }
}

module.exports = { changedFiles, changedLines, isRepo };

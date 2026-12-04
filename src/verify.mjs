import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const isWin = process.platform === 'win32';
const testPath = /(?:^|\/)(?:tests?|__tests__|specs?)(?:\/|$)|(?:^|\/)(?:test_|spec_)[^/]+\.[^/]+$|(?:^|\/)(?:test|spec)\.[^/]+$|(?:^|\/)[^/]+[._](?:test|spec)\.[^/]+$/i;
const nonCodeFixture = /\.(?:json|ya?ml|md|txt|snap|xml)$/i;

function isTestFile(file) {
  return testPath.test(file) && !nonCodeFixture.test(file);
}

function normalizeOwned(value, repoRoot) {
  let raw = value.trim();
  if (!raw) return '';
  if (path.isAbsolute(raw)) {
    const absolute = path.resolve(raw);
    // Deleted paths and glob suffixes can only be resolved through an existing ancestor.
    let prefix = absolute;
    while (!fs.existsSync(prefix)) {
      if (prefix === path.dirname(prefix)) return '';
      prefix = path.dirname(prefix);
    }
    const canonical = path.join(fs.realpathSync.native(prefix), path.relative(prefix, absolute));
    const rel = path.relative(repoRoot, canonical);
    if (path.isAbsolute(rel) || rel === '..' || rel.startsWith('..' + path.sep)) return '';
    raw = rel || '.';
  }
  const normalized = (isWin ? raw.replaceAll('\\', '/') : raw).replace(/^(?:\.\/)+/, '');
  return normalized === '' ? '.' : normalized;
}

function owner(pattern) {
  if (pattern === '.') return () => true;
  if (!pattern.includes('*')) {
    const prefix = pattern.replace(/\/+$/, '');
    if (!prefix || prefix === '.') return () => true;
    return file => file === prefix || file.startsWith(prefix + '/');
  }
  const expression = pattern.split(/(\*\*\/|\*\*|\*)/).map(part => {
    if (part === '**/') return '(?:.*/)?';
    if (part === '**') return '.*';
    if (part === '*') return '[^/]*';
    return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }).join('');
  const regex = new RegExp('^' + expression + '$', 's');
  return file => regex.test(file);
}

export function verifyGate1({ repo = process.cwd(), base = null, owned } = {}) {
  const runGit = (cwd, ...args) => execFileSync('git', ['--literal-pathspecs', ...args], {
    cwd, encoding: 'utf8', input: '', stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 128 * 1024 * 1024,
  });
  const repoRoot = fs.realpathSync.native(runGit(path.resolve(repo), 'rev-parse', '--show-toplevel').replace(/\r?\n$/, ''));
  const git = (...args) => runGit(repoRoot, ...args);
  const resolve = ref => git('rev-parse', '--verify', '--end-of-options', ref + '^{commit}').trim();
  let head;
  try { head = resolve('HEAD'); } catch { /* A new repository has no HEAD yet. */ }
  const revision = base !== null ? resolve(base) : head ?? git('hash-object', '-t', 'tree', '--stdin').trim();
  const changes = new Map();
  const record = file => {
    if (!changes.has(file)) changes.set(file, { baseline: null });
    return changes.get(file);
  };

  function collect(layer, ...args) {
    const fields = git('diff', '--raw', '--no-abbrev', '-z', '--no-ext-diff', '--no-textconv', '--no-renames', ...args, '--').split('\0');
    for (let i = 0; i + 1 < fields.length; i += 2) {
      const [oldMode, mode, oldOid, oid, status] = fields[i].slice(1).split(' ');
      const change = record(fields[i + 1]);
      if (!change.baseline || oldMode !== '000000') change.baseline = { mode: oldMode, oid: oldOid };
      change[layer] = { mode, oid, status };
    }
  }
  if (head && head !== revision) collect('commit', revision, head);
  collect('index', '--cached', revision);
  collect('worktree', revision);
  for (const file of git('ls-files', '--others', '--exclude-standard', '-z').split('\0').filter(Boolean)) {
    record(file).untracked = true;
  }

  const changedFiles = [...changes.keys()].sort();
  const hasOwnedFilter = owned !== undefined && owned !== null;
  const owners = hasOwnedFilter
    ? (Array.isArray(owned) ? owned : String(owned).split(','))
      .map(value => normalizeOwned(value, repoRoot)).filter(Boolean).map(owner)
    : [];
  const outOfScope = hasOwnedFilter ? changedFiles.filter(file => !owners.some(matches => matches(file))) : [];
  const changedTestFiles = changedFiles.filter(isTestFile);
  const deletedTestFiles = changedTestFiles.filter(file => {
    const change = changes.get(file);
    if (!change.baseline || change.baseline.mode === '000000') return false;
    return change.commit?.status === 'D' || change.index?.status === 'D' || change.worktree?.status === 'D';
  });

  const ok = !outOfScope.length && !deletedTestFiles.length;
  const summary = `${ok ? 'PASS' : 'FAIL'}: ${changedFiles.length} changed, ${outOfScope.length} out of scope, ${deletedTestFiles.length} deleted test files, ${changedTestFiles.length} changed test files`;
  return { ok, repo: repoRoot, base, changedFiles, outOfScope, deletedTestFiles, changedTestFiles, summary };
}

export function runVerify({ json = false, ...options } = {}) {
  const result = verifyGate1(options);
  const deletedSet = new Set(result.deletedTestFiles);
  console.log(json ? JSON.stringify(result, null, 2) : [
    result.summary,
    ...result.outOfScope.map(file => 'Out of scope: ' + file),
    ...result.deletedTestFiles.map(file => 'Deleted test file: ' + file),
    ...result.changedTestFiles.filter(file => !deletedSet.has(file)).map(file => 'Review test diff: ' + file),
  ].join('\n'));
  if (!result.ok) process.exitCode = 1;
  return result;
}

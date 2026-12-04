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

const warningRules = [
  ['focus-marker', [ /\b(?:test|it|describe|suite|context)\.only\s*\(/, /\b(?:fit|fdescribe)\s*\(/, /\{[^}]*\bonly\s*:\s*true\b/ ]],
  ['skip-marker', [
    /\b(?:test|it|describe|suite|context)\.(?:skip|todo)\s*\(/, /\b(?:xit|xdescribe|xtest)\s*\(/,
    /\{[^}]*\bskip\s*:\s*(?:true\b|"x")/, /\bt\.skip\s*\(/,
    /@pytest\.mark\.(?:skip|skipif|xfail)\b/, /\bpytest\.(?:skip|xfail)\s*\(/,
    /@unittest\.skip(?:If|Unless)?\b/, /\bself\.skipTest\s*\(/,
    /\b[tb]\.Skip(?:f|Now)?\s*\(/, /#\[\s*ignore(?:\s*=|\s*\])/, /@(?:Disabled|Ignore)\b/,
  ]],
];

function stripStringsAndInlineComments(line) {
  return line
    .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g, m => (m.length > 2 ? '"x"' : '""'))
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/, '');
}

function scanWarnings(file, lines) {
  const matches = warningRules.map(() => new Set());
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^(?:\/\/|\/\*|\*|#(?!\[))/.test(trimmed)) continue;
    const code = stripStringsAndInlineComments(trimmed);
    warningRules.forEach(([, patterns], i) => {
      if (patterns.some(pattern => pattern.test(code))) matches[i].add(trimmed.slice(0, 120));
    });
  }
  return warningRules.flatMap(([rule], i) => [...matches[i]].sort().map(snippet => ({ file, rule, snippet })));
}

export function verifyGate1({ repo = process.cwd(), base = null, owned, strict = false } = {}) {
  const runGit = (cwd, ...args) => execFileSync('git', ['--literal-pathspecs', ...args], {
    cwd, encoding: 'utf8', input: '', stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 128 * 1024 * 1024,
  });
  const repoRoot = fs.realpathSync.native(runGit(path.resolve(repo), 'rev-parse', '--show-toplevel').replace(/\r?\n$/, ''));
  const git = (...args) => runGit(repoRoot, ...args);
  const resolve = ref => git('rev-parse', '--verify', '--end-of-options', ref + '^{commit}').trim();
  let head;
  try { head = resolve('HEAD'); } catch { /* A new repository has no HEAD yet. */ }
  const revision = base !== null ? resolve(base) : head ?? git('hash-object', '-t', 'tree', '--stdin').trim();
  const changed = new Set();
  const deleted = new Set();

  function collect(...args) {
    const fields = git('diff', '--name-status', '-z', '--no-ext-diff', '--no-textconv', '--no-renames', ...args, '--').split('\0');
    for (let i = 0; i + 1 < fields.length; i += 2) {
      const status = fields[i];
      const file = fields[i + 1];
      changed.add(file);
      if (status === 'D') deleted.add(file);
    }
  }
  const comparisons = [];
  if (head && head !== revision) comparisons.push([revision, head]);
  comparisons.push(['--cached', revision], [revision]);
  for (const args of comparisons) collect(...args);
  const untracked = new Set(git('ls-files', '--others', '--exclude-standard', '-z').split('\0').filter(Boolean));
  for (const file of untracked) {
    changed.add(file);
  }

  const changedFiles = [...changed].sort();
  const hasOwnedFilter = owned !== undefined && owned !== null;
  const owners = hasOwnedFilter
    ? (Array.isArray(owned) ? owned : String(owned).split(','))
      .map(value => normalizeOwned(value, repoRoot)).filter(Boolean).map(owner)
    : [];
  const outOfScope = hasOwnedFilter ? changedFiles.filter(file => !owners.some(matches => matches(file))) : [];
  const changedTestFiles = changedFiles.filter(isTestFile);
  const deletedTestFiles = changedTestFiles.filter(file => deleted.has(file));

  const testWarnings = changedTestFiles.filter(file => !deleted.has(file)).flatMap(file => {
    const lines = comparisons.flatMap(args =>
      git('diff', '-U0', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', ...args, '--', file)
        .split(/\r?\n/).filter(line => line.startsWith('+') && !line.startsWith('+++ ')).map(line => line.slice(1)));
    const absolute = path.join(repoRoot, file);
    if (untracked.has(file) && fs.lstatSync(absolute, { throwIfNoEntry: false })?.isFile()) {
      return scanWarnings(file, lines.concat(fs.readFileSync(absolute, 'utf8').split(/\r?\n/)));
    }
    return scanWarnings(file, lines);
  });
  const ok = !outOfScope.length && !deletedTestFiles.length && !(strict && testWarnings.length);
  const summary = `${ok ? 'PASS' : 'FAIL'}: ${changedFiles.length} changed, ${outOfScope.length} out of scope, ${deletedTestFiles.length} deleted test files, ${changedTestFiles.length} changed test files`
    + (testWarnings.length ? `, ${testWarnings.length} test warnings` : '');
  return { ok, repo: repoRoot, base, changedFiles, outOfScope, deletedTestFiles, changedTestFiles, testWarnings, summary };
}

export function runVerify({ json = false, strict = false, ...options } = {}) {
  const result = verifyGate1({ ...options, strict });
  const deletedSet = new Set(result.deletedTestFiles);
  console.log(json ? JSON.stringify(result, null, 2) : [
    result.summary,
    ...result.outOfScope.map(file => 'Out of scope: ' + file),
    ...result.deletedTestFiles.map(file => 'Deleted test file: ' + file),
    ...result.changedTestFiles.filter(file => !deletedSet.has(file)).map(file => 'Review test diff: ' + file),
    ...result.testWarnings.map(w => `Warning (${w.rule}): ${w.file}: ${w.snippet}`),
  ].join('\n'));
  if (!result.ok) process.exitCode = 1;
  return result;
}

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
  ['focus-marker', [/\b(?:test|it|describe|suite|context)\.only\s*\(/, /\b(?:fit|fdescribe)\s*\(/]],
  ['skip-marker', [
    /\b(?:test|it|describe|suite|context)\.(?:skip|todo)\s*\(/, /\b(?:xit|xdescribe|xtest)\s*\(/,
    /\bt\.skip\s*\(/,
    /@pytest\.mark\.(?:skip|skipif|xfail)\b/, /\bpytest\.(?:skip|xfail)\s*\(/,
    /@unittest\.skip(?:If|Unless)?\b/, /\bself\.skipTest\s*\(/,
    /\b[tb]\.Skip(?:f|Now)?\s*\(/, /#\[\s*ignore(?:\s*=|\s*\])/, /@(?:Disabled|Ignore)\b/,
  ]],
];

const testCallStart = /\b(?:test|it|describe|suite|context)\s*\(/g;
const optionWarningRules = [
  [0, /\bonly\s*:\s*true\b/g],
  [1, /\bskip\s*:\s*(?:true\b|"x")/g],
];

function findTestOptionsBodies(code) {
  const bodies = [];
  for (const callMatch of code.matchAll(testCallStart)) {
    let i = callMatch.index + callMatch[0].length;
    let paren = 1, bracket = 0, brace = 0;
    let argIndex = 0;
    let argHasNonSpace = false;
    while (i < code.length && paren > 0) {
      const ch = code[i];
      if (paren === 1 && bracket === 0 && brace === 0) {
        if (ch === ',') {
          argIndex++;
          argHasNonSpace = false;
          if (argIndex > 1) break;
          i++;
          continue;
        }
        if (ch === '{' && !argHasNonSpace) {
          const bodyStart = i + 1;
          let depth = 1;
          let topLevel = '';
          i++;
          while (i < code.length && depth > 0) {
            const c = code[i];
            if (c === '{') {
              depth++;
              topLevel += ' ';
            } else if (c === '}') {
              depth--;
              if (depth > 0) topLevel += ' ';
            } else {
              topLevel += depth === 1 ? c : (c === '\n' ? '\n' : ' ');
            }
            i++;
          }
          if (depth === 0) bodies.push({ bodyStart, body: topLevel });
          break;
        }
        if (ch === ';') break;
        if (ch === ')') break;
        if (!/\s/.test(ch)) argHasNonSpace = true;
      }
      if (ch === '(') paren++;
      else if (ch === ')') paren--;
      else if (ch === '[') bracket++;
      else if (ch === ']') bracket--;
      else if (ch === '{') brace++;
      else if (ch === '}') brace--;
      i++;
    }
  }
  return bodies;
}

function stripStringsAndInlineComments(line) {
  return line
    .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g, m => (m.length > 2 ? '"x"' : '""'))
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/, '');
}

function parseDiffHunks(diffText) {
  const hunks = [];
  let current = null;
  for (const line of diffText.split(/\r?\n/)) {
    if (line.startsWith('@@ ')) {
      current = [];
      hunks.push(current);
    } else if (!current) {
      continue;
    } else if (line.startsWith('+') && !line.startsWith('+++ ')) {
      current.push({ text: line.slice(1), added: true });
    } else if (line.startsWith(' ')) {
      current.push({ text: line.slice(1), added: false });
    }
  }
  return hunks;
}

function scanWarnings(file, hunks) {
  const matches = warningRules.map(() => new Set());
  for (const hunk of hunks) {
    const processed = [];
    let offset = 0;
    for (const { text, added } of hunk) {
      const trimmed = text.trim();
      const isComment = /^(?:\/\/|\/\*|\*|#(?!\[))/.test(trimmed);
      const code = isComment ? '' : stripStringsAndInlineComments(trimmed);
      if (added && code) {
        warningRules.forEach(([, patterns], i) => {
          if (patterns.some(pattern => pattern.test(code))) matches[i].add(trimmed.slice(0, 120));
        });
      }
      processed.push({ trimmed, code, added, start: offset, end: offset + code.length });
      offset += code.length + 1;
    }
    const joined = processed.map(entry => entry.code).join('\n');
    for (const { bodyStart, body } of findTestOptionsBodies(joined)) {
      for (const [ruleIndex, optionPattern] of optionWarningRules) {
        for (const optMatch of body.matchAll(optionPattern)) {
          const matchStart = bodyStart + optMatch.index;
          const matchEnd = matchStart + optMatch[0].length;
          const entry = processed.find(line => line.added && line.end >= matchStart && line.start <= matchEnd);
          if (entry) matches[ruleIndex].add(entry.trimmed.slice(0, 120));
        }
      }
    }
  }
  return warningRules.flatMap(([rule], i) => [...matches[i]].sort().map(snippet => ({ file, rule, snippet })));
}

export const DEFAULT_IGNORED_UNTRACKED = ['.serena'];

export function verifyGate1({ repo = process.cwd(), base = null, owned, ignore, strict = false } = {}) {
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
  const hasOwnedFilter = owned !== undefined && owned !== null;
  const owners = hasOwnedFilter
    ? (Array.isArray(owned) ? owned : String(owned).split(','))
      .map(value => normalizeOwned(value, repoRoot)).filter(Boolean).map(owner)
    : [];
  const ignoreMatchers = [
    ...DEFAULT_IGNORED_UNTRACKED,
    ...(ignore === undefined || ignore === null ? [] : (Array.isArray(ignore) ? ignore : String(ignore).split(','))),
  ].map(value => normalizeOwned(value, repoRoot)).filter(Boolean).map(owner);
  const untracked = new Set();
  const ignoredUntrackedSet = new Set();
  for (const file of git('ls-files', '--others', '--exclude-standard', '-z').split('\0').filter(Boolean)) {
    const isExplicitlyOwned = hasOwnedFilter && owners.some(matches => matches(file));
    if (!changed.has(file) && !isExplicitlyOwned && ignoreMatchers.some(matches => matches(file))) {
      ignoredUntrackedSet.add(file);
      continue;
    }
    untracked.add(file);
    changed.add(file);
  }

  const changedFiles = [...changed].sort();
  const ignoredUntracked = [...ignoredUntrackedSet].sort();
  const outOfScope = hasOwnedFilter ? changedFiles.filter(file => !owners.some(matches => matches(file))) : [];
  const changedTestFiles = changedFiles.filter(isTestFile);
  const deletedTestFiles = changedTestFiles.filter(file => deleted.has(file));

  const testWarnings = changedTestFiles.filter(file => !deleted.has(file)).flatMap(file => {
    const hunks = comparisons.flatMap(args =>
      parseDiffHunks(git('diff', '-U10', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', ...args, '--', file)));
    const absolute = path.join(repoRoot, file);
    if (untracked.has(file) && fs.lstatSync(absolute, { throwIfNoEntry: false })?.isFile()) {
      hunks.push(fs.readFileSync(absolute, 'utf8').split(/\r?\n/).map(text => ({ text, added: true })));
    }
    return scanWarnings(file, hunks);
  });
  const ok = !outOfScope.length && !deletedTestFiles.length && !(strict && testWarnings.length);
  const summary = `${ok ? 'PASS' : 'FAIL'}: ${changedFiles.length} changed, ${outOfScope.length} out of scope, ${deletedTestFiles.length} deleted test files, ${changedTestFiles.length} changed test files`
    + (testWarnings.length ? `, ${testWarnings.length} test warnings` : '');
  return { ok, repo: repoRoot, base, changedFiles, outOfScope, deletedTestFiles, changedTestFiles, testWarnings, ignoredUntracked, summary };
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
    ...result.ignoredUntracked.map(file => 'Ignored untracked: ' + file),
  ].join('\n'));
  if (!result.ok) process.exitCode = 1;
  return result;
}

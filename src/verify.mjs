import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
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

const ruleDoc = /(?:^|\/)(?:AGENTS|CLAUDE|GEMINI|SKILL)\.md$|^templates\/.+\.md$/i;
const riskWord = /(?:^|[\/._-])(?:auth|oauth|jwt|security|crypto|secrets?|permissions?|rbac|acl|migrations?|schema|sql|payments?|billing)(?:$|[\/._-])/i;
const riskManifest = /^\.github\/workflows\/|(?:^|\/)(?:Dockerfile(?:\.[^/]+)?|docker-compose[^/]*\.ya?ml|install\.[^/]+|package\.json|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|Cargo\.toml|pyproject\.toml|go\.mod|requirements[^/]*\.txt)$/i;
const sourceRoots = new Set('src lib app apps packages pkg cmd internal services modules templates'.split(' '));

function* nulFields(bytes) {
  let start = 0;
  for (let end; (end = bytes.indexOf(0, start)) !== -1; start = end + 1) {
    yield bytes.subarray(start, end);
  }
}

function worktreeStat(absolute, rootLength) {
  // Reject paths whose ancestor inside the worktree is a symlink or junction.
  for (let slash = absolute.indexOf(47, rootLength); slash !== -1; slash = absolute.indexOf(47, slash + 1)) {
    const ancestor = fs.lstatSync(absolute.subarray(0, slash), { throwIfNoEntry: false });
    if (!ancestor) return { stat: undefined, escaped: false };
    if (!ancestor.isDirectory()) return { stat: undefined, escaped: true };
  }
  return { stat: fs.lstatSync(absolute, { throwIfNoEntry: false }), escaped: false };
}

function fileBytes(absolute, stat, prefixOnly) {
  if (stat?.isSymbolicLink()) return fs.readlinkSync(absolute, { encoding: 'buffer' });
  if (!stat?.isFile()) return null;
  if (!prefixOnly) return fs.readFileSync(absolute);
  const fd = fs.openSync(absolute, 'r');
  try {
    const prefix = Buffer.alloc(8192);
    return prefix.subarray(0, fs.readSync(fd, prefix));
  } finally {
    fs.closeSync(fd);
  }
}

function lineCount(bytes) {
  let count = bytes.length && bytes.at(-1) !== 10 ? 1 : 0;
  for (const byte of bytes) if (byte === 10) count++;
  return count;
}

function netTextLines(before, after) {
  if (before.equals(after)) return { added: 0, removed: 0 };
  if (!before.length) return { added: lineCount(after), removed: 0 };
  if (!after.length) return { added: 0, removed: lineCount(before) };
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'verify-diff-'));
  try {
    fs.writeFileSync(path.join(dir, 'before'), before, { mode: 0o600 });
    const diff = spawnSync('git', ['-c', 'core.autocrlf=false', 'diff', '--no-index', '--text', '--numstat',
      '--no-ext-diff', '--no-textconv', '--', 'before', '-'], { cwd: dir, input: after, encoding: 'utf8' });
    if (diff.error) throw diff.error;
    if (diff.status === 0) return { added: 0, removed: 0 };
    const match = /^(\d+)\t(\d+)\t/.exec(diff.stdout);
    if (diff.status !== 1 || !match) throw new Error('git diff --no-index failed: ' + diff.stderr);
    return { added: Number(match[1]), removed: Number(match[2]) };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function normalizeWorktreeEol(file, after, gitBytesInput) {
  if (!after.includes(13)) return after;
  const crlfOid = gitBytesInput(Buffer.from('a\r\n'), 'hash-object', '--stdin', '--path=' + file).toString().trim();
  const lfOid = gitBytesInput(Buffer.from('a\n'), 'hash-object', '--stdin', '--path=' + file).toString().trim();
  if (crlfOid !== lfOid) return after;
  return Buffer.from(after.toString('latin1').replaceAll('\r\n', '\n'), 'latin1');
}

function collectLineStats(changedKeys, nameByKey, net, numstatBytes, untracked, repoRoot, gitBytes, gitBytesInput) {
  const lines = new Map();
  for (const record of nulFields(numstatBytes)) {
    const firstTab = record.indexOf(9);
    const secondTab = record.indexOf(9, firstTab + 1);
    if (firstTab === -1 || secondTab === -1) continue;
    const added = record.subarray(0, firstTab).toString();
    const removed = record.subarray(firstTab + 1, secondTab).toString();
    const key = record.subarray(secondTab + 1).toString('latin1');
    lines.set(key, { added: Number(added), removed: Number(removed) });
  }

  const deleted = new Set();
  const untrackedTests = new Map();
  const root = Buffer.from(repoRoot + path.sep);
  for (const key of changedKeys) {
    const file = nameByKey.get(key);
    const record = net.get(key);
    const raw = untracked.get(key) ?? record?.raw;
    if (!raw) continue;
    const absolute = Buffer.concat([root, raw]);
    const { stat, escaped } = worktreeStat(absolute, root.length);
    if (escaped) {
      lines.set(key, { added: 0, removed: 0 });
      if (record?.status === 'D') deleted.add(key);
      continue;
    }
    if (record?.status === 'D' && !stat?.isFile() && !stat?.isSymbolicLink()) deleted.add(key);
    if (record?.mode === '160000' || (stat?.isDirectory() && !deleted.has(key))) continue;
    const prior = lines.get(key);
    const recount = untracked.has(key) || Number.isNaN(prior?.added) || (record?.status === 'D' && !deleted.has(key));
    const after = fileBytes(absolute, stat, !recount);
    const before = record && record.mode !== '000000' ? gitBytes('cat-file', 'blob', record.oid) : Buffer.alloc(0);
    const binary = (after !== null && after.subarray(0, 8192).includes(0)) || before.subarray(0, 8192).includes(0);
    if (untracked.has(key) && stat?.isFile() && isTestFile(file)) untrackedTests.set(key, after.toString());
    if (binary) {
      lines.set(key, { added: 0, removed: 0, binary });
    } else if (recount) {
      const normalizedAfter = after ? normalizeWorktreeEol(file, after, gitBytesInput) : Buffer.alloc(0);
      lines.set(key, netTextLines(before, normalizedAfter));
    }
  }

  return { lines, deleted, untrackedTests };
}

function summarizeChanges(changedKeys, nameByKey, deleted, lines) {
  const diffStats = {
    changedFiles: changedKeys.length, sourceFiles: 0, testFiles: 0, docFiles: 0, sourceModules: [],
    sourceAddedLines: 0, sourceDeletedLines: 0, sourceChurnLines: 0, testAddedLines: 0, testDeletedLines: 0, binaryFiles: 0,
  };
  const modules = new Set();
  const signals = new Set();
  let docChurn = 0;
  for (const key of changedKeys) {
    const file = nameByKey.get(key);
    const { added = 0, removed = 0, binary = false } = lines.get(key) ?? {};
    if (testPath.test(file) && nonCodeFixture.test(file)) continue;
    if (isTestFile(file)) {
      diffStats.testFiles++;
      diffStats.testAddedLines += added;
      diffStats.testDeletedLines += removed;
    } else {
      if (ruleDoc.test(file) || riskWord.test(file) || riskManifest.test(file)) signals.add('high-risk-path:' + file);
      if (/\.(?:md|mdx|txt|rst|adoc)$/i.test(file) && !ruleDoc.test(file)) {
        diffStats.docFiles++;
        docChurn += added + removed;
        continue;
      }
      diffStats.sourceFiles++;
      diffStats.sourceAddedLines += added;
      diffStats.sourceDeletedLines += removed;
      const parts = file.split('/');
      const module = parts.length >= 3 && sourceRoots.has(parts[0]) ? parts.slice(0, 2).join('/') : parts[0];
      modules.add(parts.length === 1 ? '.' : module);
      if (deleted.has(key)) signals.add('deleted-source-files');
    }
    if (binary) diffStats.binaryFiles++;
  }
  diffStats.sourceModules = [...modules].sort();
  diffStats.sourceChurnLines = diffStats.sourceAddedLines + diffStats.sourceDeletedLines;
  if (diffStats.sourceChurnLines >= 80) signals.add('source-churn>=80');
  if (diffStats.binaryFiles) signals.add('binary-code-change');
  if (diffStats.sourceFiles >= 3) signals.add('source-files>=3');
  if (modules.size >= 2) signals.add('multi-module>=2');
  if (diffStats.testDeletedLines > diffStats.testAddedLines) signals.add('test-net-deletion');
  if (!diffStats.sourceFiles && docChurn >= 200) signals.add('large-doc-change>=200');
  return { diffStats, signals };
}

export function verifyGate1({ repo = process.cwd(), base = null, owned, ignore, strict = false } = {}) {
  const runGit = (cwd, input, ...args) => execFileSync('git', ['--literal-pathspecs', ...args], {
    cwd, input, stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 128 * 1024 * 1024,
  });
  const repoRoot = fs.realpathSync.native(runGit(path.resolve(repo), '', 'rev-parse', '--show-toplevel').toString().replace(/\r?\n$/, ''));
  const gitBytes = (...args) => runGit(repoRoot, '', ...args);
  const gitBytesInput = (input, ...args) => runGit(repoRoot, input, ...args);
  const git = (...args) => gitBytes(...args).toString();
  const resolve = ref => git('rev-parse', '--verify', '--end-of-options', ref + '^{commit}').trim();
  let head;
  try { head = resolve('HEAD'); } catch { /* A new repository has no HEAD yet. */ }
  const revision = base !== null ? resolve(base) : head ?? git('hash-object', '-t', 'tree', '--stdin').trim();
  const changed = new Set();
  const deleted = new Set();
  const nameByKey = new Map();
  const registerRaw = raw => {
    const key = raw.toString('latin1');
    if (!nameByKey.has(key)) nameByKey.set(key, raw.toString());
    return key;
  };

  const net = new Map();
  function collect(...args) {
    const fields = [...nulFields(gitBytes('diff', '--raw', '--no-abbrev', '-z', '--no-ext-diff', '--no-textconv', '--no-renames', ...args, '--'))];
    for (let i = 0; i + 1 < fields.length; i += 2) {
      const [mode, , oid, , status] = fields[i].toString().slice(1).split(' ');
      const raw = fields[i + 1];
      const key = registerRaw(raw);
      if (args.length === 1 && args[0] === revision) net.set(key, { raw, mode, oid, status });
      changed.add(key);
      if (status === 'D') deleted.add(key);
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
  const ignoreMatchers = (Array.isArray(ignore) ? ignore : String(ignore ?? '').split(','))
    .map(value => normalizeOwned(value, repoRoot)).filter(Boolean).map(owner);
  const untracked = new Map();
  const ignoredUntrackedKeys = new Set();
  for (const raw of nulFields(gitBytes('ls-files', '--others', '--exclude-standard', '-z'))) {
    const key = registerRaw(raw);
    const file = nameByKey.get(key);
    const isExplicitlyOwned = hasOwnedFilter && owners.some(matches => matches(file));
    if (!changed.has(key) && !isExplicitlyOwned && ignoreMatchers.some(matches => matches(file))) {
      ignoredUntrackedKeys.add(key);
      continue;
    }
    untracked.set(key, raw);
    changed.add(key);
  }

  const sortKeys = keys => [...keys].sort((a, b) => {
    const na = nameByKey.get(a);
    const nb = nameByKey.get(b);
    return na < nb ? -1 : na > nb ? 1 : (a < b ? -1 : a > b ? 1 : 0);
  });
  const changedKeys = sortKeys(changed);
  const changedFiles = changedKeys.map(key => nameByKey.get(key));
  const ignoredUntracked = sortKeys(ignoredUntrackedKeys).map(key => nameByKey.get(key));
  const outOfScope = hasOwnedFilter ? changedFiles.filter(file => !owners.some(matches => matches(file))) : [];
  const changedTestKeys = changedKeys.filter(key => isTestFile(nameByKey.get(key)));
  const changedTestFiles = changedTestKeys.map(key => nameByKey.get(key));
  const deletedTestFiles = changedTestKeys.filter(key => deleted.has(key)).map(key => nameByKey.get(key));

  const numstatBytes = gitBytes('diff', '--numstat', '-z', '--no-ext-diff', '--no-textconv', '--no-renames', revision, '--');
  const stats = collectLineStats(changedKeys, nameByKey, net, numstatBytes, untracked, repoRoot, gitBytes, gitBytesInput);
  const { untrackedTests } = stats;
  const { diffStats, signals } = summarizeChanges(changedKeys, nameByKey, stats.deleted, stats.lines);
  const testWarnings = changedTestKeys.filter(key => !deleted.has(key)).flatMap(key => {
    const file = nameByKey.get(key);
    const hunks = untrackedTests.has(key)
      ? [untrackedTests.get(key).split(/\r?\n/).map(text => ({ text, added: true }))]
      : comparisons.flatMap(args =>
        parseDiffHunks(git('diff', '-U10', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', ...args, '--', file)));
    return scanWarnings(file, hunks);
  });
  if (deletedTestFiles.length) signals.add('deleted-test-files');
  if (testWarnings.length) signals.add('test-warnings');
  const riskSignals = [...signals].sort();
  const ok = !outOfScope.length && !deletedTestFiles.length && !(strict && testWarnings.length);
  const summary = `${ok ? 'PASS' : 'FAIL'}: ${changedFiles.length} changed, ${outOfScope.length} out of scope, ${deletedTestFiles.length} deleted test files, ${changedTestFiles.length} changed test files`
    + (testWarnings.length ? `, ${testWarnings.length} test warnings` : '');
  return { ok, repo: repoRoot, base, changedFiles, outOfScope, deletedTestFiles, changedTestFiles, testWarnings, ignoredUntracked, summary, diffStats, riskSignals };
}

export function runVerify({ json = false, strict = false, ...options } = {}) {
  const result = verifyGate1({ ...options, strict });
  const deletedSet = new Set(result.deletedTestFiles);
  const d = result.diffStats;
  console.log(json ? JSON.stringify(result, null, 2) : [
    result.summary,
    ...result.outOfScope.map(file => 'Out of scope: ' + file),
    ...result.deletedTestFiles.map(file => 'Deleted test file: ' + file),
    ...result.changedTestFiles.filter(file => !deletedSet.has(file)).map(file => 'Review test diff: ' + file),
    ...result.testWarnings.map(w => `Warning (${w.rule}): ${w.file}: ${w.snippet}`),
    ...result.ignoredUntracked.map(file => 'Ignored untracked: ' + file),
    `Diff stats: ${d.sourceFiles} source (+${d.sourceAddedLines}/-${d.sourceDeletedLines}, ${d.sourceChurnLines} churn), ${d.testFiles} test (+${d.testAddedLines}/-${d.testDeletedLines}), ${d.docFiles} doc`,
    `Risk signals: ${result.riskSignals.length ? result.riskSignals.join(', ') : 'none'}`,
  ].join('\n'));
  if (!result.ok) process.exitCode = 1;
  return result;
}

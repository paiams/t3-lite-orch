import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, truncateSync, writeFileSync, rmSync, symlinkSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyGate1 } from '../src/verify.mjs';

function fixture(t) {
  const repo = mkdtempSync(path.join(tmpdir(), 'gate1-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=t@example.com', ...args], { cwd: repo, stdio: 'pipe' });
  const put = (file, contents) => {
    mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    writeFileSync(path.join(repo, file), contents);
  };
  const commit = () => { git('add', '.'); git('commit', '-qm', 'fixture'); };
  git('init', '-q');
  return { repo, git, put, commit, verify: options => verifyGate1({ repo, ...options }) };
}

test('unborn repository stays read-only, clean HEAD passes, and historical base checks ownership globs', t => {
  const { repo, git, put, commit, verify } = fixture(t);
  put('src/a.mjs', 'initial');
  git('add', '.');
  put('src/deep/b', 'new');
  const beforeObjects = execFileSync('git', ['count-objects'], { cwd: repo, encoding: 'utf8' });
  assert.deepEqual(verify().changedFiles, ['src/a.mjs', 'src/deep/b']);
  assert.equal(execFileSync('git', ['count-objects'], { cwd: repo, encoding: 'utf8' }), beforeObjects);
  commit();

  assert.equal(verify().ok, true);
  assert.deepEqual(verify().changedFiles, []);

  put('src/a.mjs', 'modified');
  commit();
  put('src/deep/b', 'modified');
  git('add', '.');
  put('root.mjs', 'new');
  put('foreign', 'new');
  const check = owned => verify({ base: 'HEAD~1', owned });
  assert.deepEqual(check('').changedFiles, ['foreign', 'root.mjs', 'src/a.mjs', 'src/deep/b']);
  assert.deepEqual(check('').outOfScope, ['foreign', 'root.mjs', 'src/a.mjs', 'src/deep/b']);
  assert.deepEqual(check('./src/*, *.mjs, ,').outOfScope, ['foreign', 'src/deep/b']);
  for (const dir of ['src', 'src/', 'src///', 'src/**']) {
    assert.deepEqual(check([dir]).outOfScope, ['foreign', 'root.mjs']);
  }
  for (const all of ['.', './']) assert.deepEqual(check(all).outOfScope, []);
  assert.deepEqual(verify({ base: 'HEAD~1' }).outOfScope, []);
});

test('checks committed, staged, and working-tree changes against ownership', t => {
  const { repo, git, put, commit, verify } = fixture(t);
  put('src/owned.mjs', 'base\n');
  put('outside.txt', 'base\n');
  commit();
  const base = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();

  // Committed out-of-scope edit remains caught even after worktree is restored
  put('outside.txt', 'committed change\n');
  commit();
  put('outside.txt', 'base\n');
  assert.deepEqual(verify({ base, owned: 'src/' }).outOfScope, ['outside.txt']);

  // Staged out-of-scope edit remains caught even after worktree is restored
  git('reset', '--hard', base);
  put('outside.txt', 'staged change\n');
  git('add', 'outside.txt');
  put('outside.txt', 'base\n');
  assert.deepEqual(verify({ base, owned: 'src/' }).outOfScope, ['outside.txt']);
});

test('absolute owned paths through external and internal directory aliases cover deleted files and globs', t => {
  const { repo, put, commit, verify } = fixture(t);
  put('src/a.js', 'before');
  put('.git/info/exclude', '/alias\n');
  commit();

  const parent = mkdtempSync(path.join(tmpdir(), 'gate-alias-'));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  const externalAlias = path.join(parent, 'alias');
  symlinkSync(repo, externalAlias, 'junction');
  const internalAlias = path.join(realpathSync.native(repo), 'alias');
  symlinkSync(path.join(repo, 'src'), internalAlias, 'junction');

  rmSync(path.join(repo, 'src/a.js'));
  for (const pattern of ['src/a.js', 'src/**/*.js']) {
    assert.deepEqual(verify({ repo: externalAlias, owned: path.join(externalAlias, pattern) }).outOfScope, []);
  }
  for (const tail of ['a.js', '**/*.js']) {
    assert.deepEqual(verify({ owned: path.join(internalAlias, tail) }).outOfScope, []);
  }
});

test('flags deleted test files across worktree, index, and commits while listing modified test files for review', t => {
  const { repo, git, put, commit, verify } = fixture(t);
  put('src/nested/mod.mjs', 'export const a = 1;\n');
  put('spec/deleted.js', 'test("old", fn);\n');
  put('tests/staged-del.test.mjs', 'test("s", fn);\n');
  put('tests/committed-del.test.mjs', 'test("c", fn);\n');
  put('tests/edited.test.mjs', 'test("e", fn);\n');
  put('test_auth.py', 'def test_ok(): pass\n');
  put('billing_test.go', 'package billing\n');
  put('tests/fixtures/example.yaml', 'skip: true\n');
  put('tests/fixtures/input.xml', '<value />\n');
  put('testimony.js', 'export const x = 1;\n');
  commit();
  const base = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();

  // Committed deletion even if restored on disk
  git('rm', '-q', 'tests/committed-del.test.mjs');
  commit();
  put('tests/committed-del.test.mjs', 'test("c", fn);\n');

  // Staged deletion even if recreated untracked
  git('rm', '-q', 'tests/staged-del.test.mjs');
  put('tests/staged-del.test.mjs', 'test("s", fn);\n');

  // Working tree deletion & edits (including non-code fixtures and non-test filename)
  rmSync(path.join(repo, 'spec/deleted.js'));
  put('tests/edited.test.mjs', 'test("e2", fn);\n');
  put('test_auth.py', 'def test_ok(): assert True\n');
  put('billing_test.go', 'package billing // updated\n');
  rmSync(path.join(repo, 'tests/fixtures/example.yaml'));
  put('tests/fixtures/input.xml', '<value>changed</value>\n');
  put('testimony.js', 'export const x = 2;\n');

  // Subdirectory invocation must resolve repository root and report exact test lists
  const result = verifyGate1({ repo: path.join(repo, 'src/nested'), base });
  assert.equal(result.ok, false);
  assert.ok(result.riskSignals.includes('deleted-test-files'));
  assert.deepEqual(result.deletedTestFiles, [
    'spec/deleted.js',
    'tests/committed-del.test.mjs',
    'tests/staged-del.test.mjs',
  ]);
  assert.deepEqual(result.changedTestFiles, [
    'billing_test.go',
    'spec/deleted.js',
    'test_auth.py',
    'tests/committed-del.test.mjs',
    'tests/edited.test.mjs',
    'tests/staged-del.test.mjs',
  ]);

  // Newly added test file without deletion passes while still appearing in changedTestFiles
  git('reset', '--hard', base);
  put('tests/new.test.mjs', 'test("new", fn);\n');
  const added = verify({ base, owned: 'tests/' });
  assert.equal(added.ok, true);
  assert.deepEqual(added.deletedTestFiles, []);
  assert.deepEqual(added.changedTestFiles, ['tests/new.test.mjs']);
});

test('runner prints JSON or summary and sets failing exit code', t => {
  const { repo, put, commit } = fixture(t);
  put('tests/keep.test.mjs', 'test("k", fn);\n');
  commit();

  const url = new URL('../src/verify.mjs', import.meta.url).href;
  const run = (json, owned = 'src,tests') => spawnSync(process.execPath, ['--input-type=module', '-e',
    `import {runVerify} from ${JSON.stringify(url)}; runVerify({owned:${JSON.stringify(owned)}, json:${json}})`],
  { cwd: repo, encoding: 'utf8' });

  assert.equal(run(true).status, 0);

  // Modified owned test passes and prints Review test diff line
  put('tests/keep.test.mjs', 'test("k2", fn);\n');
  const modText = run(false);
  assert.equal(modText.status, 0);
  assert.match(modText.stdout, /PASS: 1 changed.*1 changed test files/);
  assert.match(modText.stdout, /Review test diff: tests\/keep\.test\.mjs/);

  // Out-of-scope file fails with exit code 1
  put('extra', 'new');
  const json = run(true);
  assert.equal(json.status, 1);
  assert.deepEqual(JSON.parse(json.stdout).outOfScope, ['extra']);
  assert.match(run(false).stdout, /FAIL.*2 changed[\s\S]*Out of scope: extra/);

  // Deleted test file fails with exit code 1 and prints Deleted test file line
  rmSync(path.join(repo, 'tests/keep.test.mjs'));
  assert.match(run(false, '.').stdout, /FAIL[\s\S]*Deleted test file: tests\/keep\.test\.mjs/);
});

test('invalid repository and invalid explicit ref throw', t => {
  const { repo, verify } = fixture(t);
  assert.throws(() => verify({ base: '--all' }));
  rmSync(path.join(repo, '.git'), { recursive: true, force: true });
  assert.throws(() => verify());
});

test('reports sorted warnings from each Git state and fails only in strict mode', t => {
  const { repo, git, put, commit, verify } = fixture(t);
  const file = 'tests/example.js';
  const original = 'describe.todo("existing");\n';
  put(file, original);
  commit();
  put(file, original + 'test.skip(fn);\n');
  commit();
  put(file, original + 'it.only(fn);\n');
  git('add', file);
  const long = 't.skip("' + 'x'.repeat(150) + '");';
  put(file, original + [long, long, ' // fit(fn)', '/* xit(fn) */', '* test.only(fn)', '# @Disabled'].join('\n'));
  put('tests/ignore.rs', '  #[ignore]\n');
  const expected = [
    { file, rule: 'focus-marker', snippet: 'it.only(fn);' },
    { file, rule: 'skip-marker', snippet: long.slice(0, 120) },
    { file, rule: 'skip-marker', snippet: 'test.skip(fn);' },
    { file: 'tests/ignore.rs', rule: 'skip-marker', snippet: '#[ignore]' },
  ];
  const base = 'HEAD~1';
  const result = verify({ base });
  assert.equal(result.ok, true);
  assert.ok(result.riskSignals.includes('test-warnings'));
  assert.deepEqual(result.testWarnings, expected);
  assert.match(result.summary, /, 4 test warnings$/);
  assert.equal(verify({ base, strict: true }).ok, false);

  const url = new URL('../src/verify.mjs', import.meta.url).href;
  const run = spawnSync(process.execPath, ['--input-type=module', '-e',
    `import {runVerify} from ${JSON.stringify(url)}; runVerify({base:'HEAD~1',strict:true})`],
  { cwd: repo, encoding: 'utf8' });
  assert.equal(run.status, 1, run.stderr);
  for (const { file, rule, snippet } of expected) {
    assert.ok(run.stdout.split(/\r?\n/).includes(`Warning (${rule}): ${file}: ${snippet}`));
  }
});

test('ignores markers inside string literals and inline comments while catching real calls with quoted text', t => {
  const { put, commit, verify } = fixture(t);
  put('tests/strings.test.mjs', 'test("base", () => {});\n');
  commit();

  put('tests/strings.test.mjs', [
    'const sample = "test.skip(fn); it.only(fn); #[ignore]";',
    'const single = \'describe.skip("x", fn)\';',
    'const tmpl = `t.skip("reason")`;',
    'test("ok", { skip: "" }, () => {}); /* test.skip(fn); it.only(fn) */',
    'test("ok2", () => {}); // do not use test.skip(fn) or it.only(fn)',
  ].join('\n') + '\n');
  const clean = verify({ base: 'HEAD', strict: true });
  assert.equal(clean.ok, true);
  assert.deepEqual(clean.testWarnings, []);

  put('tests/strings.test.mjs', [
    'test.skip("it\'s broken", () => {});',
    'test("with timeout", { timeout: 100, skip: true }, () => {});',
    'test("with reason", { skip: "service unavailable" }, () => {});',
    'it("handles http://example.com", { timeout: 100, only: true }, () => {});',
  ].join('\n') + '\n');
  const flagged = verify({ base: 'HEAD', strict: true });
  assert.equal(flagged.ok, false);
  assert.deepEqual(flagged.testWarnings, [
    { file: 'tests/strings.test.mjs', rule: 'focus-marker', snippet: 'it("handles http://example.com", { timeout: 100, only: true }, () => {});' },
    { file: 'tests/strings.test.mjs', rule: 'skip-marker', snippet: 'test("with reason", { skip: "service unavailable" }, () => {});' },
    { file: 'tests/strings.test.mjs', rule: 'skip-marker', snippet: 'test("with timeout", { timeout: 100, skip: true }, () => {});' },
    { file: 'tests/strings.test.mjs', rule: 'skip-marker', snippet: 'test.skip("it\'s broken", () => {});' },
  ]);
});

test('catches multiline test skip/focus options while ignoring non-test objects with skip keys', t => {
  const { put, commit, verify } = fixture(t);
  put('tests/options.test.mjs', [
    'test("existing", {',
    '  timeout: 100,',
    '}, () => {});',
    '',
  ].join('\n'));
  commit();

  // Non-test objects with skip/only keys must not trigger warnings
  put('tests/options.test.mjs', [
    'const httpClient = { skip: "cache", only: true };',
    'test("existing", {',
    '  timeout: 100,',
    '}, () => {',
    '  const nested = { skip: "cache" };',
    '  return [httpClient, nested];',
    '});',
    '',
  ].join('\n'));
  const clean = verify({ base: 'HEAD', strict: true });
  assert.equal(clean.ok, true);
  assert.deepEqual(clean.testWarnings, []);

  // Multiline test options (both newly added and edited into an existing call) are flagged
  put('tests/options.test.mjs', [
    'test("existing", {',
    '  timeout: 100,',
    '  skip: true,',
    '}, () => {});',
    'test("focused", {',
    '  only: true,',
    '}, () => {});',
    'test(getTitle(), { skip: true, meta: { skip: "ignored" } }, () => {});',
    '',
  ].join('\n'));
  const flagged = verify({ base: 'HEAD', strict: true });
  assert.equal(flagged.ok, false);
  assert.deepEqual(flagged.testWarnings, [
    { file: 'tests/options.test.mjs', rule: 'focus-marker', snippet: 'only: true,' },
    { file: 'tests/options.test.mjs', rule: 'skip-marker', snippet: 'skip: true,' },
    { file: 'tests/options.test.mjs', rule: 'skip-marker', snippet: 'test(getTitle(), { skip: true, meta: { skip: "ignored" } }, () => {});' },
  ]);

  // Changing only the value line beneath an existing `skip:` key is also flagged
  put('tests/options.test.mjs', [
    'test("split-value", {',
    '  skip:',
    '    false,',
    '}, () => {});',
    '',
  ].join('\n'));
  commit();
  put('tests/options.test.mjs', [
    'test("split-value", {',
    '  skip:',
    '    true,',
    '}, () => {});',
    '',
  ].join('\n'));
  const splitFlagged = verify({ base: 'HEAD', strict: true });
  assert.equal(splitFlagged.ok, false);
  assert.deepEqual(splitFlagged.testWarnings, [
    { file: 'tests/options.test.mjs', rule: 'skip-marker', snippet: 'true,' },
  ]);
});

test('requires explicit untracked exclusions and still checks staged, committed, tracked, or owned changes', t => {
  const { repo, git, put, commit, verify } = fixture(t);
  put('src/owned.mjs', 'base\n');
  commit();
  const base = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();

  put('src/owned.mjs', 'updated\n');
  put('.serena/project.yml', 'name: demo\n');
  put('.serena/cache/index.json', '{}');
  const options = { base, owned: 'src/owned.mjs', ignore: '.serena/cache/index.json,.serena/project.yml' };
  const defaultCheck = verify({ base, owned: options.owned });
  assert.equal(defaultCheck.ok, false);
  assert.deepEqual(defaultCheck.outOfScope, ['.serena/cache/index.json', '.serena/project.yml']);
  assert.deepEqual(defaultCheck.ignoredUntracked, []);

  // Explicitly owning .serena/ includes it in changedFiles instead of ignoring it
  const ownedSerena = verify({ ...options, owned: 'src/owned.mjs,.serena/' });
  assert.equal(ownedSerena.ok, true);
  assert.deepEqual(ownedSerena.changedFiles, ['.serena/cache/index.json', '.serena/project.yml', 'src/owned.mjs']);
  assert.deepEqual(ownedSerena.ignoredUntracked, []);

  // Custom ignore covers extra untracked paths, while unrelated untracked files still fail
  put('.vscode/settings.json', '{}');
  put('.serena/stray.txt', 'oops');
  const customIgnore = verify({ ...options, ignore: `${options.ignore},.vscode/settings.json` });
  assert.equal(customIgnore.ok, false);
  assert.deepEqual(customIgnore.outOfScope, ['.serena/stray.txt']);
  assert.deepEqual(customIgnore.ignoredUntracked, ['.serena/cache/index.json', '.serena/project.yml', '.vscode/settings.json']);

  // CLI --ignore flag works and reports Ignored untracked lines
  rmSync(path.join(repo, '.serena/stray.txt'));
  const cliPath = fileURLToPath(new URL('../bin/cli.mjs', import.meta.url));
  const cliRun = spawnSync(process.execPath, [
    cliPath,
    'verify', '--repo', repo, '--base', base, '--owned', options.owned, '--ignore', `${options.ignore},.vscode/settings.json`,
  ], { encoding: 'utf8' });
  assert.equal(cliRun.status, 0, cliRun.stderr);
  assert.match(cliRun.stdout, /PASS: 1 changed, 0 out of scope/);
  assert.match(cliRun.stdout, /Ignored untracked: \.serena\/project\.yml/);
  assert.match(cliRun.stdout, /Ignored untracked: \.vscode\/settings\.json/);

  assert.match(cliRun.stdout, /Diff stats: 1 source \(\+1\/-1, 2 churn\), 0 test \(\+0\/-0\), 0 doc\r?\nRisk signals: none/);
  const jsonRun = spawnSync(process.execPath, [cliPath, 'verify', '--repo', repo, '--ignore', '.serena,.vscode', '--json'], { encoding: 'utf8' });
  assert.equal(jsonRun.status, 0, jsonRun.stderr);
  const report = JSON.parse(jsonRun.stdout);
  assert.equal(report.diffStats.sourceChurnLines, 2);
  assert.deepEqual(report.riskSignals, []);

  // Staging .serena/ (e.g., via git add -A) must still fail out-of-scope
  rmSync(path.join(repo, '.vscode'), { recursive: true, force: true });
  git('add', '.serena/project.yml');
  const stagedSerena = verify(options);
  assert.equal(stagedSerena.ok, false);
  assert.deepEqual(stagedSerena.outOfScope, ['.serena/project.yml']);

  // Committing .serena/ must still fail out-of-scope
  git('commit', '-qm', 'accidental serena commit');
  const committedSerena = verify(options);
  assert.equal(committedSerena.ok, false);
  assert.deepEqual(committedSerena.outOfScope, ['.serena/project.yml']);

  // Modifying a tracked .serena/ file must still fail out-of-scope
  const trackedBase = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
  put('.serena/project.yml', 'name: modified\n');
  const modifiedTracked = verify({ ...options, base: trackedBase });
  assert.equal(modifiedTracked.ok, false);
  assert.deepEqual(modifiedTracked.outOfScope, ['.serena/project.yml']);
});

test('an untracked replacement cannot hide a committed skip from strict verification', t => {
  const { git, put, commit, verify } = fixture(t);
  put('base', 'base');
  commit();
  put('new.test.js', 'test.skip("committed", fn);\n');
  commit();
  git('rm', '--cached', 'new.test.js');
  put('new.test.js', 'test.only("local", fn);\n');
  const options = { base: 'HEAD~1' };
  assert.deepEqual(verify(options).testWarnings.map(w => w.rule), ['focus-marker', 'skip-marker']);
  put('new.test.js', 'test("local", fn);\n');
  assert.equal(verify(options).ok, true);
  assert.equal(verify({ ...options, strict: true }).ok, false);
});

test('a large tracked binary needs no buffered blob to report its replacement', t => {
  const { repo, put, commit, verify } = fixture(t);
  put('asset.bin', '');
  truncateSync(path.join(repo, 'asset.bin'), 129 * 1024 * 1024);
  commit();
  put('asset.bin', 'small\n');
  const result = verify();
  assert.equal(result.ok, true);
  assert.equal(result.diffStats.binaryFiles, 1);
  assert.deepEqual(result.riskSignals, ['binary-code-change']);
});

test('replacing a directory with a file preserves deleted source churn', t => {
  const { git, put, commit, verify } = fixture(t);
  put('src/a/big.js', 'old\n'.repeat(100));
  commit();
  git('rm', '-r', 'src/a');
  put('src/a', 'replacement\n');
  git('add', 'src');
  const result = verify();
  assert.equal(result.diffStats.sourceDeletedLines, 100);
  assert.equal(result.diffStats.sourceAddedLines, 1);
  assert.ok(result.riskSignals.includes('source-churn>=80'));
});

test('unavailable advisory stats do not mask Gate 1 or change its exit code', t => {
  const { repo, git, put, commit } = fixture(t);
  put('source.js', 'old\n');
  commit();
  git('rm', '--cached', 'source.js');
  put('source.js', 'new\n');
  put('new.test.js', 'test.skip("local", fn);\n');
  const temp = path.join(repo, 'source.js');
  const cli = fileURLToPath(new URL('../bin/cli.mjs', import.meta.url));
  const run = (...args) => spawnSync(process.execPath, [cli, 'verify', '--repo', repo, ...args], {
    encoding: 'utf8', env: { ...process.env, TMPDIR: temp, TEMP: temp, TMP: temp },
  });
  const normal = run();
  assert.equal(normal.status, 0, normal.stderr);
  assert.match(normal.stdout, /Diff stats: unavailable/);
  const strict = run('--strict', '--json');
  assert.equal(strict.status, 1, strict.stderr);
  const report = JSON.parse(strict.stdout);
  assert.equal(report.diffStats, null);
  assert.ok(report.diffStatsError);
  assert.deepEqual(report.riskSignals, ['test-warnings']);
  assert.equal(report.testWarnings[0].rule, 'skip-marker');
});

test('counts net changes once across commit, index and worktree', t => {
  const { put, commit, git, verify } = fixture(t);
  put('src/a.js', 'base\n');
  commit();
  put('src/a.js', 'committed\n');
  commit();
  put('src/a.js', 'staged\n');
  git('add', '.');
  put('src/a.js', 'worktree\nsecond\n');
  put('tests/auth.js', 'check\r\n');
  const result = verify({ base: 'HEAD~1' });
  assert.deepEqual(result.diffStats, {
    changedFiles: 2, sourceFiles: 1, testFiles: 1, docFiles: 0, sourceModules: ['src'],
    sourceAddedLines: 2, sourceDeletedLines: 1, sourceChurnLines: 3, testAddedLines: 1, testDeletedLines: 0, binaryFiles: 0,
  });
  assert.deepEqual(result.riskSignals, []);
});

test('reports source thresholds, deleted paths, binary and test churn', t => {
  const { repo, put, commit, verify } = fixture(t);
  put('src/auth/a.ts', 'old\n');
  put('tests/payment.ts', 'one\ntwo\n');
  commit();
  rmSync(path.join(repo, 'src/auth/a.ts'));
  put('src/billing/b.ts', 'new\n'.repeat(79));
  put('src/billing/image.bin', Buffer.from([1, 0]));
  put('tests/payment.ts', 'one\n');
  const result = verify();
  assert.equal(result.ok, true);
  assert.equal(result.diffStats.binaryFiles, 1);
  assert.equal(result.diffStats.sourceChurnLines, 80);
  assert.deepEqual(result.diffStats.sourceModules, ['src/auth', 'src/billing']);
  assert.deepEqual(result.riskSignals, ['binary-code-change', 'deleted-source-files', 'high-risk-path:src/auth/a.ts',
    'high-risk-path:src/billing/b.ts', 'high-risk-path:src/billing/image.bin', 'multi-module>=2', 'source-churn>=80',
    'source-files>=3', 'test-net-deletion']);
});

test('distinguishes pure documentation, prompt files and delimited risk paths', t => {
  const { put, verify } = fixture(t);
  put('README.md', 'line\n'.repeat(199));
  assert.deepEqual(verify().riskSignals, []);
  put('README.md', 'line\n'.repeat(200));
  assert.deepEqual(verify().riskSignals, ['large-doc-change>=200']);
  const risky = ['SKILL.md', 'templates/demo.md', 'package.json', '.github/workflows/check.yml', 'refresh-jwt.ts'];
  for (const file of [...risky, 'token-saver.js', 'tokenizer.js', 'design-tokens.js', 'tests/jwt.js']) put(file, 'line');
  const { riskSignals, diffStats } = verify();
  assert.deepEqual(riskSignals, [...risky.map(file => 'high-risk-path:' + file), 'multi-module>=2', 'source-files>=3'].sort());
  assert.equal(diffStats.docFiles, 1);
  assert.equal(diffStats.sourceFiles, 8);
  assert.deepEqual(diffStats.sourceModules, ['.', '.github', 'templates']);
});

test('recreated staged deletions use net source churn and preserve deleted test warnings', t => {
  const { git, put, commit, verify } = fixture(t);
  const source = 'src/main.js';
  const spec = 'tests/main.js';
  const original = Array.from({ length: 40 }, (_, i) => i + '\n').join('');
  put(source, original);
  put(spec, 'test(fn);\n');
  commit();
  git('rm', source, spec);
  put(source, original);
  put(spec, 'test(fn);\n');
  const identical = verify();
  assert.equal(identical.diffStats.sourceChurnLines, 0);
  assert.deepEqual(identical.riskSignals, ['deleted-test-files']);
  assert.deepEqual(identical.deletedTestFiles, [spec]);

  put(source, original.replace('19\n', 'updated\nextra\n'));
  const modified = verify();
  assert.equal(modified.diffStats.sourceAddedLines, 2);
  assert.equal(modified.diffStats.sourceDeletedLines, 1);
  assert.deepEqual(modified.riskSignals, ['deleted-test-files']);
});

test('test fixtures stay outside code and path risk counts even when deleted', t => {
  const { repo, put, commit, verify } = fixture(t);
  const file = 'tests/auth/fixtures/response.json';
  put(file, '{}\n');
  const check = () => {
    const result = verify();
    assert.deepEqual(result.changedFiles, [file]);
    assert.deepEqual(result.changedTestFiles, []);
    assert.deepEqual(result.diffStats.sourceModules, []);
    assert.equal(result.diffStats.sourceFiles, 0);
    assert.equal(result.diffStats.sourceChurnLines, 0);
    assert.deepEqual(result.riskSignals, []);
  };
  check();
  commit();
  rmSync(path.join(repo, file));
  check();
});

test('binary classification follows content across Git states and diff attributes', t => {
  const { git, put, commit, verify } = fixture(t);
  put('.gitattributes', '*.data -diff\n*.raw diff\n');
  commit();
  const base = git('rev-parse', 'HEAD').toString().trim();
  put('text.data', 'one\ntwo\n');
  put('binary.raw', Buffer.from([1, 0, 2]));
  const check = (added, removed, deleted = false, revision = base) => {
    const { diffStats, riskSignals } = verify({ base: revision });
    assert.equal(diffStats.sourceAddedLines, added);
    assert.equal(diffStats.sourceDeletedLines, removed);
    assert.equal(diffStats.binaryFiles, 1);
    assert.deepEqual(riskSignals, deleted ? ['binary-code-change', 'deleted-source-files'] : ['binary-code-change']);
  };
  check(2, 0);
  git('add', '.');
  check(2, 0);
  commit();
  check(2, 0);
  git('rm', 'text.data', 'binary.raw');
  check(0, 2, true, 'HEAD');
});

test('untracked paths retain filesystem bytes during verification', t => {
  const { repo, verify } = fixture(t);
  const name = process.platform === 'linux' ? Buffer.from([0xff, 46, 106, 115]) : Buffer.from('é.js');
  const absolute = Buffer.concat([Buffer.from(repo + path.sep), name]);
  writeFileSync(absolute, 'one\ntwo');
  try {
    const result = verify();
    assert.deepEqual(result.changedFiles, [name.toString()]);
    assert.equal(result.diffStats.sourceAddedLines, 2);
    assert.deepEqual(verify({ ignore: '*' }).ignoredUntracked, [name.toString()]);
  } finally {
    rmSync(absolute);
  }
});

test('recreated CRLF staged deletion, binary-to-text replacement, colliding non-UTF-8 tests, and external junction stay accurate', t => {
  // 1. Recreated CRLF file after staged deletion respects repo autocrlf normalization
  {
    const { git, put, commit, verify } = fixture(t);
    git('config', 'core.autocrlf', 'true');
    const crlf = Array.from({ length: 40 }, (_, i) => `line ${i}\r\n`).join('');
    put('src/crlf.js', crlf);
    commit();
    git('rm', 'src/crlf.js');
    put('src/crlf.js', crlf);
    const res = verify();
    assert.equal(res.diffStats.sourceChurnLines, 0);
    assert.deepEqual(res.riskSignals, []);
  }

  // 2. Replacing a binary file with plain text keeps binary-code-change without crashing
  {
    const { put, commit, verify } = fixture(t);
    put('.gitattributes', '*.raw diff\n');
    put('src/blob.bin', Buffer.from([1, 0, 2, 3]));
    put('src/attr.raw', Buffer.from([4, 0, 5, 6]));
    commit();
    put('src/blob.bin', 'now plain text\n');
    put('src/attr.raw', 'also plain text\n');
    const res = verify();
    assert.equal(res.ok, true);
    assert.equal(res.diffStats.binaryFiles, 2);
    assert.ok(res.riskSignals.includes('binary-code-change'));
  }

  // 3. External junction replacing a tracked directory does not read outside the worktree
  {
    const { repo, put, commit, verify } = fixture(t);
    put('src/sub/file.js', 'inside\n');
    commit();
    const outside = mkdtempSync(path.join(tmpdir(), 'gate1-outside-'));
    t.after(() => rmSync(outside, { recursive: true, force: true }));
    writeFileSync(path.join(outside, 'file.js'), 'external\n'.repeat(100));
    rmSync(path.join(repo, 'src/sub'), { recursive: true, force: true });
    symlinkSync(outside, path.join(repo, 'src/sub'), 'junction');
    const res = verify();
    assert.ok(res.diffStats.sourceChurnLines <= (process.platform === 'win32' ? 0 : 1));
    assert.ok(!res.riskSignals.includes('source-churn>=80'));
  }

  // 4. Distinct non-UTF-8 POSIX test filenames do not collide or drop --strict warnings
  if (process.platform === 'linux') {
    const { repo, verify } = fixture(t);
    const first = Buffer.concat([Buffer.from(repo + path.sep), Buffer.from([0xfe]), Buffer.from('.test.js')]);
    const second = Buffer.concat([Buffer.from(repo + path.sep), Buffer.from([0xff]), Buffer.from('.test.js')]);
    writeFileSync(first, 'test.skip("a", () => {});\n');
    writeFileSync(second, 'test("b", () => {});\n');
    try {
      const res = verify({ strict: true });
      assert.equal(res.changedFiles.length, 2);
      assert.equal(res.testWarnings.length, 1);
      assert.equal(res.ok, false);
    } finally {
      rmSync(first, { force: true });
      rmSync(second, { force: true });
    }
  }
});

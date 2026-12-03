import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { removeMarkerBlock, upsertMarkerBlock } from '../src/config-merge.mjs';
import { runDoctor, runInstall, runUninstall } from '../src/installer.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = file => fs.readFileSync(file, 'utf8');
const manifest = JSON.parse(read(path.join(root, 'manifest.json')));
const orchestrator = manifest.orchestrator;
const markers = [orchestrator.startMarker, orchestrator.endMarker];

function temporaryHome(t) {
  const tempRoot = path.resolve(os.tmpdir());
  const home = fs.mkdtempSync(path.join(tempRoot, 't3-lite-orch-test-'));
  t.after(() => {
    assert.equal(path.dirname(home), tempRoot);
    assert.match(path.basename(home), /^t3-lite-orch-test-/);
    fs.rmSync(home, { recursive: true, force: true });
    assert.equal(fs.existsSync(home), false);
  });
  return home;
}

function fixture(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, 'utf8');
}

function runCli(home, args) {
  const result = spawnSync(process.execPath, [path.join(root, 'bin/cli.mjs'), ...args, '--target-home', home], {
    cwd: home,
    encoding: 'utf8',
    timeout: 10_000,
    env: {
      ...(process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {}),
      PATH: '',
      HOME: home,
      USERPROFILE: home,
    },
  });
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  return result;
}

test('marker upsert creates an empty document and is idempotent', () => {
  const content = [markers[0], 'Rules', markers[1], ''].join('\n');
  assert.deepEqual(upsertMarkerBlock('', ' Rules \n', ...markers), { content, action: 'created' });
  assert.deepEqual(upsertMarkerBlock(content, content, ...markers), { content, action: 'unchanged' });
  assert.deepEqual(removeMarkerBlock('', ...markers), { content: '', removed: false });
});

test('marker update and removal preserve prose outside the markers', () => {
  const before = '# My rules\r\nUse the project formatter.\r\n\r\n';
  const after = '\r\nKeep this too.\n';
  const outdated = before + [markers[0], 'Old rules', markers[1]].join('\r\n') + after;
  const updated = upsertMarkerBlock(outdated, 'New rules', ...markers);
  assert.equal(updated.action, 'updated');
  assert.equal(updated.content, before + [markers[0], 'New rules', markers[1]].join('\n') + after);
  assert.deepEqual(removeMarkerBlock(updated.content, ...markers), {
    content: '# My rules\r\nUse the project formatter.\nKeep this too.\n',
    removed: true,
  });
});

test('marker operations reject incomplete, reversed, and duplicate blocks', () => {
  const [start, end] = markers;
  for (const malformed of [start, end, end + start, start + start + end, start + end + end]) {
    assert.throws(() => upsertMarkerBlock(malformed, 'Rules', ...markers), /marker block/i);
    assert.throws(() => removeMarkerBlock(malformed, ...markers), /marker block/i);
    assert.throws(() => upsertMarkerBlock('', malformed, ...markers), /marker block/i);
  }
});

test('dry-run plans writes without modifying the target home', async t => {
  const home = temporaryHome(t);
  t.mock.method(console, 'log', () => {});
  await runInstall({ targetHome: home, dryRun: true });
  assert.deepEqual(fs.readdirSync(home), []);

  const res = runCli(home, ['install', '--dry-run']);
  assert.equal(res.status, 0);
  assert.match(res.stdout, /^Would write .*GEMINI\.md$/m);
  assert.deepEqual(fs.readdirSync(home), []);
});

test('CLI installs, preserves original backup and user cache across reinstall, diagnoses, and uninstalls cleanly without touching ~/.codex', t => {
  const home = temporaryHome(t);
  const geminiMd = path.join(home, '.gemini/GEMINI.md');
  const originalProse = '# Personal Rules\nAlways answer in Korean.\n';
  const t3Config = path.join(home, '.t3/userdata/providers/antigravity/inst-1/config');
  fs.mkdirSync(t3Config, { recursive: true });
  fixture(geminiMd, originalProse);

  const install1 = runCli(home, ['install']);
  assert.equal(install1.status, 0, install1.stderr);
  assert.equal(fs.existsSync(path.join(home, '.codex')), false);
  assert.equal(fs.existsSync(path.join(home, '.gemini/config/mcp_config.json')), false);

  const ruleBlock = read(path.join(root, orchestrator.ruleBlockTemplate)).trim();
  assert.equal(read(geminiMd), originalProse + '\n' + ruleBlock + '\n');
  assert.equal(read(geminiMd + '.t3orch.bak'), originalProse);
  assert.equal(
    read(path.join(home, '.gemini/config/skills', orchestrator.skillName, 'SKILL.md')),
    read(path.join(root, orchestrator.skillTemplateDir, 'SKILL.md')),
  );
  assert.equal(
    read(path.join(t3Config, 'skills', orchestrator.skillName, 'SKILL.md')),
    read(path.join(root, orchestrator.skillTemplateDir, 'SKILL.md')),
  );

  // User edits outcomes.md cache; normal reinstall must preserve it and never overwrite .t3orch.bak
  const outcomesPath = path.join(home, '.gemini/orchestrator-cache/outcomes.md');
  const customOutcomes = read(outcomesPath) + '| 2026-12-03 | coding | custom |\n';
  fs.writeFileSync(outcomesPath, customOutcomes, 'utf8');

  const install2 = runCli(home, ['install']);
  assert.equal(install2.status, 0, install2.stderr);
  assert.equal(read(outcomesPath), customOutcomes);
  assert.equal(read(geminiMd + '.t3orch.bak'), originalProse);

  // Doctor reports all expected items present
  const doc = runCli(home, ['doctor']);
  assert.equal(doc.status, 0, doc.stderr);
  assert.match(doc.stdout, /GEMINI\.md marker present/);
  assert.match(doc.stdout, /SKILL\.md present/);
  assert.match(doc.stdout, /inst-1[\\/]config[\\/]skills[\\/]t3-autonomous-orchestrator[\\/]SKILL\.md present/);

  // Uninstall removes marker & skill while preserving user prose, original backup, and cache
  const uninst = runCli(home, ['uninstall']);
  assert.equal(uninst.status, 0, uninst.stderr);
  assert.equal(read(geminiMd), originalProse);
  assert.equal(read(geminiMd + '.t3orch.bak'), originalProse);
  assert.equal(fs.existsSync(path.join(home, '.gemini/config/skills', orchestrator.skillName)), false);
  assert.equal(read(outcomesPath), customOutcomes);

  // Force reinstall overwrites cache; force uninstall deletes cache too
  assert.equal(runCli(home, ['install', '--force']).status, 0);
  assert.equal(read(outcomesPath), read(path.join(root, orchestrator.cacheTemplateDir, 'outcomes.md')));
  assert.equal(runCli(home, ['uninstall', '--force']).status, 0);
  assert.equal(fs.existsSync(path.join(home, '.gemini/orchestrator-cache')), false);
});

test('T3 sync handles copy fallback and pre-existing real skills directories safely on install, doctor, and uninstall', async t => {
  const home = temporaryHome(t);
  t.mock.method(console, 'log', () => {});

  // Scenario A: symlink fails -> copy fallback
  const fallbackConfig = path.join(home, '.t3/userdata/providers/antigravity/fallback/config');
  fs.mkdirSync(fallbackConfig, { recursive: true });
  const symlinkMock = t.mock.method(fs, 'symlinkSync', () => {
    const err = Error('symlink blocked');
    err.code = 'EPERM';
    throw err;
  });

  // Scenario B: pre-existing real skills directory with unrelated local skill & stale orchestrator copy
  const realConfig = path.join(home, '.t3/userdata/providers/antigravity/real-dir/config');
  const localSkill = path.join(realConfig, 'skills/local-skill/SKILL.md');
  const realOrchSkill = path.join(realConfig, 'skills', orchestrator.skillName, 'SKILL.md');
  fixture(localSkill, '# Local skill\n');
  fixture(realOrchSkill, '# Stale copy\n');

  await runInstall({ targetHome: home });
  assert.equal(symlinkMock.mock.callCount(), 1);
  symlinkMock.mock.restore();

  const expectedSkill = read(path.join(root, orchestrator.skillTemplateDir, 'SKILL.md'));
  const fallbackOrchSkill = path.join(fallbackConfig, 'skills', orchestrator.skillName, 'SKILL.md');
  assert.equal(read(fallbackOrchSkill), expectedSkill);
  assert.equal(read(realOrchSkill), expectedSkill);
  assert.equal(read(localSkill), '# Local skill\n');

  const doc = runCli(home, ['doctor']);
  assert.equal(doc.status, 0);
  assert.match(doc.stdout, /fallback[\\/]config[\\/]skills[\\/]t3-autonomous-orchestrator[\\/]SKILL\.md present/);
  assert.match(doc.stdout, /real-dir[\\/]config[\\/]skills[\\/]t3-autonomous-orchestrator[\\/]SKILL\.md present/);

  await runUninstall({ targetHome: home });
  assert.equal(fs.existsSync(fallbackOrchSkill), false);
  assert.equal(fs.existsSync(realOrchSkill), false);
  assert.equal(read(localSkill), '# Local skill\n');
});

test('install includes file path on malformed marker and doctor continues reporting', t => {
  const home = temporaryHome(t);
  const geminiMd = path.join(home, '.gemini/GEMINI.md');
  fixture(geminiMd, orchestrator.startMarker + '\nunclosed\n');

  const failed = runCli(home, ['install']);
  assert.notEqual(failed.status, 0);
  assert.match(failed.stderr, /GEMINI\.md/);

  const doc = runCli(home, ['doctor']);
  assert.equal(doc.status, 0);
  assert.match(doc.stdout, /GEMINI\.md marker ERROR:.*GEMINI\.md/);
  assert.match(doc.stdout, /SKILL\.md missing/);
});

test('installer refuses to write through an unexpected symlink inside target home', async t => {
  const home = temporaryHome(t);
  const outside = temporaryHome(t);
  const targetFile = path.join(outside, 'escape.md');
  fixture(targetFile, 'untouched\n');
  fs.mkdirSync(path.join(home, '.gemini'), { recursive: true });
  const linkPath = path.join(home, '.gemini/GEMINI.md');
  try {
    fs.symlinkSync(targetFile, linkPath);
  } catch (e) {
    if (e.code === 'EPERM') {
      // On Windows without Developer Mode, file symlinks require elevation; test directory junction instead.
      fs.rmSync(path.join(home, '.gemini'), { recursive: true, force: true });
      fs.symlinkSync(outside, path.join(home, '.gemini'), 'junction');
    } else {
      throw e;
    }
  }
  await assert.rejects(() => runInstall({ targetHome: home }), /Unexpected symlink/);
  assert.equal(read(targetFile), 'untouched\n');
});

test('CLI rejects unknown commands, unknown flags, and empty target-home before writing', t => {
  const home = temporaryHome(t);
  for (const args of [['bogus'], ['install', '--unknown-flag'], ['install', '--profile', 'core']]) {
    const res = runCli(home, args);
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /Usage:/);
  }
  const emptyTarget = spawnSync(process.execPath, [path.join(root, 'bin/cli.mjs'), 'install', '--target-home', ''], {
    cwd: home,
    encoding: 'utf8',
  });
  assert.notEqual(emptyTarget.status, 0);
  assert.match(emptyTarget.stderr, /target home/i);
  assert.deepEqual(fs.readdirSync(home), []);
});

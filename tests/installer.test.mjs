import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { removeMarkerBlock, upsertMarkerBlock } from '../src/config-merge.mjs';
import { runConfig, runDoctor, runInstall, runUninstall } from '../src/installer.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = file => fs.readFileSync(file, 'utf8');
const manifest = JSON.parse(read(path.join(root, 'manifest.json')));
const orchestrator = manifest.orchestrator;
const storeDir = orchestrator.storeDir || '.t3-lite-orch';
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
  assert.match(res.stdout, /^Would link .*t3-autonomous-orchestrator$/m);
  assert.deepEqual(fs.readdirSync(home), []);
});

test('CLI installs into shared store, preserves original backup and user cache across reinstall, diagnoses, and uninstalls cleanly without touching ~/.codex/config.toml', t => {
  const home = temporaryHome(t);
  const geminiMd = path.join(home, '.gemini/GEMINI.md');
  const originalProse = '# Personal Rules\nAlways answer in Korean.\n';
  const t3Config = path.join(home, '.t3/userdata/providers/antigravity/inst-1/config');
  fs.mkdirSync(t3Config, { recursive: true });
  fixture(geminiMd, originalProse);

  const install1 = runCli(home, ['install']);
  assert.equal(install1.status, 0, install1.stderr);
  assert.equal(fs.existsSync(path.join(home, '.codex/config.toml')), false);
  assert.equal(fs.existsSync(path.join(home, '.gemini/config/mcp_config.json')), false);

  const ruleBlock = read(path.join(root, orchestrator.ruleBlockTemplate)).trim();
  const expectedSkill = read(path.join(root, orchestrator.skillTemplateDir, 'SKILL.md'));
  assert.equal(read(geminiMd), originalProse + '\n' + ruleBlock + '\n');
  assert.equal(read(geminiMd + '.t3orch.bak'), originalProse);
  assert.equal(read(path.join(home, storeDir, 'skills', orchestrator.skillName, 'SKILL.md')), expectedSkill);
  assert.equal(read(path.join(home, '.gemini/config/skills', orchestrator.skillName, 'SKILL.md')), expectedSkill);
  assert.equal(read(path.join(t3Config, 'skills', orchestrator.skillName, 'SKILL.md')), expectedSkill);
  assert.match(read(path.join(home, storeDir, 'cache/policy.md')), /- Preset: balanced/);

  // User edits outcomes.md cache; normal reinstall must preserve it and never overwrite .t3orch.bak
  const outcomesPath = path.join(home, storeDir, 'cache/outcomes.md');
  const customOutcomes = read(outcomesPath) + '| 2026-12-03 | coding | custom |\n';
  fs.writeFileSync(outcomesPath, customOutcomes, 'utf8');

  const install2 = runCli(home, ['install']);
  assert.equal(install2.status, 0, install2.stderr);
  assert.equal(read(outcomesPath), customOutcomes);
  assert.equal(read(geminiMd + '.t3orch.bak'), originalProse);

  // Doctor reports all expected items present
  const doc = runCli(home, ['doctor']);
  assert.equal(doc.status, 0, doc.stderr);
  assert.match(doc.stdout, /policy\.md present \(preset: balanced, hosts: antigravity\)/);
  assert.match(doc.stdout, /antigravity marker .* present/);
  assert.match(doc.stdout, /SKILL\.md present/);
  assert.match(doc.stdout, /inst-1[\\/]config[\\/]skills[\\/]t3-autonomous-orchestrator[\\/]SKILL\.md present/);

  // Uninstall removes marker & skill while preserving user prose, original backup, and cache
  const uninst = runCli(home, ['uninstall']);
  assert.equal(uninst.status, 0, uninst.stderr);
  assert.equal(read(geminiMd), originalProse);
  assert.equal(read(geminiMd + '.t3orch.bak'), originalProse);
  assert.equal(fs.existsSync(path.join(home, '.gemini/config/skills', orchestrator.skillName)), false);
  assert.equal(fs.existsSync(path.join(home, storeDir, 'skills', orchestrator.skillName)), false);
  assert.equal(read(outcomesPath), customOutcomes);

  // Force reinstall overwrites cache; force uninstall deletes entire shared store including cache
  assert.equal(runCli(home, ['install', '--force']).status, 0);
  assert.equal(read(outcomesPath), read(path.join(root, orchestrator.cacheTemplateDir, 'outcomes.md')));
  assert.equal(runCli(home, ['uninstall', '--force']).status, 0);
  assert.equal(fs.existsSync(path.join(home, storeDir)), false);
});

test('multi-host install and live config updates connect/disconnect harnesses cleanly without touching codex config.toml', t => {
  const home = temporaryHome(t);
  const codexConfig = path.join(home, '.codex/config.toml');
  fixture(codexConfig, 'model = "gpt-6.2-sol"\n');
  fixture(path.join(home, '.claude/CLAUDE.md'), '# Existing Claude rules\n');

  const res = runCli(home, [
    'install',
    '--preset', 'token-saver',
    '--hosts', 'antigravity,claude,codex',
    '--prefer', 'codex/*',
    '--tight-quota', 'antigravity/claude-*',
  ]);
  assert.equal(res.status, 0, res.stderr);

  // All 3 hosts receive marker block & skill access while codex config.toml stays untouched
  const expectedSkill = read(path.join(root, orchestrator.skillTemplateDir, 'SKILL.md'));
  assert.equal(read(codexConfig), 'model = "gpt-6.2-sol"\n');
  assert.match(read(path.join(home, '.gemini/GEMINI.md')), /t3-autonomous-orchestrator:start/);
  assert.match(read(path.join(home, '.claude/CLAUDE.md')), /^# Existing Claude rules\n/);
  assert.match(read(path.join(home, '.claude/CLAUDE.md')), /t3-autonomous-orchestrator:start/);
  assert.match(read(path.join(home, '.codex/AGENTS.md')), /t3-autonomous-orchestrator:start/);
  assert.equal(read(path.join(home, '.claude/skills', orchestrator.skillName, 'SKILL.md')), expectedSkill);
  assert.equal(read(path.join(home, '.agents/skills', orchestrator.skillName, 'SKILL.md')), expectedSkill);

  // config --show prints saved policy
  const shown = runCli(home, ['config', '--show']);
  assert.equal(shown.status, 0, shown.stderr);
  assert.match(shown.stdout, /- Preset: token-saver/);
  assert.match(shown.stdout, /- Hosts: antigravity, claude, codex/);
  assert.match(shown.stdout, /- Prefer: codex\/\*/);
  assert.match(shown.stdout, /- Tight-Quota: antigravity\/claude-\*/);

  // Updating hosts via config removes unchecked hosts while keeping their original prose
  const updated = runCli(home, ['config', '--preset', 'quality-first', '--hosts', 'claude']);
  assert.equal(updated.status, 0, updated.stderr);
  assert.match(read(path.join(home, storeDir, 'cache/policy.md')), /- Preset: quality-first/);
  assert.match(read(path.join(home, storeDir, 'cache/policy.md')), /- Hosts: claude/);
  assert.equal(read(path.join(home, '.gemini/GEMINI.md')), '');
  assert.equal(fs.existsSync(path.join(home, '.agents/skills', orchestrator.skillName)), false);
  assert.match(read(path.join(home, '.claude/CLAUDE.md')), /t3-autonomous-orchestrator:start/);
  assert.equal(read(codexConfig), 'model = "gpt-6.2-sol"\n');
});

test('interactive wizard reads T3 cache models via arrow-key UI and supports Esc cancel without side effects', async t => {
  const home = temporaryHome(t);
  t.mock.method(console, 'log', () => {});
  fixture(path.join(home, '.t3/caches/codex.json'), JSON.stringify({
    instanceId: 'codex',
    displayName: 'Codex',
    driver: 'codex',
    enabled: true,
    status: 'ready',
    models: [{ slug: 'gpt-6.2-sol', name: 'GPT 6.2 Sol' }],
  }));
  fixture(path.join(home, '.t3/caches/antigravity.json'), JSON.stringify({
    instanceId: 'antigravity',
    displayName: 'Antigravity',
    driver: 'antigravity',
    enabled: true,
    status: 'ready',
    models: [{ slug: 'claude-opus-5-5', name: 'Claude Opus 5.5' }],
  }));

  function createMockStreams() {
    const stdin = new PassThrough();
    stdin.isTTY = true;
    stdin.isRaw = false;
    stdin.setRawMode = value => { stdin.isRaw = value; };
    const stdout = new PassThrough();
    stdout.isTTY = true;
    stdout.columns = 100;
    stdout.rows = 30;
    return { stdin, stdout };
  }

  // Esc immediately cancels without creating store
  {
    const { stdin, stdout } = createMockStreams();
    const pending = runInstall({ targetHome: home, interactive: true, stdin, stdout });
    await new Promise(resolve => setImmediate(resolve));
    stdin.write('\x1b');
    const result = await pending;
    assert.deepEqual(result, { cancelled: true });
    assert.equal(fs.existsSync(path.join(home, storeDir)), false);
  }

  // Interactive selection:
  // 1/4 Hosts (detected: antigravity, codex checked) -> Enter
  // 2/4 Preset (balanced -> Down -> token-saver) -> Enter
  // 3/4 Tight-Quota (items: antigravity/*, antigravity/claude-opus-5-5, codex/*, codex/gpt-6.2-sol)
  //     -> Down (index 1: antigravity/claude-opus-5-5), Space, Enter
  // 4/4 Prefer -> Down, Down (index 2: codex/*), Space, Enter
  {
    const { stdin, stdout } = createMockStreams();
    const pending = runInstall({ targetHome: home, interactive: true, stdin, stdout });
    const keys = [
      '\r',
      '\x1b[B', '\r',
      '\x1b[B', ' ', '\r',
      '\x1b[B', '\x1b[B', ' ', '\r',
    ];
    for (const key of keys) {
      await new Promise(resolve => setTimeout(resolve, 10));
      stdin.write(key);
    }
    await pending;
    const policyText = read(path.join(home, storeDir, 'cache/policy.md'));
    assert.match(policyText, /- Preset: token-saver/);
    assert.match(policyText, /- Hosts: antigravity, codex/);
    assert.match(policyText, /- Tight-Quota: antigravity\/claude-opus-5-5/);
    assert.match(policyText, /- Prefer: codex\/\*/);
  }
});

test('config --hosts none pauses all harnesses while preserving shared store caches and resumes cleanly', t => {
  const home = temporaryHome(t);
  assert.equal(runCli(home, ['install', '--hosts', 'antigravity,codex', '--preset', 'token-saver']).status, 0);
  const outcomesPath = path.join(home, storeDir, 'cache/outcomes.md');
  const customOutcomes = read(outcomesPath) + '| 2026-12-03 | coding | keep-me |\n';
  fs.writeFileSync(outcomesPath, customOutcomes, 'utf8');

  const paused = runCli(home, ['config', '--hosts', 'none']);
  assert.equal(paused.status, 0, paused.stderr);
  assert.match(read(path.join(home, storeDir, 'cache/policy.md')), /- Hosts: none/);
  assert.equal(read(path.join(home, '.gemini/GEMINI.md')), '');
  assert.equal(read(path.join(home, '.codex/AGENTS.md')), '');
  assert.equal(fs.existsSync(path.join(home, '.gemini/config/skills', orchestrator.skillName)), false);
  assert.equal(fs.existsSync(path.join(home, '.agents/skills', orchestrator.skillName)), false);
  assert.equal(read(outcomesPath), customOutcomes);

  const resumed = runCli(home, ['config', '--hosts', 'antigravity']);
  assert.equal(resumed.status, 0, resumed.stderr);
  assert.match(read(path.join(home, storeDir, 'cache/policy.md')), /- Hosts: antigravity/);
  assert.match(read(path.join(home, '.gemini/GEMINI.md')), /t3-autonomous-orchestrator:start/);
  assert.equal(read(path.join(home, '.codex/AGENTS.md')), '');
});

test('config preserves custom policy rules on unrelated updates and preserves previous hosts when host cleanup fails', t => {
  const home = temporaryHome(t);
  assert.equal(runCli(home, ['install', '--hosts', 'antigravity,claude']).status, 0);

  // Customize Gate 2 Review directly in policy.md
  const policyPath = path.join(home, storeDir, 'cache/policy.md');
  const customRule = 'Require independent review for every change.';
  fs.writeFileSync(policyPath, read(policyPath).replace(/- Gate 2 Review: .*/, `- Gate 2 Review: ${customRule}`), 'utf8');

  const shown = runCli(home, ['config', '--show']);
  assert.equal(shown.status, 0, shown.stderr);
  assert.match(shown.stdout, /Require independent review for every change\./);

  // Unrelated --prefer update must keep custom Gate 2 Review
  assert.equal(runCli(home, ['config', '--prefer', 'codex/*']).status, 0);
  assert.match(read(policyPath), /Require independent review for every change\./);

  // Corrupt Claude marker so switching hosts to codex fails mid-reconciliation
  const claudeMd = path.join(home, '.claude/CLAUDE.md');
  fs.writeFileSync(claudeMd, orchestrator.startMarker + '\nbroken\n', 'utf8');
  const failed = runCli(home, ['config', '--hosts', 'codex']);
  assert.notEqual(failed.status, 0);
  assert.match(read(policyPath), /- Hosts: antigravity, claude/);

  // After repairing Claude marker, retrying removes Claude cleanly and writes Hosts: codex
  fs.writeFileSync(claudeMd, '# Personal Claude\n\n' + read(path.join(root, orchestrator.ruleBlockTemplate)).trim() + '\n', 'utf8');
  const retried = runCli(home, ['config', '--hosts', 'codex']);
  assert.equal(retried.status, 0, retried.stderr);
  assert.match(read(policyPath), /- Hosts: codex/);
  assert.equal(read(claudeMd), '# Personal Claude\n');
  assert.equal(fs.existsSync(path.join(home, '.claude/skills', orchestrator.skillName)), false);

  // Switching to claude,antigravity when antigravity has malformed marker must fail preflight without partially installing claude
  const geminiMd = path.join(home, '.gemini/GEMINI.md');
  fixture(geminiMd, orchestrator.startMarker + '\nbroken\n');
  const addFailed = runCli(home, ['config', '--hosts', 'claude,antigravity']);
  assert.notEqual(addFailed.status, 0);
  assert.match(read(policyPath), /- Hosts: codex/);
  assert.equal(read(claudeMd), '# Personal Claude\n');
  assert.equal(fs.existsSync(path.join(home, '.claude/skills', orchestrator.skillName)), false);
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
  assert.ok(symlinkMock.mock.callCount() >= 1);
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
  assert.match(doc.stdout, /antigravity marker ERROR:.*GEMINI\.md/);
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
      fs.rmSync(path.join(home, '.gemini'), { recursive: true, force: true });
      fs.symlinkSync(outside, path.join(home, '.gemini'), 'junction');
    } else {
      throw e;
    }
  }
  await assert.rejects(() => runInstall({ targetHome: home }), /Unexpected symlink/);
  assert.equal(read(targetFile), 'untouched\n');
});

test('CLI rejects unknown commands, unknown flags, invalid presets, and empty target-home before writing', t => {
  const home = temporaryHome(t);
  for (const args of [['bogus'], ['install', '--unknown-flag'], ['install', '--preset', 'turbo'], ['install', '--hosts', 'unknown']]) {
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

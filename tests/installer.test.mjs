import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { removeMarkerBlock, upsertMarkerBlock } from '../src/config-merge.mjs';
import { PRESETS } from '../src/policy.mjs';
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
  assert.match(read(path.join(home, storeDir, 'cache/policy.md')), /- Preset: lead/);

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
  assert.match(doc.stdout, /policy\.md present \(preset: lead, hosts: antigravity\)/);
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
  const routing = read(path.join(home, '.agents/skills', orchestrator.skillName, 'references/routing-guide.md'));
  assert.match(routing, /fork_turns: "none".*reasoning_effort/);
  assert.match(routing, /target\.options\.reasoningEffort/);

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

test('installed policy checks simulated worker candidates before and after a quota loss without dispatching', t => {
  const home = temporaryHome(t);
  const file = path.join(home, storeDir, 'cache/policy.md');
  const install = runCli(home, ['install', '--hosts', 'codex', '--allow', 'one/model,two/model,two/other,two/private-x',
    '--prefer', 'one/*,new/*', '--avoid', 'two/private-*,two/other', '--tight-quota', 'two/*']);
  assert.equal(install.status, 0, install.stderr);
  const cli = path.join(home, storeDir, 'cli/bin/cli.mjs');
  const config = (...args) => {
    const result = spawnSync(process.execPath, [cli, 'config', '--target-home', home, ...args],
      { cwd: home, encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home } });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  const check = candidates => config('--show', '--repo', '.', '--candidates', candidates);
  const all = 'one/model,two/model,two/other,two/private-x,one/new,new/model';
  const initial = check(all);
  assert.match(initial, /^- Within policy: one\/model, two\/model$/m);
  assert.match(initial, /^- Worker replacements: none$/m);

  config('--repo', '.', '--preset', 'quality-first', '--fallback', 'two/model,two/other,two/private-x,new/model');
  config('--preset', 'balanced');
  const saved = read(file);
  assert.equal(runCli(home, ['install', '--yes']).status, 0);
  const quota = check('two/model,two/other,two/private-x,new/model');
  assert.match(quota, /^- Preset: quality-first$/m);
  assert.match(config('--show', '--repo', '.'), /^- Fallback: two\/model$/m);
  assert.match(saved, /fallback=two\/model\|two\/other\|two\/private-x\|new\/model/);
  assert.match(quota, /^- Within policy: two\/model$/m);
  assert.match(quota, /^- Worker replacements: two\/model$/m);
  assert.match(check('none'), /^- Worker replacements: none$/m);
  assert.match(check('new/model'), /^- Within policy: none$/m);
  assert.equal(read(file), saved);

  for (const args of [['--candidates', all], ['--show', '--candidates', all], ['--show', '--repo', '.', '--candidates', 'two/*'],
    ['--allow', ''], ['--repo', '.', '--fallback', 'two/*'], ['--repo', '.', '--unset', '--allow', 'none']]) {
    assert.equal(runCli(home, ['config', ...args]).status, 1, args.join(' '));
    assert.equal(read(file), saved);
  }
  config('--repo', '.', '--allow', 'one/model');
  assert.match(check(all), /^- Worker replacements: none$/m);
  assert.match(config('--show', '--repo', '.'), /^- Fallback: none$/m);
  config('--repo', '.', '--allow', 'inherit', '--fallback', 'none');
  assert.match(check(all), /^- Within policy: one\/model, two\/model$/m);
  assert.match(check(all), /^- Worker replacements: none$/m);
  config('--hosts', 'none');
  assert.match(check(all), /^- Within policy: none$/m);
});

test('worker policy edits preserve notes and offline checks require an installed policy with explicit hosts', t => {
  const home = temporaryHome(t);
  const file = path.join(home, storeDir, 'cache/policy.md');
  const check = ['config', '--show', '--repo', '.', '--candidates', 'one/m'];
  assert.equal(runCli(home, check).status, 1);
  const notes = '\r\n## Project Overrides\r\n- app: preset=lead\r\nKeep this project note.\r\n' +
    '\r\n## Notes\r\n- Fallback: example/model\r\n';
  const original = '# Routing\r\nKeep my limits.\r\n## Settings\r\n- Effort Policy: Never escalate.\r\n- Avoid: one/*' + notes;
  fixture(file, original);
  assert.equal(runCli(home, check).status, 1);
  assert.equal(read(file), original);
  for (const cmd of ['install', 'config']) {
    const result = runCli(home, [cmd, '--hosts', 'codex', '--allow', 'one/m', '--fallback', 'none', '--avoid', 'two/*']);
    assert.equal(result.status, 0, result.stderr);
    assert.ok(read(file).endsWith(notes));
    assert.match(read(file), /Keep my limits\.\r\n/);
    assert.match(read(file), /- Effort Policy: Never escalate\.\r\n/);
    assert.match(runCli(home, check).stdout, /^- Within policy: one\/m$/m);
  }
  assert.equal(runCli(home, ['config', '--allow', 'inherit', '--fallback', 'inherit']).status, 0);
  assert.ok(read(file).endsWith(notes));
  assert.doesNotMatch(read(file).split('## Project Overrides')[0], /- (Allow|Fallback):/);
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
  // 2/4 Preset (lead -> Down twice -> token-saver) -> Enter
  // 3/4 Tight-Quota (items: antigravity/*, antigravity/claude-opus-5-5, codex/*, codex/gpt-6.2-sol)
  //     -> Down (index 1: antigravity/claude-opus-5-5), Space, Enter
  // 4/4 Prefer -> Down, Down (index 2: codex/*), Space, Enter
  {
    const { stdin, stdout } = createMockStreams();
    const pending = runInstall({ targetHome: home, interactive: true, stdin, stdout });
    const keys = [
      '\r',
      '\x1b[B', '\x1b[B', '\r',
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
  const staleOrchFile = path.join(realConfig, 'skills', orchestrator.skillName, 'references/obsolete.md');
  fixture(localSkill, '# Local skill\n');
  fixture(realOrchSkill, '# Stale copy\n');
  fixture(staleOrchFile, '# Should be pruned\n');

  await runInstall({ targetHome: home });
  assert.ok(symlinkMock.mock.callCount() >= 1);
  symlinkMock.mock.restore();

  const expectedSkill = read(path.join(root, orchestrator.skillTemplateDir, 'SKILL.md'));
  const fallbackOrchSkill = path.join(fallbackConfig, 'skills', orchestrator.skillName, 'SKILL.md');
  assert.equal(read(fallbackOrchSkill), expectedSkill);
  assert.equal(read(realOrchSkill), expectedSkill);
  assert.equal(fs.existsSync(staleOrchFile), false);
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
  assert.doesNotMatch(failed.stderr, /Usage:/);
  // Preflight must fail before writing cli/, skills/, or cache/ into shared store
  assert.equal(fs.existsSync(path.join(home, storeDir)), false);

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

test('host switch preflights the skills directory before changing either host', t => {
  const home = temporaryHome(t);
  assert.equal(runCli(home, ['install', '--hosts', 'codex']).status, 0);
  const codexRules = path.join(home, '.codex/AGENTS.md');
  const claudeRules = path.join(home, '.claude/CLAUDE.md');
  const policy = path.join(home, storeDir, 'cache/policy.md');
  const before = [read(codexRules), read(policy)];
  fixture(path.join(home, '.claude/skills'), 'user file');
  const result = runCli(home, ['config', '--hosts', 'claude']);
  assert.equal(result.status, 1);
  assert.deepEqual([read(codexRules), read(policy)], before);
  assert.equal(fs.existsSync(claudeRules), false);
  assert.ok(fs.existsSync(path.join(home, '.agents/skills', orchestrator.skillName, 'SKILL.md')));
});

test('sync requires explicit Hosts before reconciling the installed hosts', t => {
  const home = temporaryHome(t);
  assert.equal(runCli(home, ['install', '--hosts', 'codex']).status, 0);
  const policy = path.join(home, storeDir, 'cache/policy.md');
  const codexRules = path.join(home, '.codex/AGENTS.md');
  const before = read(codexRules);
  const original = read(policy);
  for (const field of ['', '- Hosts: ', '- Hosts: , ']) {
    const incomplete = original.replace(/^- Hosts:.*$/m, field);
    fixture(policy, incomplete);
    const result = runCli(home, ['sync']);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Hosts/);
    assert.equal(read(codexRules), before);
    assert.equal(read(policy), incomplete);
    assert.equal(fs.existsSync(path.join(home, '.gemini/GEMINI.md')), false);
  }
});

test('detaching a host preserves a regular file at the old skills directory', t => {
  const home = temporaryHome(t);
  assert.equal(runCli(home, ['install', '--hosts', 'codex']).status, 0);
  const oldSkills = path.join(home, '.agents/skills');
  fs.renameSync(oldSkills, oldSkills + '-saved');
  fixture(oldSkills, 'keep this file');
  const result = runCli(home, ['config', '--hosts', 'none']);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(read(oldSkills), 'keep this file');
  assert.doesNotMatch(read(path.join(home, '.codex/AGENTS.md')), /t3-autonomous-orchestrator:start/);
  assert.match(read(path.join(home, storeDir, 'cache/policy.md')), /^- Hosts: none$/m);
});

test('linked checkout inherits the main repository policy until it has its own override', t => {
  const home = temporaryHome(t);
  const main = path.join(home, 'auth repo');
  const linked = path.join(home, 'worker');
  const git = (...args) => {
    const r = spawnSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args],
      { cwd: home, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  };
  git('init', '-q', main);
  git('-C', main, 'commit', '--allow-empty', '-qm', 'base');
  git('-C', main, 'worktree', 'add', '-q', '--detach', linked);
  const policy = path.join(home, storeDir, 'cache/policy.md');
  const nested = path.join(linked, 'src/nested');
  fs.mkdirSync(nested, { recursive: true });
  const show = (repoPath = linked) => {
    const r = spawnSync(process.execPath, [path.join(root, 'bin/cli.mjs'), 'config', '--target-home', home,
      '--show', '--repo', repoPath], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  const base = '- Preset: balanced\n- Hosts: codex\n\n## Project Overrides\n';
  for (const name of [path.basename(main), fs.realpathSync(main)]) {
    fixture(policy, base + '- ' + name + ': preset=quality-first, avoid=provider/limited\n');
    const inherited = show();
    assert.match(inherited, /^- Avoid: provider\/limited$/m);
    assert.match(inherited, /^- Preset: quality-first$/m);
    assert.match(show(nested), /^- Preset: quality-first$/m);
    fs.appendFileSync(policy, '- worker: preset=token-saver\n');
    assert.match(show(), /^- Preset: token-saver$/m);
    assert.match(show(nested), /^- Preset: token-saver$/m);
  }
  fixture(policy, base + '- auth repo: allow=one/model|two/model, fallback=two/model\n' +
    '- worker: preset=token-saver, allow=one/model|new/model\n- nested: fallback=new/model\n');
  assert.match(show(nested), /^- Allow: one\/model$/m);
  assert.match(show(nested), /^- Fallback: none$/m);
  assert.equal(show(nested), show());
});

test('relative project lookup, command-specific flags and T3 preflight', t => {
  const home = temporaryHome(t);
  for (const args of [['sync', '--preset', 'balanced'], ['config', '--repo', '.'], ['install', '--json']]) {
    assert.equal(runCli(home, args).status, 1);
  }
  assert.deepEqual(fs.readdirSync(home), []);
  assert.equal(runCli(home, ['install', '--hosts', 'codex']).status, 0);
  const policy = path.join(home, storeDir, 'cache/policy.md');
  fs.appendFileSync(policy, '\n## Project Overrides\n- ' + path.basename(home) + ': preset=quality-first\n');
  const shown = runCli(home, ['config', '--show', '--repo', '.']);
  assert.match(shown.stdout, /^- Preset: quality-first$/m);
  const before = read(path.join(home, '.codex/AGENTS.md'));
  const dest = path.join(home, '.t3/userdata/providers/antigravity/sample/config/skills', orchestrator.skillName);
  fixture(dest, 'occupied');
  const result = runCli(home, ['config', '--hosts', 'antigravity']);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Unexpected file at skill path/);
  assert.equal(read(path.join(home, '.codex/AGENTS.md')), before);
  assert.equal(fs.existsSync(path.join(home, '.gemini/GEMINI.md')), false);
  fs.unlinkSync(dest);
  fs.mkdirSync(path.join(dest, 'SKILL.md'), { recursive: true });
  const savedPolicy = read(policy);
  const nested = runCli(home, ['config', '--hosts', 'antigravity']);
  assert.equal(nested.status, 1);
  assert.match(nested.stderr, /SKILL\.md/);
  assert.equal(read(path.join(home, '.codex/AGENTS.md')), before);
  assert.equal(fs.existsSync(path.join(home, '.gemini/GEMINI.md')), false);
  assert.equal(read(policy), savedPolicy);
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

test('install deploys self-contained backend CLI (~/.t3-lite-orch/cli) that runs sync and doctor independently and cleans up on uninstall', t => {
  const home = temporaryHome(t);
  const geminiMd = path.join(home, '.gemini/GEMINI.md');
  fixture(geminiMd, '# Keep Gemini prose\n');
  const codexMd = path.join(home, '.codex/AGENTS.md');
  fixture(codexMd, '# Keep Codex prose\n');

  const installed = runCli(home, ['install', '--hosts', 'antigravity']);
  assert.equal(installed.status, 0, installed.stderr);

  const backendCli = path.join(home, storeDir, 'cli/bin/cli.mjs');
  assert.equal(fs.existsSync(backendCli), true);
  assert.equal(fs.existsSync(path.join(home, storeDir, 'cli/package.json')), false);
  assert.equal(fs.existsSync(path.join(home, storeDir, 'cli/templates/orchestrator-cache/policy.md')), false);
  // Ensure no leftover atomic-write temporary files remain
  const gemEntries = fs.readdirSync(path.join(home, '.gemini'));
  assert.equal(gemEntries.some(name => name.endsWith('.tmp')), false);

  const runInstalledCli = args => spawnSync(process.execPath, [backendCli, ...args, '--target-home', home], {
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

  // Running install from the installed backend itself is a safe no-op (no self-copy corruption)
  const selfInstall = runInstalledCli(['install']);
  assert.equal(selfInstall.status, 0, selfInstall.stderr);

  // Reinstalling from source prunes stale files inside ~/.t3-lite-orch/cli/ (including legacy top-level package.json)
  const staleFile = path.join(home, storeDir, 'cli/src/stale-removed.mjs');
  const legacyPkg = path.join(home, storeDir, 'cli/package.json');
  fixture(staleFile, '// stale\n');
  fixture(legacyPkg, '{"name":"t3-lite-orch"}\n');
  const dryUpgrade = runCli(home, ['install', '--dry-run']);
  assert.equal(dryUpgrade.status, 0, dryUpgrade.stderr);
  assert.match(dryUpgrade.stdout, /Would remove .*package\.json/);
  assert.equal(fs.existsSync(legacyPkg), true);
  assert.equal(runCli(home, ['install']).status, 0);
  assert.equal(fs.existsSync(staleFile), false);
  assert.equal(fs.existsSync(legacyPkg), false);

  // config --show --repo resolves matching Project Overrides
  const policyPath = path.join(home, storeDir, 'cache/policy.md');
  fs.writeFileSync(policyPath, read(policyPath) + '\n## Project Overrides\n\n- my-auth-repo: preset=quality-first, prefer=codex/*\n', 'utf8');
  const effectiveShown = runInstalledCli(['config', '--show', '--repo', path.join(home, 'work/my-auth-repo')]);
  assert.equal(effectiveShown.status, 0, effectiveShown.stderr);
  assert.match(effectiveShown.stdout, /- Preset: quality-first/);
  assert.match(effectiveShown.stdout, /- Prefer: codex\/\*/);

  // Doctor reports the installed backend CLI present
  const doc = runInstalledCli(['doctor']);
  assert.equal(doc.status, 0, doc.stderr);
  assert.match(doc.stdout, /cli[\\/]bin[\\/]cli\.mjs present/);

  // Simulate live chat edit to policy.md adding codex -> sync attaches codex marker & skill
  fs.writeFileSync(policyPath, read(policyPath).replace(/- Hosts: .*/, '- Hosts: antigravity, codex'), 'utf8');
  const syncedAdd = runInstalledCli(['sync']);
  assert.equal(syncedAdd.status, 0, syncedAdd.stderr);
  assert.match(syncedAdd.stdout, /Synced hosts: antigravity, codex/);
  assert.match(read(codexMd), /^# Keep Codex prose\n/);
  assert.match(read(codexMd), /t3-autonomous-orchestrator:start/);
  assert.equal(fs.existsSync(path.join(home, '.agents/skills', orchestrator.skillName, 'SKILL.md')), true);

  // Simulate chat pause (Hosts: none) -> sync removes all host markers & skills while preserving prose and cache
  fs.writeFileSync(policyPath, read(policyPath).replace(/- Hosts: .*/, '- Hosts: none'), 'utf8');
  const syncedPause = runInstalledCli(['sync']);
  assert.equal(syncedPause.status, 0, syncedPause.stderr);
  assert.match(syncedPause.stdout, /Synced hosts: none/);
  assert.equal(read(geminiMd), '# Keep Gemini prose\n');
  assert.equal(read(codexMd), '# Keep Codex prose\n');
  assert.equal(fs.existsSync(path.join(home, '.gemini/config/skills', orchestrator.skillName)), false);
  assert.equal(fs.existsSync(path.join(home, '.agents/skills', orchestrator.skillName)), false);
  assert.equal(fs.existsSync(policyPath), true);

  // Regular uninstall removes cli/ and skills/ while keeping cache/
  const uninst = runCli(home, ['uninstall']);
  assert.equal(uninst.status, 0, uninst.stderr);
  assert.equal(fs.existsSync(path.join(home, storeDir, 'cli')), false);
  assert.equal(fs.existsSync(path.join(home, storeDir, 'skills', orchestrator.skillName)), false);
  assert.equal(fs.existsSync(policyPath), true);
});

test('sync fails cleanly when policy.md is missing or a host marker is malformed without partial writes', t => {
  const home = temporaryHome(t);
  const missing = runCli(home, ['sync']);
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /No policy\.md found/i);
  assert.doesNotMatch(missing.stderr, /Usage:/);

  assert.equal(runCli(home, ['install', '--hosts', 'antigravity']).status, 0);
  const policyPath = path.join(home, storeDir, 'cache/policy.md');
  const claudeMd = path.join(home, '.claude/CLAUDE.md');
  fixture(claudeMd, orchestrator.startMarker + '\nbroken\n');
  fs.writeFileSync(policyPath, read(policyPath).replace(/- Hosts: .*/, '- Hosts: claude, codex'), 'utf8');

  const failed = runCli(home, ['sync']);
  assert.notEqual(failed.status, 0);
  assert.match(failed.stderr, /CLAUDE\.md/);
  // Preflight must block codex from being partially installed
  assert.equal(fs.existsSync(path.join(home, '.codex/AGENTS.md')), false);

  // Even when shared storeSkill is missing, malformed marker preflight must fail before recreating it
  const storeSkillDir = path.join(home, storeDir, 'skills', orchestrator.skillName);
  fs.rmSync(storeSkillDir, { recursive: true, force: true });
  const failedNoSkill = runCli(home, ['sync']);
  assert.notEqual(failedNoSkill.status, 0);
  assert.equal(fs.existsSync(storeSkillDir), false);

  // When a target host's skill parent is an unexpected symlink, sync must fail preflight before writing its marker
  fs.rmSync(claudeMd, { force: true });
  const outside = temporaryHome(t);
  fs.mkdirSync(path.join(home, '.agents'), { recursive: true });
  fs.symlinkSync(outside, path.join(home, '.agents/skills'), process.platform === 'win32' ? 'junction' : 'dir');
  fs.writeFileSync(policyPath, read(policyPath).replace(/- Hosts: .*/, '- Hosts: codex'), 'utf8');
  const failedSkillParent = runCli(home, ['sync']);
  assert.notEqual(failedSkillParent.status, 0);
  assert.match(failedSkillParent.stderr, /Unexpected symlink/);
  assert.equal(fs.existsSync(path.join(home, '.codex/AGENTS.md')), false);
});

test('wizard preset change preserves Project Overrides and sync detaches Antigravity T3 store-skills symlink on Hosts: none', async t => {
  const home = temporaryHome(t);
  t.mock.method(console, 'log', () => {});
  assert.equal(runCli(home, ['install', '--hosts', 'antigravity', '--allow', 'one/m,two/m', '--fallback', 'two/m']).status, 0);

  // Add Project Overrides to policy.md, then change global preset via interactive wizard
  const policyPath = path.join(home, storeDir, 'cache/policy.md');
  fs.writeFileSync(policyPath, read(policyPath) + '\n## Project Overrides\n\n- my-repo: preset=quality-first\n', 'utf8');
  const stdin = new PassThrough();
  stdin.isTTY = true;
  stdin.isRaw = false;
  stdin.setRawMode = value => { stdin.isRaw = value; };
  const stdout = new PassThrough();
  stdout.isTTY = true;
  stdout.columns = 100;
  stdout.rows = 30;
  const pending = runConfig({ targetHome: home, interactive: true, stdin, stdout });
  // Step 1/4 Hosts -> Enter, Step 2/4 Preset (lead -> Down twice -> token-saver) -> Enter (no T3 cache so skips 3/4 & 4/4)
  for (const key of ['\r', '\x1b[B', '\x1b[B', '\r']) {
    await new Promise(resolve => setTimeout(resolve, 10));
    stdin.write(key);
  }
  await pending;
  const updatedPolicy = read(policyPath);
  assert.match(updatedPolicy, /- Preset: token-saver/);
  assert.match(updatedPolicy, /## Project Overrides/);
  assert.match(updatedPolicy, /- my-repo: preset=quality-first/);
  assert.match(updatedPolicy, /^- Allow: one\/m, two\/m$/m);
  assert.match(updatedPolicy, /^- Fallback: two\/m$/m);

  // T3 provider config/skills linked directly to shared storeSkills must be unlinked when paused via sync
  const t3Config = path.join(home, '.t3/userdata/providers/antigravity/linked-inst/config');
  fs.mkdirSync(t3Config, { recursive: true });
  const t3SkillsLink = path.join(t3Config, 'skills');
  fs.symlinkSync(path.join(home, storeDir, 'skills'), t3SkillsLink, process.platform === 'win32' ? 'junction' : 'dir');
  fs.writeFileSync(policyPath, updatedPolicy.replace(/- Hosts: .*/, '- Hosts: none'), 'utf8');
  const paused = runCli(home, ['sync']);
  assert.equal(paused.status, 0, paused.stderr);
  assert.equal(fs.existsSync(t3SkillsLink), false);
});

test('installed backend CLI executes verify subcommand for owned-file scope and test changes', t => {
  const home = temporaryHome(t);
  assert.equal(runCli(home, ['install', '--hosts', 'antigravity']).status, 0);
  const backendCli = path.join(home, storeDir, 'cli/bin/cli.mjs');

  const repo = path.join(home, 'sample-repo');
  fs.mkdirSync(repo, { recursive: true });
  const git = args => {
    const res = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr);
  };
  git(['init']);
  git(['config', 'user.email', 'test@example.com']);
  git(['config', 'user.name', 'Test User']);
  fixture(path.join(repo, 'src/app.mjs'), 'export const x = 1;\n');
  fixture(path.join(repo, 'tests/app.test.mjs'), 'import assert from "node:assert/strict";\nimport test from "node:test";\ntest("ok", () => { assert.equal(1, 1); });\n');
  git(['add', '.']);
  git(['commit', '-m', 'init']);

  // Valid edit within owned files -> PASS (exit 0)
  fs.writeFileSync(path.join(repo, 'src/app.mjs'), 'export const x = 2;\n', 'utf8');
  const passRes = spawnSync(process.execPath, [backendCli, 'verify', '--repo', repo, '--base', 'HEAD', '--owned', 'src/app.mjs', '--json'], {
    cwd: home,
    encoding: 'utf8',
    timeout: 10_000,
  });
  assert.equal(passRes.status, 0, passRes.stderr);
  const passJson = JSON.parse(passRes.stdout);
  assert.equal(passJson.ok, true);
  assert.deepEqual(passJson.changedFiles, ['src/app.mjs']);
  assert.deepEqual(passJson.changedTestFiles, []);

  // Out-of-scope edit + deleted test file -> FAIL (exit 1)
  fs.rmSync(path.join(repo, 'tests/app.test.mjs'));
  const failRes = spawnSync(process.execPath, [backendCli, 'verify', '--repo', repo, '--base', 'HEAD', '--owned', 'src/app.mjs', '--json'], {
    cwd: home,
    encoding: 'utf8',
    timeout: 10_000,
  });
  assert.equal(failRes.status, 1);
  const failJson = JSON.parse(failRes.stdout);
  assert.equal(failJson.ok, false);
  assert.deepEqual(failJson.outOfScope, ['tests/app.test.mjs']);
  assert.deepEqual(failJson.deletedTestFiles, ['tests/app.test.mjs']);
  assert.deepEqual(failJson.changedTestFiles, ['tests/app.test.mjs']);
});

test('uninstall preflights all hosts before removing any host rules, skills, or store directories', t => {
  const home = temporaryHome(t);
  assert.equal(runCli(home, ['install', '--hosts', 'antigravity,claude']).status, 0);

  const geminiMd = path.join(home, '.gemini/GEMINI.md');
  const geminiSkill = path.join(home, '.gemini/config/skills', orchestrator.skillName, 'SKILL.md');
  const claudeMd = path.join(home, '.claude/CLAUDE.md');
  const beforeGemini = read(geminiMd);

  // Corrupt Claude end marker
  fs.writeFileSync(claudeMd, read(claudeMd).replace(orchestrator.endMarker, ''), 'utf8');

  const failed = runCli(home, ['uninstall']);
  assert.notEqual(failed.status, 0);
  assert.match(failed.stderr, /CLAUDE\.md/);
  // Gemini rule, Gemini skill, and shared store must remain intact
  assert.equal(read(geminiMd), beforeGemini);
  assert.equal(fs.existsSync(geminiSkill), true);
  assert.equal(fs.existsSync(path.join(home, storeDir, 'cli/bin/cli.mjs')), true);
  assert.equal(fs.existsSync(path.join(home, storeDir, 'skills', orchestrator.skillName, 'SKILL.md')), true);
});

test('config leaves hosts untouched when policy save fails and restores policy if host update fails', async t => {
  const home = temporaryHome(t);
  t.mock.method(console, 'log', () => {});
  await runInstall({ targetHome: home, hosts: 'antigravity' });

  const policyPath = path.join(home, storeDir, 'cache/policy.md');
  const geminiMd = path.join(home, '.gemini/GEMINI.md');
  const codexMd = path.join(home, '.codex/AGENTS.md');
  const geminiSkill = path.join(home, '.gemini/config/skills', orchestrator.skillName, 'SKILL.md');
  const beforePolicy = read(policyPath);
  const beforeGemini = read(geminiMd);

  // Failure while saving policy.md must not touch any host markers or skills
  const realRename = fs.renameSync;
  let failTarget = path.resolve(policyPath);
  const renameMock = t.mock.method(fs, 'renameSync', (from, to) => {
    if (path.resolve(to) === failTarget) {
      const err = Error('EPERM: simulated read-only target');
      err.code = 'EPERM';
      throw err;
    }
    return realRename(from, to);
  });

  await assert.rejects(() => runConfig({ targetHome: home, hosts: 'codex' }), /simulated read-only target/);
  assert.equal(read(policyPath), beforePolicy);
  assert.equal(read(geminiMd), beforeGemini);
  assert.equal(fs.existsSync(geminiSkill), true);
  assert.equal(fs.existsSync(codexMd), false);

  // Failure while writing a host rule file must restore the previous policy.md
  failTarget = path.resolve(codexMd);
  await assert.rejects(() => runConfig({ targetHome: home, hosts: 'antigravity,codex' }), /simulated read-only target/);
  renameMock.mock.restore();
  assert.equal(read(policyPath), beforePolicy);
});

test('install --force preflights cache target file types before mutating the shared store', t => {
  const home = temporaryHome(t);
  const badModelsPath = path.join(home, storeDir, 'cache/models.md');
  fs.mkdirSync(badModelsPath, { recursive: true });

  const failed = runCli(home, ['install', '--force', '--hosts', 'antigravity']);
  assert.notEqual(failed.status, 0);
  assert.match(failed.stderr, /Unexpected file type.*models\.md/);
  assert.equal(fs.existsSync(path.join(home, storeDir, 'cli')), false);
  assert.equal(fs.existsSync(path.join(home, storeDir, 'skills')), false);
  assert.equal(fs.existsSync(path.join(home, '.gemini/GEMINI.md')), false);
});

test('config --repo creates, merges, resolves, dry-runs, supports bare project names, unsets overrides, and rejects invalid flag combinations', t => {
  const home = temporaryHome(t);
  const policyPath = path.join(home, storeDir, 'cache/policy.md');

  // Invalid flag combinations must exit 1 with Usage help before mutating anything
  for (const badArgs of [
    ['config', '--repo', '.'],
    ['config', '--repo', '.', '--dry-run'],
    ['config', '--repo', '   ', '--preset', 'balanced'],
    ['config', '--repo', '.', '--hosts', 'codex'],
    ['config', '--repo', '.', '--hosts', 'codex', '--preset', 'balanced'],
    ['config', '--repo', '.', '--interactive', '--preset', 'balanced'],
    ['config', '--repo', '.', '--yes', '--preset', 'balanced'],
    ['config', '--repo', '.', '--skip-t3-sync', '--preset', 'balanced'],
    ['config', '--unset'],
    ['config', '--repo', '.', '--unset', '--preset', 'balanced'],
    ['config', '--repo', '.', '--unset', '--prefer', 'codex/*'],
    ['config', '--show', '--repo', '.', '--unset'],
  ]) {
    const res = runCli(home, badArgs);
    assert.equal(res.status, 1, `Expected status 1 for ${badArgs.join(' ')}`);
    assert.match(res.stderr, /Usage:/);
  }
  assert.deepEqual(fs.readdirSync(home), []);

  // --unset when policy.md does not exist is a clean no-op
  const unsetBeforeInstall = runCli(home, ['config', '--repo', 'missing-app', '--unset']);
  assert.equal(unsetBeforeInstall.status, 0, unsetBeforeInstall.stderr);
  assert.match(unsetBeforeInstall.stdout, /No policy\.md found/);
  assert.equal(fs.existsSync(policyPath), false);

  assert.equal(runCli(home, ['install', '--hosts', 'antigravity']).status, 0);
  const backendCli = path.join(home, storeDir, 'cli/bin/cli.mjs');
  const runWithGit = (cliPath, args) => spawnSync(process.execPath, [cliPath, ...args, '--target-home', home], {
    cwd: home,
    encoding: 'utf8',
    timeout: 10_000,
    env: {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
    },
  });

  // Set up a real Git repository with a nested subdirectory and junction alias
  const repoDir = path.join(home, 'projects/payments-service');
  const nestedDir = path.join(repoDir, 'packages/core');
  fs.mkdirSync(nestedDir, { recursive: true });
  assert.equal(spawnSync('git', ['init', '-q', repoDir], { encoding: 'utf8' }).status, 0);

  // Create path override from nested directory (resolves Git toplevel)
  const created = runWithGit(backendCli, [
    'config', '--repo', nestedDir,
    '--preset', 'quality-first',
    '--prefer', 'codex/*,claude/*',
  ]);
  assert.equal(created.status, 0, created.stderr);
  assert.match(created.stdout, /Updated project override for .*payments-service in /);
  assert.match(read(policyPath), /## Project Overrides/);
  assert.match(read(policyPath), /preset=quality-first, prefer=codex\/\*\|claude\/\*/);

  // Merge additional fields onto existing path override via junction alias
  const aliasDir = path.join(home, 'payments-link');
  fs.symlinkSync(repoDir, aliasDir, process.platform === 'win32' ? 'junction' : 'dir');
  const merged = runWithGit(backendCli, [
    'config', '--repo', aliasDir,
    '--tight-quota', 'antigravity/claude-*',
    '--avoid', 'codex/mini',
  ]);
  assert.equal(merged.status, 0, merged.stderr);
  assert.match(read(policyPath), /preset=quality-first, prefer=codex\/\*\|claude\/\*, tight-quota=antigravity\/claude-\*, avoid=codex\/mini/);

  // Resolve effective policy via --show --repo (while global --show stays lead)
  const globalShown = runWithGit(backendCli, ['config', '--show']);
  assert.equal(globalShown.status, 0);
  assert.match(globalShown.stdout, /^- Preset: lead$/m);

  const repoShown = runWithGit(backendCli, ['config', '--show', '--repo', nestedDir]);
  assert.equal(repoShown.status, 0, repoShown.stderr);
  assert.match(repoShown.stdout, /^- Preset: quality-first$/m);
  assert.match(repoShown.stdout, /^- Prefer: codex\/\*, claude\/\*$/m);
  assert.match(repoShown.stdout, /^- Tight-Quota: antigravity\/claude-\*$/m);
  assert.match(repoShown.stdout, /^- Avoid: codex\/mini$/m);

  // --dry-run previews override write without mutating policy.md
  const savedBeforeDry = read(policyPath);
  const drySet = runCli(home, ['config', '--repo', 'bare-service', '--preset', 'token-saver', '--dry-run']);
  assert.equal(drySet.status, 0, drySet.stderr);
  assert.match(drySet.stdout, /Would write .*policy\.md/);
  assert.match(drySet.stdout, /Would update project override for bare-service in /);
  assert.equal(read(policyPath), savedBeforeDry);

  // Bare project name stays a basename override even when a matching directory exists in cwd
  const localDir = path.join(home, 'bare-service');
  fs.mkdirSync(localDir, { recursive: true });
  const bareSet = runCli(home, ['config', '--repo', 'bare-service', '--preset', 'token-saver', '--avoid', 'claude/*']);
  assert.equal(bareSet.status, 0, bareSet.stderr);
  assert.match(read(policyPath), /^- bare-service: preset=token-saver, avoid=claude\/\*$/m);
  const bareShown = runCli(home, ['config', '--show', '--repo', path.join(home, 'workspace/bare-service')]);
  assert.equal(bareShown.status, 0, bareShown.stderr);
  assert.match(bareShown.stdout, /^- Preset: token-saver$/m);
  assert.match(bareShown.stdout, /^- Avoid: claude\/\*$/m);

  // Operator notes and extra sections in policy.md survive config --repo writes and --unset
  fs.appendFileSync(policyPath, '\n### Notes\n- operator memo\n', 'utf8');
  assert.equal(runCli(home, ['config', '--repo', 'bare-service', '--prefer', 'codex/*']).status, 0);
  assert.match(read(policyPath), /### Notes\n- operator memo/);

  // --unset on non-existent project leaves policy untouched
  const beforeMissUnset = read(policyPath);
  const missUnset = runCli(home, ['config', '--repo', 'nonexistent-service', '--unset']);
  assert.equal(missUnset.status, 0, missUnset.stderr);
  assert.match(missUnset.stdout, /No project override found for nonexistent-service/);
  assert.equal(read(policyPath), beforeMissUnset);

  // --unset --dry-run previews removal without mutating policy.md
  const dryUnset = runCli(home, ['config', '--repo', 'bare-service', '--unset', '--dry-run']);
  assert.equal(dryUnset.status, 0, dryUnset.stderr);
  assert.match(dryUnset.stdout, /Would remove project override bare-service from /);
  assert.equal(read(policyPath), beforeMissUnset);

  // Remove bare-service entry; path entry remains
  const removedBare = runCli(home, ['config', '--repo', 'bare-service', '--unset']);
  assert.equal(removedBare.status, 0, removedBare.stderr);
  assert.match(removedBare.stdout, /Removed project override bare-service from /);
  assert.doesNotMatch(read(policyPath), /bare-service/);
  assert.match(read(policyPath), /## Project Overrides/);

  // Removing the last project override entry (via alias/nested path) omits ## Project Overrides section while keeping Notes
  const removedLast = runWithGit(backendCli, ['config', '--repo', aliasDir, '--unset']);
  assert.equal(removedLast.status, 0, removedLast.stderr);
  assert.match(removedLast.stdout, /Removed project override .*payments-service from /);
  assert.doesNotMatch(read(policyPath), /## Project Overrides/);
  assert.match(read(policyPath), /### Notes\n- operator memo/);
});

test('installed backend CLI verify --strict fails on test warnings while default mode passes', t => {
  const home = temporaryHome(t);
  assert.equal(runCli(home, ['install', '--hosts', 'antigravity']).status, 0);
  const backendCli = path.join(home, storeDir, 'cli/bin/cli.mjs');

  // --strict is rejected on non-verify subcommands
  const badStrict = runCli(home, ['install', '--strict']);
  assert.equal(badStrict.status, 1);
  assert.match(badStrict.stderr, /Usage:/);

  const repo = path.join(home, 'strict-repo');
  fs.mkdirSync(repo, { recursive: true });
  const git = args => {
    const res = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr);
  };
  git(['init', '-q']);
  git(['config', 'user.email', 'test@example.com']);
  git(['config', 'user.name', 'Test User']);
  fixture(path.join(repo, 'tests/feature.test.mjs'), 'import test from "node:test";\ntest("base", () => {});\n');
  git(['add', '.']);
  git(['commit', '-qm', 'init']);

  // Add a skipped test inside owned scope (split token so verify --strict on this file sees no false positive)
  fs.appendFileSync(path.join(repo, 'tests/feature.test.mjs'), 'test.' + 'skip("skipped check", () => {});\n', 'utf8');

  // Default verify passes (exit 0) while surfacing warning
  const defaultRes = spawnSync(process.execPath, [
    backendCli, 'verify', '--repo', repo, '--base', 'HEAD', '--owned', 'tests/', '--json',
  ], { cwd: home, encoding: 'utf8', timeout: 10_000 });
  assert.equal(defaultRes.status, 0, defaultRes.stderr);
  const defaultJson = JSON.parse(defaultRes.stdout);
  assert.equal(defaultJson.ok, true);
  assert.equal(defaultJson.testWarnings.length, 1);
  assert.equal(defaultJson.testWarnings[0].rule, 'skip-marker');

  // verify --strict fails (exit 1) on the same warning
  const strictRes = spawnSync(process.execPath, [
    backendCli, 'verify', '--repo', repo, '--base', 'HEAD', '--owned', 'tests/', '--strict',
  ], { cwd: home, encoding: 'utf8', timeout: 10_000 });
  assert.equal(strictRes.status, 1);
  assert.match(strictRes.stdout, /^FAIL: .*1 test warnings/m);
  assert.match(strictRes.stdout, /Warning \(skip-marker\): tests\/feature\.test\.mjs:/);

  const strictJsonRes = spawnSync(process.execPath, [
    backendCli, 'verify', '--repo', repo, '--base', 'HEAD', '--owned', 'tests/', '--strict', '--json',
  ], { cwd: home, encoding: 'utf8', timeout: 10_000 });
  assert.equal(strictJsonRes.status, 1);
  const strictJson = JSON.parse(strictJsonRes.stdout);
  assert.equal(strictJson.ok, false);
  assert.equal(strictJson.testWarnings.length, 1);
});

test('doctor reports Drift check: OK on clean install and diagnoses CLI, store skill, marker, copy skill, broken symlink, and stale host drift', t => {
  const home = temporaryHome(t);
  assert.equal(runCli(home, ['install', '--hosts', 'antigravity,claude']).status, 0);

  const backendCli = path.join(home, storeDir, 'cli/bin/cli.mjs');
  const runInstalledDoctor = () => spawnSync(process.execPath, [backendCli, 'doctor', '--target-home', home], {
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

  // 1. Clean install -> Drift check: OK from both source CLI and installed backend CLI
  const cleanDoc = runCli(home, ['doctor']);
  assert.equal(cleanDoc.status, 0, cleanDoc.stderr);
  assert.match(cleanDoc.stdout, /^CLI runtime: up to date$/m);
  assert.match(cleanDoc.stdout, /^Store skill: up to date$/m);
  assert.match(cleanDoc.stdout, /antigravity marker .* present \(up to date\)/);
  assert.match(cleanDoc.stdout, /claude marker .* present \(up to date\)/);
  assert.match(cleanDoc.stdout, /^Drift check: OK$/m);

  const selfDoc = runInstalledDoctor();
  assert.equal(selfDoc.status, 0, selfDoc.stderr);
  assert.match(selfDoc.stdout, /^CLI runtime: self$/m);
  assert.match(selfDoc.stdout, /^Store skill: up to date$/m);
  assert.match(selfDoc.stdout, /^Drift check: OK$/m);

  // 2. Drifted CLI runtime (modified file + extra top-level file)
  const cliInstaller = path.join(home, storeDir, 'cli/src/installer.mjs');
  fs.appendFileSync(cliInstaller, '\n// drifted\n', 'utf8');
  fixture(path.join(home, storeDir, 'cli/extra-top.txt'), 'stale\n');
  const cliDriftDoc = runCli(home, ['doctor']);
  assert.equal(cliDriftDoc.status, 0);
  assert.match(cliDriftDoc.stdout, /CLI runtime: drifted \(.*modified src\/installer\.mjs.*extra extra-top\.txt\)/);
  assert.match(cliDriftDoc.stdout, /^Drift check: 1 issue\(s\) detected$/m);
  assert.equal(runCli(home, ['install', '--hosts', 'antigravity,claude']).status, 0);

  // 3. Drifted store skill
  const storeSkillMd = path.join(home, storeDir, 'skills', orchestrator.skillName, 'SKILL.md');
  fs.appendFileSync(storeSkillMd, '\n<!-- local drift -->\n', 'utf8');
  const storeSkillDriftDoc = runCli(home, ['doctor']);
  assert.equal(storeSkillDriftDoc.status, 0);
  assert.match(storeSkillDriftDoc.stdout, /Store skill: drifted \(modified SKILL\.md\)/);
  assert.match(storeSkillDriftDoc.stdout, /^Drift check: 1 issue\(s\) detected$/m);
  assert.equal(runCli(home, ['install', '--hosts', 'antigravity,claude']).status, 0);

  // 4. Extra trailing blank lines outside marker block are NOT drift, while edits inside marker ARE drift
  const geminiMd = path.join(home, '.gemini/GEMINI.md');
  fs.appendFileSync(geminiMd, '\n\n', 'utf8');
  const trailingBlankDoc = runCli(home, ['doctor']);
  assert.equal(trailingBlankDoc.status, 0);
  assert.match(trailingBlankDoc.stdout, /antigravity marker .* present \(up to date\)/);
  assert.match(trailingBlankDoc.stdout, /^Drift check: OK$/m);

  fs.writeFileSync(geminiMd, read(geminiMd).replace('Role Boundary', 'Modified Boundary'), 'utf8');
  const markerDriftDoc = runCli(home, ['doctor']);
  assert.equal(markerDriftDoc.status, 0);
  assert.match(markerDriftDoc.stdout, /antigravity marker .* present \(drifted — run "t3-lite-orch install" to update\)/);
  assert.match(markerDriftDoc.stdout, /^Drift check: 1 issue\(s\) detected$/m);

  // Unreadable rule path (directory at GEMINI.md -> EISDIR) reports marker ERROR and continues diagnostics with exit 0
  fs.rmSync(geminiMd, { force: true });
  fs.mkdirSync(geminiMd);
  const eisdirDoc = runCli(home, ['doctor']);
  assert.equal(eisdirDoc.status, 0, eisdirDoc.stderr);
  assert.match(eisdirDoc.stdout, /antigravity marker ERROR:.*GEMINI\.md/);
  assert.match(eisdirDoc.stdout, /claude marker .* present \(up to date\)/);
  assert.match(eisdirDoc.stdout, /^Drift check: 1 issue\(s\) detected$/m);
  fs.rmSync(geminiMd, { recursive: true, force: true });

  // Symlinked host rule parent reports marker ERROR (matching sync/install symlink guard)
  const linkedGeminiParent = path.join(home, 'linked-gemini-dir');
  fs.cpSync(path.join(home, '.gemini'), linkedGeminiParent, { recursive: true });
  fixture(path.join(linkedGeminiParent, 'GEMINI.md'), read(path.join(root, orchestrator.ruleBlockTemplate)));
  fs.rmSync(path.join(home, '.gemini'), { recursive: true, force: true });
  fs.symlinkSync(linkedGeminiParent, path.join(home, '.gemini'), process.platform === 'win32' ? 'junction' : 'dir');
  const linkedMarkerDoc = runCli(home, ['doctor']);
  assert.equal(linkedMarkerDoc.status, 0, linkedMarkerDoc.stderr);
  assert.match(linkedMarkerDoc.stdout, /antigravity marker ERROR:.*Unexpected symlink/);
  fs.rmSync(path.join(home, '.gemini'), { force: true });
  assert.equal(runCli(home, ['install', '--hosts', 'antigravity,claude']).status, 0);

  // 5. Synced copy vs drifted copy skill
  const claudeSkillDir = path.join(home, '.claude/skills', orchestrator.skillName);
  fs.rmSync(claudeSkillDir, { recursive: true, force: true });
  fs.cpSync(path.join(root, orchestrator.skillTemplateDir), claudeSkillDir, { recursive: true });
  const syncedCopyDoc = runCli(home, ['doctor']);
  assert.equal(syncedCopyDoc.status, 0);
  assert.match(syncedCopyDoc.stdout, /\.claude[\\/]skills[\\/]t3-autonomous-orchestrator[\\/]SKILL\.md present \(synced copy\)/);
  assert.match(syncedCopyDoc.stdout, /^Drift check: OK$/m);

  fs.appendFileSync(path.join(claudeSkillDir, 'SKILL.md'), '\ndrifted copy\n', 'utf8');
  const driftedCopyDoc = runCli(home, ['doctor']);
  assert.equal(driftedCopyDoc.status, 0);
  assert.match(driftedCopyDoc.stdout, /\.claude[\\/]skills[\\/]t3-autonomous-orchestrator[\\/]SKILL\.md present \(drifted copy: modified SKILL\.md\)/);
  assert.match(driftedCopyDoc.stdout, /^Drift check: 1 issue\(s\) detected$/m);

  // 6. Broken skill symlink (junction pointing to deleted target) & unexpected symlink
  fs.rmSync(claudeSkillDir, { recursive: true, force: true });
  const deletedTarget = path.join(home, 'deleted-skill-target');
  fs.mkdirSync(deletedTarget, { recursive: true });
  fs.symlinkSync(deletedTarget, claudeSkillDir, process.platform === 'win32' ? 'junction' : 'dir');
  fs.rmSync(deletedTarget, { recursive: true, force: true });

  const brokenLinkDoc = runCli(home, ['doctor']);
  assert.equal(brokenLinkDoc.status, 0);
  assert.match(brokenLinkDoc.stdout, /\.claude[\\/]skills[\\/]t3-autonomous-orchestrator[\\/]SKILL\.md missing \(broken symlink: /);
  assert.match(brokenLinkDoc.stdout, /^Drift check: 1 issue\(s\) detected$/m);

  // Unexpected symlink pointing to an existing unrelated directory (reports missing without SKILL.md, present with SKILL.md)
  fs.rmSync(claudeSkillDir, { force: true });
  const otherTarget = path.join(home, 'other-skill-target');
  fs.mkdirSync(otherTarget, { recursive: true });
  fs.symlinkSync(otherTarget, claudeSkillDir, process.platform === 'win32' ? 'junction' : 'dir');
  const unexpectedLinkDoc = runCli(home, ['doctor']);
  assert.equal(unexpectedLinkDoc.status, 0);
  assert.match(unexpectedLinkDoc.stdout, /\.claude[\\/]skills[\\/]t3-autonomous-orchestrator[\\/]SKILL\.md missing \(unexpected symlink: /);
  assert.match(unexpectedLinkDoc.stdout, /^Drift check: 1 issue\(s\) detected$/m);

  fixture(path.join(otherTarget, 'SKILL.md'), '# unrelated\n');
  const unexpectedWithMdDoc = runCli(home, ['doctor']);
  assert.equal(unexpectedWithMdDoc.status, 0);
  assert.match(unexpectedWithMdDoc.stdout, /\.claude[\\/]skills[\\/]t3-autonomous-orchestrator[\\/]SKILL\.md present \(unexpected symlink: /);
  assert.match(unexpectedWithMdDoc.stdout, /^Drift check: 1 issue\(s\) detected$/m);

  // Unexpected regular file at skill path
  fs.rmSync(claudeSkillDir, { force: true });
  fixture(claudeSkillDir, 'plain file\n');
  const unexpectedFileDoc = runCli(home, ['doctor']);
  assert.equal(unexpectedFileDoc.status, 0);
  assert.match(unexpectedFileDoc.stdout, /\.claude[\\/]skills[\\/]t3-autonomous-orchestrator[\\/]SKILL\.md missing \(unexpected file at /);
  assert.match(unexpectedFileDoc.stdout, /^Drift check: 1 issue\(s\) detected$/m);

  // Restore clean antigravity + claude
  fs.rmSync(claudeSkillDir, { force: true });
  assert.equal(runCli(home, ['sync']).status, 0);
  assert.match(runCli(home, ['doctor']).stdout, /^Drift check: OK$/m);

  // 7. Stale unselected host marker & skill (including broken symlink on unselected codex)
  const codexSkillParent = path.join(home, '.agents/skills');
  const codexSkillDir = path.join(codexSkillParent, orchestrator.skillName);
  const missingCodexTarget = path.join(home, 'missing-codex-target');
  fs.mkdirSync(codexSkillParent, { recursive: true });
  fs.mkdirSync(missingCodexTarget, { recursive: true });
  fs.symlinkSync(missingCodexTarget, codexSkillDir, process.platform === 'win32' ? 'junction' : 'dir');
  fs.rmSync(missingCodexTarget, { recursive: true, force: true });

  const policyPath = path.join(home, storeDir, 'cache/policy.md');
  fs.writeFileSync(policyPath, read(policyPath).replace(/- Hosts: .*/, '- Hosts: antigravity'), 'utf8');

  const staleDoc = runCli(home, ['doctor']);
  assert.equal(staleDoc.status, 0);
  assert.match(staleDoc.stdout, /Stale claude marker \(.*CLAUDE\.md\) — run "t3-lite-orch sync" to clean up/);
  assert.match(staleDoc.stdout, /Stale claude skill \(.*\.claude[\\/]skills[\\/]t3-autonomous-orchestrator\) — run "t3-lite-orch sync" to clean up/);
  assert.match(staleDoc.stdout, /Stale codex skill \(.*\.agents[\\/]skills[\\/]t3-autonomous-orchestrator, broken symlink\) — run "t3-lite-orch sync" to clean up/);
  assert.match(staleDoc.stdout, /^Drift check: 3 issue\(s\) detected$/m);

  // Running sync cleans up all stale unselected host markers & skills (including broken symlinks)
  assert.equal(runCli(home, ['sync']).status, 0);
  const afterSyncDoc = runCli(home, ['doctor']);
  assert.equal(afterSyncDoc.status, 0);
  assert.match(afterSyncDoc.stdout, /^Drift check: OK$/m);

  // 8. Symlinked ancestor directory for an active host's skills (e.g. ~/.agents -> external dir) is flagged like sync
  assert.equal(runCli(home, ['install', '--hosts', 'codex']).status, 0);
  const linkedAgentsTarget = path.join(home, 'linked-agents-dir');
  fs.cpSync(path.join(home, '.agents'), linkedAgentsTarget, { recursive: true });
  fs.rmSync(path.join(home, '.agents'), { recursive: true, force: true });
  fs.symlinkSync(linkedAgentsTarget, path.join(home, '.agents'), process.platform === 'win32' ? 'junction' : 'dir');
  const linkedAncestorDoc = runCli(home, ['doctor']);
  assert.equal(linkedAncestorDoc.status, 0);
  assert.match(linkedAncestorDoc.stdout, /\.agents[\\/]skills[\\/]t3-autonomous-orchestrator[\\/]SKILL\.md .*Unexpected symlink/);
  assert.match(linkedAncestorDoc.stdout, /^Drift check: 1 issue\(s\) detected$/m);
  fs.rmSync(path.join(home, '.agents'), { force: true });
  assert.equal(runCli(home, ['sync']).status, 0);
  assert.match(runCli(home, ['doctor']).stdout, /^Drift check: OK$/m);

  // 9. Policy missing explicit Hosts line is flagged by doctor (matching sync)
  fs.writeFileSync(policyPath, read(policyPath).replace(/^- Hosts: .*\r?\n/m, ''), 'utf8');
  const missingHostsDoc = runCli(home, ['doctor']);
  assert.equal(missingHostsDoc.status, 0);
  assert.match(missingHostsDoc.stdout, /policy\.md ERROR:.*explicit Hosts field/);
  assert.match(missingHostsDoc.stdout, /^Drift check: [1-9]\d* issue\(s\) detected$/m);
});

test('reinstall previews and upgrades legacy defaults without rewriting custom rules or project notes', t => {
  const home = temporaryHome(t);
  const file = path.join(home, storeDir, 'cache', 'policy.md');
  const legacyScope = 'Handle simple questions and edits to 1–2 files directly on main.';
  const raw = [
    '# Routing', '- Preset: balanced', '- Hosts: none', '- Scope Gate: ' + legacyScope,
    '- Gate 2 Review: Ask the maintainer.', '<!-- keep my note -->',
    '## Project Overrides', '- repo: preset=quality-first', 'Local notes',
  ].join('\r\n');
  fixture(file, raw);
  const preview = runCli(home, ['install', '--dry-run']);
  assert.equal(preview.status, 0, preview.stderr);
  assert.match(preview.stdout, /Would upgrade legacy policy defaults/);
  assert.equal(read(file), raw);
  const installed = runCli(home, ['install', '--yes']);
  assert.equal(installed.status, 0, installed.stderr);
  assert.equal(read(file), raw.replace(legacyScope, PRESETS.balanced.scopeGate));
  const again = runCli(home, ['install', '--dry-run']);
  assert.equal(again.status, 0, again.stderr);
  assert.doesNotMatch(again.stdout, /Would upgrade legacy|Would write [^\n]*policy\.md/i);
});

test('reinstall upgrades v1.0.1 quality-first defaults and preserves custom effort', t => {
  const home = temporaryHome(t);
  const file = path.join(home, storeDir, 'cache', 'policy.md');
  const scopeGate = 'Delegate multi-file work early and verify with independent review.';
  const reviewPolicy = 'Require independent T2 review for all non-trivial multi-file or behavior-changing edits.';
  const raw = ['- Preset: quality-first', '- Hosts: none', '- Scope Gate: ' + scopeGate,
    '- Effort Policy: Ask before escalating.', '- Gate 2 Review: ' + reviewPolicy].join('\n');
  fixture(file, raw);
  const installed = runCli(home, ['install', '--yes']);
  assert.equal(installed.status, 0, installed.stderr);
  const defaults = PRESETS['quality-first'];
  assert.equal(read(file), raw.replace(scopeGate, defaults.scopeGate).replace(reviewPolicy, defaults.reviewPolicy));
});

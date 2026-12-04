import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { DEFAULT_POLICY, PRESETS, VALID_HOSTS, normalizeList, normalizePolicy, parsePolicyMd, renderPolicyMd } from '../src/policy.mjs'
import { SUPPORTED_HOSTS, buildModelChoiceItems, discoverHosts, discoverT3Providers, getDefaultHosts } from '../src/t3-discovery.mjs'

function tempHome(t) {
  const home = mkdtempSync(join(tmpdir(), 't3-policy-test-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  return home
}

function provider(instanceId, fields = {}) {
  return { instanceId, displayName: instanceId, driver: instanceId, enabled: true, status: 'ready', ...fields }
}

test('normalizes lists in input order and omits empty and none values', () => {
  assert.deepEqual(normalizeList(), [])
  assert.deepEqual(normalizeList(null), [])
  assert.deepEqual(normalizeList(' a, NoNe, , b, (none), a '), ['a', 'b'])
  assert.deepEqual(normalizeList([' a ', 'b, c', 'a', '(NONE)']), ['a', 'b', 'c'])
})

test('validates presets and host IDs and deduplicates the Gemini alias', () => {
  assert.deepEqual(VALID_HOSTS, ['antigravity', 'claude', 'codex'])
  assert.deepEqual(normalizePolicy(), { preset: 'balanced', hosts: ['antigravity'], prefer: [], tightQuota: [], avoid: [] })
  assert.deepEqual(normalizePolicy({
    preset: 'token-saver', hosts: 'gemini, codex, antigravity', prefer: 'codex/*', tightQuota: null, avoid: [' none '],
  }), { preset: 'token-saver', hosts: ['antigravity', 'codex'], prefer: ['codex/*'], tightQuota: [], avoid: [] })
  assert.deepEqual(normalizePolicy({ hosts: [] }), { preset: 'balanced', hosts: [], prefer: [], tightQuota: [], avoid: [] })
  assert.deepEqual(normalizePolicy({ hosts: 'none' }), { preset: 'balanced', hosts: [], prefer: [], tightQuota: [], avoid: [] })
  for (const preset of ['', 'unknown', 'constructor', null]) {
    assert.throws(() => normalizePolicy({ preset }), /preset/i)
  }
  for (const hosts of ['codex, other', 'other', null]) {
    assert.throws(() => normalizePolicy({ hosts }), /host/i)
  }
})

test('renders deterministic policy markdown and parses edits with LF or CRLF', () => {
  assert.deepEqual(Object.keys(PRESETS), ['balanced', 'token-saver', 'quality-first'])
  for (const [id, preset] of Object.entries(PRESETS)) {
    assert.equal(preset.id, id)
    assert.ok(preset.label && preset.description)
    const policy = { preset: id, hosts: ['claude', 'codex'], prefer: ['codex/*'], tightQuota: ['claude/model'], avoid: [] }
    const markdown = renderPolicyMd(policy)
    assert.ok(markdown.startsWith('# Orchestrator Routing Policy\n'))
    assert.ok(markdown.includes('t3-lite-orch config'))
    assert.ok(markdown.endsWith('\n'))
    for (const bullet of [
      '- Preset: ' + id,
      '- Scope Gate: ' + preset.scopeGate,
      '- Effort Policy: ' + preset.effortPolicy,
      '- Gate 2 Review: ' + preset.reviewPolicy,
      '- Hosts: claude, codex',
      '- Prefer: codex/*',
      '- Tight-Quota: claude/model',
      '- Avoid: none',
    ]) assert.ok(markdown.split('\n').includes(bullet), bullet)
    assert.deepEqual(parsePolicyMd(markdown), policy)
    assert.deepEqual(parsePolicyMd('Notes\r\n' + markdown.replaceAll('\n', '  \r\n  ') + 'More notes'), policy)
    assert.equal(renderPolicyMd(parsePolicyMd(markdown)), markdown)
  }
  assert.deepEqual(parsePolicyMd('Notes\n  - Hosts : gemini\n'), DEFAULT_POLICY)
  const customMd = renderPolicyMd({
    preset: 'balanced',
    hosts: ['antigravity'],
    reviewPolicy: 'Require independent review for every change.',
  })
  assert.match(customMd, /- Gate 2 Review: Require independent review for every change\./)
  assert.deepEqual(parsePolicyMd(customMd), {
    preset: 'balanced',
    hosts: ['antigravity'],
    prefer: [],
    tightQuota: [],
    avoid: [],
    reviewPolicy: 'Require independent review for every change.',
  })
  const pausedMd = renderPolicyMd({ preset: 'balanced', hosts: [] })
  assert.match(pausedMd, /- Hosts: none/)
  assert.deepEqual(parsePolicyMd(pausedMd), { preset: 'balanced', hosts: [], prefer: [], tightQuota: [], avoid: [] })
  for (const line of ['- Preset:', '- Preset: other', '- Hosts: other']) {
    assert.throws(() => parsePolicyMd(line))
  }
})

test('discovers active providers and projects only routing fields from JSON caches', (t) => {
  const home = tempHome(t)
  assert.deepEqual(discoverT3Providers(home), [])
  const cache = join(home, '.t3', 'caches')
  mkdirSync(cache, { recursive: true })
  const write = (name, data) => writeFileSync(join(cache, name), JSON.stringify(data))
  write('first.json', provider('z', {
    models: [{ slug: 'model', name: 'Model' }, { slug: 'model', name: 'Duplicate' }, { slug: 'other' }, { name: 'No slug' }, null],
    usageLimits: { windows: [] },
    internal: 'ignored',
  }))
  write('last.json', provider('a'))
  write('not-ready.json', provider('pending', { status: 'pending' }))
  write('disabled.json', provider('disabled', { enabled: false }))
  write('wrong-type.json', provider('wrong-type', { enabled: 'true' }))
  write('unrelated.json', { enabled: true, status: 'ready' })
  write('ignored.txt', provider('ignored'))
  writeFileSync(join(cache, 'broken.json'), '{')
  mkdirSync(join(cache, 'directory.json'))
  assert.deepEqual(discoverT3Providers(home), [
    { ...provider('a'), models: [], hasUsageLimits: false },
    { ...provider('z'), models: [{ slug: 'model', name: 'Model' }, { slug: 'other', name: 'other' }], hasUsageLimits: true },
  ])
  assert.deepEqual(discoverT3Providers(home, { includeInactive: true }).map(p => p.instanceId), [
    'a', 'disabled', 'pending', 'wrong-type', 'z',
  ])
})

test('skips a JSON cache symlink pointing outside the cache', (t) => {
  const home = tempHome(t)
  const cache = join(home, '.t3', 'caches')
  mkdirSync(cache, { recursive: true })
  const target = join(home, 'outside.json')
  writeFileSync(target, JSON.stringify(provider('external')))
  try {
    symlinkSync(target, join(cache, 'linked.json'), 'file')
  } catch (error) {
    if (error.code === 'EPERM' || error.code === 'EACCES') {
      t.skip('This account cannot create file symlinks')
      return
    }
    throw error
  }
  assert.deepEqual(discoverT3Providers(home), [])
})

test('does not follow a linked cache directory', (t) => {
  const home = tempHome(t)
  mkdirSync(join(home, '.t3'))
  const target = join(home, 'outside')
  mkdirSync(target)
  writeFileSync(join(target, 'external.json'), JSON.stringify(provider('external')))
  symlinkSync(target, join(home, '.t3', 'caches'), 'junction')
  assert.deepEqual(discoverT3Providers(home), [])
})

test('lists unique wildcard and model choices for active providers only', () => {
  const entry = provider('codex', {
    displayName: 'Codex',
    models: [{ slug: 'first', name: 'First' }, { slug: 'second' }, { slug: 'first', name: 'Duplicate' }],
  })
  assert.deepEqual(buildModelChoiceItems([provider('inactive', { enabled: false }), entry, entry]), [
    { value: 'codex/*', label: 'Codex (all models)', detail: 'codex/*' },
    { value: 'codex/first', label: '  First', detail: 'codex/first' },
    { value: 'codex/second', label: '  second', detail: 'codex/second' },
  ])
})

test('detects host directories and active provider IDs or drivers', (t) => {
  const home = tempHome(t)
  assert.deepEqual(SUPPORTED_HOSTS.map(({ id, ruleRelPath, skillParentRelPath }) => [id, ruleRelPath, skillParentRelPath]), [
    ['antigravity', '.gemini/GEMINI.md', '.gemini/config/skills'],
    ['claude', '.claude/CLAUDE.md', '.claude/skills'],
    ['codex', '.codex/AGENTS.md', '.agents/skills'],
  ])
  assert.deepEqual(discoverHosts(home), SUPPORTED_HOSTS.map(host => ({ ...host, detected: false })))
  assert.deepEqual(getDefaultHosts(home), ['antigravity'])
  assert.deepEqual(getDefaultHosts(home, [
    provider('custom', { driver: 'antigravity' }), provider('TEAM-Claude', { driver: '' }),
    provider('codex_secondary', { driver: '' }),
  ]), ['antigravity', 'claude', 'codex'])
  assert.deepEqual(getDefaultHosts(home, [
    provider('antigravity', { enabled: false }), provider('external', { driver: 'claudeAgent' }),
    provider('external2', { driver: 'codex', status: 'pending' }),
  ]), ['claude'])
  mkdirSync(join(home, '.agents'))
  assert.deepEqual(getDefaultHosts(home), ['codex'])
  mkdirSync(join(home, '.claude'))
  mkdirSync(join(home, '.t3', 'userdata', 'providers', 'antigravity'), { recursive: true })
  assert.deepEqual(getDefaultHosts(home), ['antigravity', 'claude', 'codex'])
})

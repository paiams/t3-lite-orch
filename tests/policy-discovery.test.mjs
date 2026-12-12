import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { DEFAULT_POLICY, PRESETS, VALID_HOSTS, normalizeHosts, normalizeList, normalizePolicy, parsePolicyMd, projectKey, removeProjectOverride, renderPolicyMd, resolvePolicyForProject, setProjectOverride, updatePolicyProjectOverridesMd, upgradeLegacyPolicyMd } from '../src/policy.mjs'
import { SUPPORTED_HOSTS, buildModelChoiceItems, discoverHosts, discoverT3Providers, getDefaultHosts } from '../src/t3-discovery.mjs'

function tempHome(t) {
  const home = mkdtempSync(join(tmpdir(), 't3-policy-test-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  return home
}

function provider(instanceId, fields = {}) {
  return { instanceId, displayName: instanceId, driver: instanceId, enabled: true, status: 'ready', ...fields }
}

test('round trips sorted project overrides including POSIX paths with colons and preserves legacy policies', () => {
  for (const sep of [',', ', ']) {
    assert.throws(() => parsePolicyMd('## Project Overrides\n- repo: prefer=a' + sep + '=x'), /override/i)
  }
  for (const bad of [
    '- repo: prefer=codex/*, quality-first',
    '- repo: quality-first',
    '- repo: prefer=codex/*, ',
    '- repo: prefer=a, b',
  ]) {
    assert.throws(() => parsePolicyMd('## Project Overrides\n' + bad), /override/i)
  }
  assert.throws(() => parsePolicyMd('## Project Overrides\n-   : preset=balanced'), /empty project/i);
  const legacy = renderPolicyMd(DEFAULT_POLICY)
  assert.equal(renderPolicyMd({ projects: {} }), legacy)
  assert.deepEqual(parsePolicyMd(legacy + '\n## Project Overrides\n'), DEFAULT_POLICY)
  const policy = parsePolicyMd(legacy + '\n## Project Overrides\n\n' +
    '- repo: prefer=a|b|c;d, preset=quality-first\n' +
    '- C:\\work\\: tight-quota=x;y, avoid=none\n' +
    '- /tmp/team:service/repo: preset=token-saver, prefer=codex/*\n')
  assert.deepEqual(policy.projects, {
    repo: { preset: 'quality-first', prefer: ['a', 'b', 'c', 'd'] },
    'C:/work': { tightQuota: ['x', 'y'], avoid: [] },
    '/tmp/team:service/repo': { preset: 'token-saver', prefer: ['codex/*'] },
  })
  const canonical = legacy + '\n## Project Overrides\n\n' +
    '- /tmp/team:service/repo: preset=token-saver, prefer=codex/*\n' +
    '- C:/work: tight-quota=x|y, avoid=none\n' +
    '- repo: preset=quality-first, prefer=a|b|c|d\n'
  assert.equal(renderPolicyMd(policy), canonical)
  assert.equal(renderPolicyMd(parsePolicyMd(canonical)), canonical)
  // Case-insensitive override keys and ### heading terminating Project Overrides section
  const mixed = parsePolicyMd(legacy + '\n## Project Overrides\n\n' +
    '- app: Preset=token-saver, Tight-Quota=claude/*, Prefer=codex/*, Avoid=none\n' +
    '### Notes\n- not-a-project: preset=balanced\n')
  assert.deepEqual(mixed.projects, {
    app: { preset: 'token-saver', tightQuota: ['claude/*'], prefer: ['codex/*'], avoid: [] },
  })
  for (const fields of ['prefer=a, unknown=x', 'preset=constructor']) {
    assert.throws(() => parsePolicyMd('## Project Overrides\n- repo: ' + fields), /project/i)
  }
})

test('resolves exact paths and basenames without ancestor bleed or unintended POSIX case folding', () => {
  const custom = { scopeGate: 'custom scope', effortPolicy: 'custom effort', reviewPolicy: 'custom review' }
  const policy = { ...custom, projects: {
    '/tmp/Work': { prefer: 'upper' },
    'C:/Work/repo/': { preset: 'quality-first' },
    repo: { preset: 'lead', avoid: 'fallback' },
  } }
  // Windows path matches exact path case-insensitively and resets preset-level custom rules
  assert.deepEqual(resolvePolicyForProject(policy, 'C:\\work\\repo'), { ...DEFAULT_POLICY, preset: 'quality-first' })
  // Subdirectory or independent sibling checkout under an override path must NOT inherit ancestor path override
  assert.deepEqual(resolvePolicyForProject(policy, '/tmp/Work/independent-repo', { caseInsensitive: false }), { ...DEFAULT_POLICY, ...custom })
  // POSIX paths are case-sensitive when caseInsensitive is false
  assert.deepEqual(resolvePolicyForProject(policy, '/tmp/Work', { caseInsensitive: false }), { ...DEFAULT_POLICY, ...custom, prefer: ['upper'] })
  assert.deepEqual(resolvePolicyForProject(policy, '/tmp/work', { caseInsensitive: false }), { ...DEFAULT_POLICY, ...custom })
  // Basename exact match with explicit preset resets custom global rules even when preset matches global name
  assert.deepEqual(resolvePolicyForProject(policy, '/home/dev/repo', { caseInsensitive: false }), { ...DEFAULT_POLICY, avoid: ['fallback'] })
  assert.deepEqual(resolvePolicyForProject(policy, '/home/dev/REPO', { caseInsensitive: false }), { ...DEFAULT_POLICY, ...custom })
  assert.deepEqual(resolvePolicyForProject(policy, '/home/dev/REPO', { caseInsensitive: true }), { ...DEFAULT_POLICY, avoid: ['fallback'] })
  assert.deepEqual(resolvePolicyForProject(policy, ''), normalizePolicy(policy))
  assert.deepEqual(resolvePolicyForProject(DEFAULT_POLICY, '/'), DEFAULT_POLICY)
})

test('normalizes lists in input order and omits empty and none values', () => {
  assert.deepEqual(normalizeList(), [])
  assert.deepEqual(normalizeList(null), [])
  assert.deepEqual(normalizeList(' a, NoNe, , b, (none), a '), ['a', 'b'])
  assert.deepEqual(normalizeList([' a ', 'b, c', 'a', '(NONE)']), ['a', 'b', 'c'])
})

test('exact worker limits survive preset changes and only narrow across linked checkouts', () => {
  const global = {
    hosts: ['codex'], allow: ['sub-a/model', 'sub-b/model', 'sub-b/vendor/other'],
    fallback: ['sub-b/model', 'sub-b/vendor/other'], effortPolicy: 'Custom effort.',
  }
  const main = setProjectOverride(global, '/work/app', {
    preset: 'balanced', allow: 'sub-a/model,sub-b/model,other/new', fallback: 'sub-b/model|other/new',
  })
  const linked = setProjectOverride(main, 'worker', { preset: 'token-saver', allow: 'sub-b/vendor/other|sub-b/model' })
  const saved = renderPolicyMd(linked)
  assert.match(saved, /- Allow: sub-a\/model, sub-b\/model, sub-b\/vendor\/other/)
  assert.match(saved, /allow=sub-a\/model\|sub-b\/model\|other\/new, fallback=sub-b\/model\|other\/new/)
  assert.deepEqual(parsePolicyMd(saved.replaceAll('\n', '\r\n')), linked)
  const project = resolvePolicyForProject(linked, '/work/app')
  assert.deepEqual(project.allow, ['sub-a/model', 'sub-b/model'])
  assert.deepEqual(project.fallback, ['sub-b/model'])
  const effective = resolvePolicyForProject(linked, '/tmp/worker', { mainWorktree: '/work/app' })
  assert.equal(effective.preset, 'token-saver')
  assert.deepEqual(effective.allow, ['sub-b/model'])
  assert.deepEqual(effective.fallback, ['sub-b/model'])
  assert.deepEqual(resolvePolicyForProject(linked, '/other'), normalizePolicy(global))
  assert.equal(renderPolicyMd(linked), saved)
})

test('empty intersections deny delegation and invalid approval lists never turn into permission', () => {
  for (const key of ['allow', 'fallback']) {
    const policy = setProjectOverride({ [key]: 'one/model' }, 'app', { [key]: 'two/model' })
    const effective = resolvePolicyForProject(policy, 'app')
    assert.deepEqual(effective[key], [])
    assert.deepEqual(parsePolicyMd(renderPolicyMd(effective))[key], [])
    assert.deepEqual(parsePolicyMd('- ' + key + ': none')[key], [])
    for (const invalid of ['', ' ', 'model', 'one/', 'one/*', 'one/m-*', 'none,one/m', 'one/m,', 'one/m\n- Hosts: none', null, [1]]) {
      assert.throws(() => normalizePolicy({ [key]: invalid }), /model/i)
      assert.throws(() => setProjectOverride({}, 'app', { [key]: invalid }), /model/i)
    }
  }
})

test('a path preset cannot drop name-based worker limits or grant fallback from a note', () => {
  const raw = '- Hosts: codex\n\n## Project Overrides\n- app: allow=one/m, fallback=none\n\n' +
    '### Notes\n- Fallback: two/m\n- Allow: example/*\n'
  const policy = parsePolicyMd(raw)
  assert.equal(policy.fallback, undefined)
  assert.equal(policy.allow, undefined)
  const withPath = setProjectOverride(policy, '/work/app', { preset: 'balanced', fallback: 'two/m' })
  const active = resolvePolicyForProject(withPath, '/work/app')
  assert.equal(active.preset, 'balanced')
  assert.deepEqual(active.allow, ['one/m'])
  assert.deepEqual(active.fallback, [])
  assert.deepEqual(setProjectOverride(policy, 'app', { allow: 'inherit', fallback: 'inherit' }),
    normalizePolicy({ hosts: ['codex'] }))
})

test('ambiguous copies of worker limits cannot supersede a denial', () => {
  const header = '# Routing\n- Hosts: codex\n'
  const projects = header + '## Project Overrides\n'
  assert.equal(parsePolicyMd(header + '# Notes\n- Fallback: other/model').fallback, undefined)
  for (const text of [
    header + '- Fallback: none\n- fallback: two/m',
    projects + '- app: allow=one/m, Allow=two/m',
    projects + '- app: allow=none\n- app: prefer=two/*',
    projects + '- /work/app/: preset=balanced\n- /work/app: fallback=two/m',
  ]) assert.throws(() => parsePolicyMd(text), /duplicate/i)
})

test('validates presets and host IDs and deduplicates the Gemini alias', () => {
  assert.deepEqual(VALID_HOSTS, SUPPORTED_HOSTS.map(host => host.id))
  assert.deepEqual(normalizeHosts('gemini, codex, antigravity'), ['antigravity', 'codex'])
  assert.deepEqual(normalizeHosts('none'), [])
  assert.throws(() => normalizeHosts('unknown'), /host/i)
  assert.deepEqual(normalizePolicy(), { preset: 'lead', hosts: ['antigravity'], prefer: [], tightQuota: [], avoid: [] })
  assert.deepEqual(normalizePolicy({
    preset: 'token-saver', hosts: 'gemini, codex, antigravity', prefer: 'codex/*', tightQuota: null, avoid: [' none '],
  }), { preset: 'token-saver', hosts: ['antigravity', 'codex'], prefer: ['codex/*'], tightQuota: [], avoid: [] })
  assert.deepEqual(normalizePolicy({ hosts: [] }), { preset: 'lead', hosts: [], prefer: [], tightQuota: [], avoid: [] })
  assert.deepEqual(normalizePolicy({ hosts: 'none' }), { preset: 'lead', hosts: [], prefer: [], tightQuota: [], avoid: [] })
  for (const preset of ['', 'unknown', 'constructor', null]) {
    assert.throws(() => normalizePolicy({ preset }), /preset/i)
  }
  for (const hosts of ['codex, other', 'other', null]) {
    assert.throws(() => normalizePolicy({ hosts }), /host/i)
  }
})

test('renders deterministic policy markdown and parses edits with LF or CRLF', () => {
  assert.deepEqual(Object.keys(PRESETS), ['lead', 'balanced', 'token-saver', 'quality-first'])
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
  const project = setProjectOverride({ preset: 'balanced' }, 'example', { preset: 'lead' })
  const projectMd = renderPolicyMd(project)
  assert.match(projectMd, /example: preset=lead/)
  assert.equal(resolvePolicyForProject(parsePolicyMd(projectMd), 'example').preset, 'lead')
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

test('projectKey normalizes slashes, roots, and whitespace and rejects empty keys', () => {
  assert.equal(projectKey('  my-repo  '), 'my-repo')
  assert.equal(projectKey('C:\\Work\\repo\\\\'), 'C:/Work/repo')
  assert.equal(projectKey('/tmp/team:service/repo///'), '/tmp/team:service/repo')
  assert.equal(projectKey('/'), '/')
  assert.equal(projectKey('///'), '/')
  assert.equal(projectKey('C:\\'), 'C:/')
  assert.equal(projectKey('d:///'), 'd:/')
  for (const invalid of ['', '   ', null, undefined, 42]) {
    assert.throws(() => projectKey(invalid), /empty project/i)
  }
})

test('setProjectOverride creates, merges, handles none lists, separates path vs basename, and preserves immutability', (t) => {
  const created = setProjectOverride(DEFAULT_POLICY, '  repo  ', {
    preset: 'quality-first',
    prefer: 'codex/*|claude/*',
    'tight-quota': ['antigravity/pro;codex/max'],
  }, { caseInsensitive: false })
  assert.deepEqual(created.projects, {
    repo: {
      preset: 'quality-first',
      prefer: ['codex/*', 'claude/*'],
      tightQuota: ['antigravity/pro', 'codex/max'],
    },
  })

  // Merge update preserves untouched fields on the matched project
  const merged = setProjectOverride(created, 'repo', { avoid: 'codex/mini' }, { caseInsensitive: false })
  assert.deepEqual(merged.projects.repo, {
    preset: 'quality-first',
    prefer: ['codex/*', 'claude/*'],
    tightQuota: ['antigravity/pro', 'codex/max'],
    avoid: ['codex/mini'],
  })

  // Setting 'none' or [] stores empty array and renders as =none (overriding global prefer)
  const withGlobalPrefer = { ...merged, prefer: ['antigravity/*'] }
  const clearedByString = setProjectOverride(withGlobalPrefer, 'repo', { prefer: 'none' }, { caseInsensitive: false })
  assert.deepEqual(clearedByString.projects.repo.prefer, [])
  assert.match(renderPolicyMd(clearedByString), /- repo: preset=quality-first, prefer=none, tight-quota=antigravity\/pro\|codex\/max, avoid=codex\/mini/)
  assert.deepEqual(resolvePolicyForProject(clearedByString, 'repo', { caseInsensitive: false }).prefer, [])

  const clearedByArray = setProjectOverride(merged, 'repo', { tightQuota: [] }, { caseInsensitive: false })
  assert.deepEqual(clearedByArray.projects.repo.tightQuota, [])
  assert.match(renderPolicyMd(clearedByArray), /tight-quota=none/)

  // Windows drive paths fold case even when caseInsensitive is false; POSIX paths respect caseInsensitive
  const winBase = setProjectOverride(DEFAULT_POLICY, 'C:\\Work\\Repo\\', { preset: 'token-saver' }, { caseInsensitive: false })
  const winMerged = setProjectOverride(winBase, 'c:/work/repo', { prefer: 'codex/*' }, { caseInsensitive: false })
  assert.deepEqual(winMerged.projects, {
    'C:/Work/Repo': { preset: 'token-saver', prefer: ['codex/*'] },
  })

  const posixUpper = setProjectOverride(DEFAULT_POLICY, '/tmp/Work', { preset: 'token-saver' }, { caseInsensitive: false })
  const posixBoth = setProjectOverride(posixUpper, '/tmp/work', { prefer: 'codex/*' }, { caseInsensitive: false })
  assert.deepEqual(posixBoth.projects, {
    '/tmp/Work': { preset: 'token-saver' },
    '/tmp/work': { prefer: ['codex/*'] },
  })
  const posixFolded = setProjectOverride(posixUpper, '/tmp/work', { prefer: 'codex/*' }, { caseInsensitive: true })
  assert.deepEqual(posixFolded.projects, {
    '/tmp/Work': { preset: 'token-saver', prefer: ['codex/*'] },
  })

  // Path keys and basename keys never cross-match on writes
  const withPath = setProjectOverride(merged, '/srv/work/repo', { preset: 'token-saver' }, {
    caseInsensitive: true,
    canonicalPath: p => p,
  })
  assert.deepEqual(withPath.projects.repo, merged.projects.repo)
  assert.deepEqual(withPath.projects['/srv/work/repo'], { preset: 'token-saver' })

  const pathOnly = { ...DEFAULT_POLICY, projects: { '/srv/work/repo': { preset: 'token-saver' } } }
  const withBasename = setProjectOverride(pathOnly, 'repo', { prefer: 'codex/*' }, {
    caseInsensitive: true,
    canonicalPath: () => '/srv/work/repo',
  })
  assert.deepEqual(withBasename.projects, {
    '/srv/work/repo': { preset: 'token-saver' },
    repo: { prefer: ['codex/*'] },
  })

  // canonicalPath deduplicates aliased/linked paths without matching unresolved paths
  const home = tempHome(t)
  const realDir = join(home, 'real-repo')
  const linkDir = join(home, 'link-repo')
  mkdirSync(realDir)
  symlinkSync(realDir, linkDir, 'junction')
  const canonicalPath = p => {
    try {
      return realpathSync.native(p)
    } catch {
      return undefined
    }
  }
  const byReal = setProjectOverride(DEFAULT_POLICY, realDir, { preset: 'quality-first' }, { caseInsensitive: false, canonicalPath })
  const byLink = setProjectOverride(byReal, linkDir, { prefer: 'codex/*' }, { caseInsensitive: false, canonicalPath })
  assert.deepEqual(byLink.projects, {
    [projectKey(realDir)]: { preset: 'quality-first', prefer: ['codex/*'] },
  })
  const byMissing = setProjectOverride(byLink, '/nonexistent/other', { avoid: 'claude/*' }, { caseInsensitive: false, canonicalPath })
  const byMissing2 = setProjectOverride(byMissing, '/nonexistent/another', { preset: 'balanced' }, { caseInsensitive: false, canonicalPath })
  assert.deepEqual(byMissing2.projects['/nonexistent/other'], { avoid: ['claude/*'] })
  assert.deepEqual(byMissing2.projects['/nonexistent/another'], { preset: 'balanced' })

  // Immutability check on input policy and nested structures
  const original = {
    preset: 'balanced',
    hosts: ['antigravity'],
    prefer: ['codex/*'],
    tightQuota: [],
    avoid: [],
    projects: {
      app: { preset: 'token-saver', prefer: ['claude/*'] },
    },
  }
  const snapshot = structuredClone(original)
  const next = setProjectOverride(original, 'app', { prefer: ['antigravity/*'], avoid: 'codex/mini' })
  next.hosts.push('codex')
  next.projects.app.prefer.push('mutated')
  assert.deepEqual(original, snapshot)

  // Invalid / empty patch and key rejection
  const nullProtoEmpty = Object.create(null)
  for (const badPatch of [
    null,
    undefined,
    'preset=balanced',
    ['preset=balanced'],
    new Date(),
    {},
    nullProtoEmpty,
    { [Symbol('ignored')]: 'balanced' },
    { unknown: 'value' },
    { hosts: ['codex'] },
    { preset: '' },
    { preset: 'unknown' },
    { preset: 'constructor' },
    { preset: null },
    { prefer: null },
    { prefer: undefined },
    { prefer: 123 },
    { avoid: [123] },
  ]) {
    assert.throws(() => setProjectOverride(DEFAULT_POLICY, 'repo', badPatch))
  }
  assert.throws(() => setProjectOverride(DEFAULT_POLICY, '   ', { preset: 'balanced' }), /empty project/i)
})

test('removeProjectOverride removes matched entries, omits empty Project Overrides section, and preserves separation and immutability', () => {
  // Non-existent on policy without projects
  const emptyRes = removeProjectOverride(DEFAULT_POLICY, 'repo', { caseInsensitive: false })
  assert.deepEqual(emptyRes, { policy: DEFAULT_POLICY, removed: false, matchedKey: null })

  const initial = {
    preset: 'balanced',
    hosts: ['antigravity', 'codex'],
    prefer: ['codex/*'],
    tightQuota: [],
    avoid: [],
    projects: {
      'C:/Work/Repo': { preset: 'quality-first', prefer: ['claude/*'] },
      '/real/service': { preset: 'token-saver' },
      service: { avoid: ['codex/mini'] },
    },
  }
  const snapshot = structuredClone(initial)

  // Path-vs-basename separation on removal
  const missPath = removeProjectOverride({ projects: { service: { preset: 'token-saver' } } }, '/real/service', {
    caseInsensitive: true,
    canonicalPath: () => '/real/service',
  })
  assert.equal(missPath.removed, false)
  assert.equal(missPath.matchedKey, null)
  assert.deepEqual(missPath.policy.projects, { service: { preset: 'token-saver' } })

  const missBase = removeProjectOverride({ projects: { '/real/service': { preset: 'token-saver' } } }, 'service', {
    caseInsensitive: true,
    canonicalPath: () => '/real/service',
  })
  assert.equal(missBase.removed, false)
  assert.equal(missBase.matchedKey, null)
  assert.deepEqual(missBase.policy.projects, { '/real/service': { preset: 'token-saver' } })

  // POSIX case-sensitive miss vs caseInsensitive match
  const missCase = removeProjectOverride(initial, 'SERVICE', { caseInsensitive: false })
  assert.deepEqual(missCase, { policy: normalizePolicy(initial), removed: false, matchedKey: null })

  // Windows path case-folded removal returns stored matchedKey
  const afterWin = removeProjectOverride(initial, 'c:\\work\\repo\\', { caseInsensitive: false })
  assert.equal(afterWin.removed, true)
  assert.equal(afterWin.matchedKey, 'C:/Work/Repo')
  assert.deepEqual(Object.keys(afterWin.policy.projects), ['/real/service', 'service'])

  // canonicalPath removal matches path key only, leaving basename 'service' intact
  const canonicalPath = p => ({ '/symlink/service': '/real/service', '/real/service': '/real/service' }[p])
  const afterCanon = removeProjectOverride(afterWin.policy, '/symlink/service/', { caseInsensitive: false, canonicalPath })
  assert.equal(afterCanon.removed, true)
  assert.equal(afterCanon.matchedKey, '/real/service')
  assert.deepEqual(afterCanon.policy.projects, { service: { avoid: ['codex/mini'] } })

  // Unresolved canonicalPath (undefined) does not falsely match remaining entries
  const withTwoPaths = setProjectOverride(afterCanon.policy, '/other/path', { preset: 'balanced' }, { caseInsensitive: false })
  const missCanon = removeProjectOverride(withTwoPaths, '/missing/path', { caseInsensitive: false, canonicalPath })
  assert.equal(missCanon.removed, false)
  assert.equal(missCanon.matchedKey, null)

  // Removing the last project entry deletes projects key and omits ## Project Overrides in markdown
  const afterLast = removeProjectOverride(afterCanon.policy, 'SERVICE', { caseInsensitive: true })
  assert.equal(afterLast.removed, true)
  assert.equal(afterLast.matchedKey, 'service')
  assert.equal(Object.hasOwn(afterLast.policy, 'projects'), false)
  const rendered = renderPolicyMd(afterLast.policy)
  assert.equal(rendered.includes('## Project Overrides'), false)

  // Input policy was never mutated
  assert.deepEqual(initial, snapshot)
  assert.throws(() => removeProjectOverride(DEFAULT_POLICY, '', { caseInsensitive: false }), /empty project/i)
})

test('rejects newlines in project keys, splits newline-delimited list items cleanly, and updates Project Overrides without losing user notes', () => {
  assert.throws(() => projectKey('repo\nother'), /newline/i)
  assert.throws(() => projectKey('repo\rother'), /newline/i)

  const withNewlines = setProjectOverride(DEFAULT_POLICY, 'app', {
    prefer: 'codex/*\nantigravity/gemini-*',
    avoid: 'claude/a\r\nclaude/b',
  })
  assert.deepEqual(withNewlines.projects.app, {
    prefer: ['codex/*', 'antigravity/gemini-*'],
    avoid: ['claude/a', 'claude/b'],
  })
  assert.deepEqual(parsePolicyMd(renderPolicyMd(withNewlines)), withNewlines)

  // Surgical update preserves operator notes and sibling markdown sections outside ## Project Overrides
  const annotated = [
    renderPolicyMd(DEFAULT_POLICY).trimEnd(),
    '',
    'Operator note: keep balanced default.',
    '',
    '### Notes',
    '- custom memo line',
    '',
  ].join('\n')
  const addedMd = updatePolicyProjectOverridesMd(annotated, withNewlines)
  assert.match(addedMd, /Operator note: keep balanced default\./)
  assert.match(addedMd, /### Notes\n- custom memo line/)
  assert.match(addedMd, /## Project Overrides\n\n- app: prefer=codex\/\*\|antigravity\/gemini-\*, avoid=claude\/a\|claude\/b/)
  assert.deepEqual(parsePolicyMd(addedMd), withNewlines)

  // Updating an existing section keeps following ### Notes intact, and removing all entries drops only ## Project Overrides
  const withMiddle = [
    renderPolicyMd(DEFAULT_POLICY).trimEnd(),
    '',
    '## Project Overrides',
    '',
    '- app: preset=token-saver',
    '',
    '### Notes',
    '- keep this section',
    '',
  ].join('\n')
  const updatedMiddle = updatePolicyProjectOverridesMd(withMiddle, setProjectOverride(DEFAULT_POLICY, 'app', { preset: 'quality-first' }))
  assert.match(updatedMiddle, /## Project Overrides\n\n- app: preset=quality-first\n\n### Notes\n- keep this section\n$/)

  const clearedMiddle = updatePolicyProjectOverridesMd(updatedMiddle, DEFAULT_POLICY)
  assert.equal(clearedMiddle.includes('## Project Overrides'), false)
  assert.match(clearedMiddle, /### Notes\n- keep this section\n$/)

  // Preserves prose/comments inside ## Project Overrides and consolidates duplicate sections on unset
  const duplicated = [
    renderPolicyMd(DEFAULT_POLICY).trimEnd(),
    '',
    '## Project Overrides',
    '<!-- team comment -->',
    'Keep this inline note.',
    '- app: preset=token-saver',
    '',
    '## Project Overrides',
    '- app: preset=quality-first',
    '',
  ].join('\n')
  const removedDup = updatePolicyProjectOverridesMd(duplicated, DEFAULT_POLICY)
  assert.equal(removedDup.includes('## Project Overrides'), false)
  assert.match(removedDup, /<!-- team comment -->/)
  assert.match(removedDup, /Keep this inline note\./)
  assert.deepEqual(parsePolicyMd(removedDup), DEFAULT_POLICY)

  // Multi-space Project Overrides headings parse consistently and preserve blank lines between note paragraphs
  const spacedHeading = [
    renderPolicyMd(DEFAULT_POLICY).trimEnd(),
    '',
    '##  Project Overrides',
    '',
    '- app: preset=token-saver',
    '',
    'First note paragraph.',
    '',
    'Second note paragraph.',
    '',
  ].join('\n')
  const parsedSpaced = parsePolicyMd(spacedHeading)
  assert.deepEqual(parsedSpaced.projects, { app: { preset: 'token-saver' } })
  const addedSecond = setProjectOverride(parsedSpaced, 'another-app', { preset: 'quality-first' })
  const updatedSpaced = updatePolicyProjectOverridesMd(spacedHeading, addedSecond)
  assert.match(updatedSpaced, /- another-app: preset=quality-first\n- app: preset=token-saver/)
  assert.match(updatedSpaced, /First note paragraph\.\n\nSecond note paragraph\.\n$/)
  assert.deepEqual(parsePolicyMd(updatedSpaced), addedSecond)
})

test('lead treats signals as evidence while quality-first still requires review', () => {
  assert.match(PRESETS.lead.reviewPolicy, /user request.*required.*remaining risk/)
  assert.match(PRESETS.lead.reviewPolicy, /signals and retries are evidence, not triggers/i)
  assert.doesNotMatch(PRESETS.lead.effortPolicy, /T[012]/)
  assert.match(PRESETS['quality-first'].reviewPolicy, /^Always delegate independent fresh-context T2 review .* for code changes/)
  assert.match(PRESETS['quality-first'].effortPolicy, /T2: high–xhigh/)
})

test('legacy stock rules inherit current defaults only for their own preset', () => {
  const oldScopes = {
    'lead': 'Main sets goals, reviews delegated direction briefs, and coordinates integration. Delegate design, code edits, and review; handle only pure Q&A, policy edits, mechanical Git/CLI, or trivial 1-2 line fixes directly.',
    'balanced': 'Handle simple questions and edits to 1–2 files directly on main.',
    'token-saver': 'Handle simple questions and edits to up to 3 small files directly on main. Avoid delegating low-value research.',
    'quality-first': 'Main sets goals, reviews delegated direction briefs, and coordinates integration. Delegate design, code edits, and review; handle only pure Q&A, policy edits, or trivial 1-2 line fixes directly.',
  }
  for (const [preset, scopeGate] of Object.entries(oldScopes)) {
    assert.deepEqual(normalizePolicy({ preset, scopeGate }), normalizePolicy({ preset }))
    assert.notEqual(PRESETS[preset].scopeGate, scopeGate)
  }
  const effortPolicy = 'T0: low. T1: low–medium. T2 (design, complex implementation, review): medium–high. Escalate effort before switching models.'
  assert.deepEqual(normalizePolicy({ effortPolicy }), DEFAULT_POLICY)
  assert.equal(normalizePolicy({ preset: 'lead', scopeGate: oldScopes.balanced }).scopeGate, oldScopes.balanced)
})

test('early lead rules inherit current defaults and preserve custom effort', () => {
  const scopeGate = 'Main sets goals, reviews delegated direction briefs, and coordinates integration. Delegate design, code edits, and review; handle only pure Q&A, policy edits, or trivial 1-2 line fixes directly.'
  const effortPolicy = 'T0: low. T1: low–medium. T2 (design, complex implementation, review): medium–high. Escalate effort before switching models.'
  const reviewPolicy = 'Always delegate independent fresh-context review (prefer a different model family from the implementer) for code changes; separate BLOCKER vs NIT and cap fix loops at 2 rounds.'
  assert.deepEqual(normalizePolicy({ preset: 'lead', scopeGate, effortPolicy, reviewPolicy }), DEFAULT_POLICY)
  const custom = 'Use high effort for releases.'
  assert.deepEqual(normalizePolicy({ preset: 'lead', scopeGate, effortPolicy: custom, reviewPolicy }), { ...DEFAULT_POLICY, effortPolicy: custom })
  const raw = `- Scope Gate: ${scopeGate}`
  assert.equal(upgradeLegacyPolicyMd(raw, 'unknown'), raw)
})

test('quality-first upgrades its stock scope without overriding custom effort and review', () => {
  const scope = 'Main acts as Lead and handles focused work directly. Delegate when context isolation, parallel work, or a different model perspective helps. Always delegate independent fresh-context T2 review for code changes with higher reasoning effort.'
  const policy = { preset: 'quality-first', effortPolicy: 'Use medium.', reviewPolicy: 'Review on request.' }
  const expected = renderPolicyMd(policy)
  const legacy = expected.replace(/- Scope Gate: .*/, '- Scope Gate: ' + scope)
  assert.doesNotMatch(expected, /Always delegate|higher reasoning effort/)
  assert.equal(upgradeLegacyPolicyMd(legacy, policy.preset), expected)
  assert.deepEqual(parsePolicyMd(legacy), { ...DEFAULT_POLICY, ...policy })
})

test('lead migrates diff-gated review and tiered effort without changing model preferences', () => {
  const effort = 'T0: low. T1: low–medium. T2 (design, complex implementation, review): medium–high. Escalate supported reasoning effort before adding instructions or switching models.'
  const review = 'Delegate independent fresh-context T2 review (prefer a different model family from the implementer) when verify reports any risk signal, after any retry (Attempt >= 2), or on user request; separate BLOCKER vs NIT and cap fix loops at 2 rounds.'
  const raw = `- Preset: lead\n- Effort Policy: ${effort}\n- Gate 2 Review: ${review}\n- Prefer: codex/example\n- Avoid: other/*`
  const upgraded = upgradeLegacyPolicyMd(raw, 'lead')
  assert.equal(upgraded, raw.replace(effort, PRESETS.lead.effortPolicy).replace(review, PRESETS.lead.reviewPolicy))
  assert.deepEqual(parsePolicyMd(raw), parsePolicyMd(upgraded))
  assert.equal(upgradeLegacyPolicyMd(raw, 'balanced'), raw)
})

import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { discoverT3Providers, fillHubQuotas, hubQuota, modelQuota, usageHubs } from '../src/t3-discovery.mjs'
import { normalizePolicy, routeWorker } from '../src/policy.mjs'

const now = Date.parse('2026-12-12T12:00:00Z')
const time = minutes => new Date(now + minutes * 60_000).toISOString()
const spent = { id: 'weekly', usedPercent: 100, resetsAt: time(60) }
const open = { id: 'session', usedPercent: 45, resetsAt: time(15) }
const quota = (windows, extra = {}, driver = 'codex', slug = 'm') =>
  modelQuota({ checkedAt: time(-1), windows, ...extra }, driver, slug, now)

test('CLIProxy counts only matching accounts and reports the best usable window without adding percentages', () => {
  const origin = 'https://usage.example'
  const account = (windows, extra = {}) => ({
    driver: 'codex', models: ['m'], email: 'private-data', id: 'private-data',
    usageLimits: { checkedAt: time(-1), windows }, ...extra,
  })
  const read = (accounts, extra = {}) => hubQuota([
    { kind: 'cliproxy', origin, endpoint: origin, checkedAt: time(-1), accounts, ...extra },
  ], origin, 'codex', 'm', now)
  const available = read([account([open, spent]), account([spent]), account([open]),
    account([{ ...open, usedPercent: 0 }], { models: ['different'] }), account([open], { driver: 'other' })])
  assert.equal(available.state, 'available')
  assert.equal(available.source, 'cliproxy')
  assert.equal(available.remainingPercent, 55)
  assert.deepEqual(available.accounts, { available: 1, exhausted: 2, unknown: 0 })
  assert.doesNotMatch(JSON.stringify(available), /private-data/)
  assert.equal(read([account([open]), account([{ ...open, usedPercent: 25 }])]).remainingPercent, 75)
  const blocked = read([account([spent, { ...spent, resetsAt: time(120) }]), account([spent])])
  assert.equal(blocked.state, 'exhausted')
  assert.equal(blocked.resetsAt, time(60))
  for (const missing of [
    hubQuota(null, origin, 'codex', 'm', now), read([account([spent])], { unreadProviders: {} }),
    read([account([spent]), account([])]), read([account([spent]), account([open], { models: undefined })]),
    read([account([spent])], { unreadProviders: ['codex'] }),
    read([account([open])], { checkedAt: time(-12) }), read([account([open])], { error: 'private-data' }),
    read([account([open])], { endpoint: origin + '/other' }), read([account([open])], { kind: 'http' }),
    read([account([open])], { origin: 'https://other.example' }), read([account([open], { models: ['m2'] })]),
  ]) {
    assert.equal(missing.state, 'unknown')
    assert.equal(missing.remainingPercent, undefined)
    assert.doesNotMatch(JSON.stringify(missing), /private-data/)
  }
})

test('usage aliases bind exact HTTPS origins only and leave normal discovery unchanged', t => {
  const home = mkdtempSync(join(tmpdir(), 't3-hub-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const cache = join(home, '.t3', 'caches')
  mkdirSync(cache, { recursive: true })
  const endpoint = 'https://gateway.example'
  const usage = 'https://usage.example'
  const hubs = usageHubs({ [endpoint + '/']: usage })
  const write = url => writeFileSync(join(cache, 'one.json'), JSON.stringify({
    instanceId: 'one', driver: 'codex', enabled: true, status: 'ready',
    auth: { endpoint: url, email: 'private-data' }, models: [{ slug: 'm' }],
  }))
  write(endpoint)
  assert.equal(discoverT3Providers(home, { routing: true })[0].hub, undefined)
  const discovered = () => discoverT3Providers(home, { routing: true, hubs })[0]
  assert.equal(discovered().hub, usage)
  assert.doesNotMatch(JSON.stringify(discovered()), /private-data|gateway\.example/)
  for (const url of ['http://gateway.example', 'https://gateway.example:8443', 'https://gateway.example.invalid', 'https://user@gateway.example', 'https://gateway.example/path']) {
    write(url)
    assert.equal(discovered().hub, undefined)
  }
  for (const url of ['http://gateway.example', 'https://user@gateway.example', 'https://gateway.example/path', 'https://gateway.example?foo=bar']) {
    assert.throws(() => usageHubs({ [endpoint]: url }), /HTTPS/)
  }
  assert.throws(() => usageHubs({ [endpoint]: usage, [endpoint + '/']: 'https://other.example' }), /duplicate/i)
})

test('only unknown eligible models reach the hub and exhaustion cannot replace a pin', async () => {
  const hub = 'https://usage.example'
  const models = [
    { slug: 'one', quota: quota([]) }, { slug: 'two', quota: quota([]) },
    { slug: 'native', quota: quota([open]) }, { slug: 'private', quota: quota([]) },
  ]
  const providers = [{ instanceId: 'worker', driver: 'codex', hub, models }]
  const policy = normalizePolicy({ hosts: 'codex', avoid: 'worker/private', prefer: 'worker/one' })
  const plan = options => routeWorker(policy, providers, { host: 'codex', ...options })
  const sources = [{ kind: 'cliproxy', origin: hub, checkedAt: time(-1), accounts: [
    { driver: 'codex', models: ['one'], usageLimits: { checkedAt: time(-1), windows: [spent] } },
    { driver: 'codex', models: ['two'], usageLimits: { checkedAt: time(-1), windows: [{ ...open, usedPercent: 12 }] } },
  ] }]
  const read = requests => {
    assert.deepEqual(requests, ['one', 'two'].map(slug => ({ hub, driver: 'codex', slug })))
    return requests.map(({ driver, slug }) => hubQuota(sources, hub, driver, slug, now))
  }
  assert.equal(await fillHubQuotas(providers, plan().choices, read), true)
  assert.equal(plan().target.model, 'two')
  assert.equal(plan({ pin: 'worker/one' }).target, null)
  assert.equal(models[2].quota.remainingPercent, 55)
  assert.equal(models[3].quota.state, 'unknown')
  assert.equal(await fillHubQuotas(providers, plan().choices, () => assert.fail('unexpected T3 read')), false)
  models[0].quota = quota([])
  await fillHubQuotas(providers, plan({ pin: 'worker/one' }).choices, () => null)
  assert.equal(models[0].quota.reason, 'local-t3-unavailable')
})

test('a binding quota window beats a free one, independent of order or unrelated model pools', () => {
  for (const windows of [[open, spent], [spent, open]]) {
    assert.equal(quota(windows).state, 'exhausted')
    assert.equal(quota(windows).resetsAt, time(60))
  }
  assert.equal(quota([spent, { ...spent, resetsAt: time(120) }]).resetsAt, time(120))
  assert.equal(quota([spent, { ...spent, resetsAt: undefined }]).resetsAt, undefined)
  assert.equal(quota([open, { ...spent, modelIds: ['other'] }]).remainingPercent, 55)
  assert.equal(quota([open, { ...spent, providerIds: ['other'] }], {}, 'opencode', 'vendor/m').remainingPercent, 55)
  assert.equal(quota([open, { ...spent, modelIds: ['m'] }]).state, 'exhausted')
  assert.equal(quota([open, { ...spent, id: 'seven_day_opus_4', modelIds: ['opus'] }], {}, 'claudeAgent', 'opus').state, 'exhausted')
  assert.equal(quota([{ ...open, id: 'primary' }, { ...spent, id: 'individual' }]).state, 'available')
  assert.equal(quota([{ ...spent, id: '3p-weekly' }, { ...open, id: 'gemini-weekly' }], {}, 'antigravity', 'gemini-m').remainingPercent, 55)
  assert.equal(quota([{ ...open, usedPercent: 80 }, open]).remainingPercent, 20)
})

test('missing, stale, malformed and expired observations never claim remaining quota', () => {
  for (const result of [
    modelQuota(undefined, 'codex', 'm', now), quota([]), quota([open], { checkedAt: time(-11) }),
    quota([open], { checkedAt: time(2) }), quota([open], { checkedAt: 'bad' }),
    quota([open], { needsUsageAccess: true }), quota([open], { unavailable: { reason: 'probeFailed' } }),
    quota([{ ...spent, resetsAt: time(-1) }]), quota([{ ...open, resetsAt: 'bad' }]),
    quota([null]), quota([{ usedPercent: -1 }]), quota([{ usedPercent: '0' }]),
    quota([{ usedPercent: 101 }]), quota([{ ...open, modelIds: 'm' }]), quota([open, { ...spent, modelIds: [null] }]),
  ]) {
    assert.equal(result.state, 'unknown')
    assert.equal(result.remainingPercent, undefined)
  }
  assert.equal(quota([], { zeroSpendCap: true }).state, 'unknown')
  assert.equal(quota([open], { zeroSpendCap: true }).remainingPercent, 55)
  assert.equal(quota([open, { ...spent, id: 'monthly_spend' }], {}, 'claudeAgent').remainingPercent, 55)
  assert.equal(quota([open, { ...spent, id: 'seven_day_special' }], {}, 'claudeAgent', 'other').remainingPercent, 55)
  assert.equal(quota([open, { ...spent, id: 'seven_day_special' }], {}, 'claudeAgent', 'special-v2').state, 'exhausted')
  const invalidReset = quota([{ ...spent, resetsAt: 'bad' }])
  assert.equal(invalidReset.state, 'exhausted')
  assert.equal(invalidReset.resetsAt, undefined)
})

test('only comparable candidates use quota as a tie-breaker and a pin never expands', () => {
  const provider = (instanceId, remainingPercent) => ({
    instanceId, models: [{ slug: 'v/m', quota: remainingPercent === undefined ? { state: 'unknown' }
      : { state: 'available', remainingPercent } }],
  })
  const providers = [provider('small', 3), provider('large', 60), provider('missing'), provider('reserve', 90)]
  const plan = (policy, options) => routeWorker(normalizePolicy({ hosts: 'codex', tightQuota: 'reserve/*', ...policy }),
    providers, { host: 'codex', ...options })
  assert.deepEqual(plan().target, { providerInstanceId: 'large', model: 'v/m' })
  assert.equal(plan({ prefer: 'small/*' }).target.providerInstanceId, 'small')
  assert.equal(plan({ prefer: 'missing/*' }).target.providerInstanceId, 'large')
  assert.equal(plan({}, { pin: 'missing/v/m' }).choices[0].quota.state, 'unknown')
  assert.equal(plan({}, { pin: 'missing/v/m', candidates: 'small/v/m' }).target, null)
  assert.equal(plan({}, { candidates: 'reserve/v/m' }).target, null)
  assert.equal(plan({ allow: 'none' }).target, null)
  assert.equal(plan({ fallback: 'large/v/m' }, { failed: 'small/v/m', pin: 'small/v/m' }).reason, 'pinned-worker')
  assert.equal(plan({ fallback: 'large/v/m' }, { failed: 'small/v/m', candidates: 'other/m' }).target, null)
  providers.push(provider('large', 100), provider('broken/id', 99), provider('bad,id', 99))
  assert.equal(plan().target.providerInstanceId, 'small')
})

test('installed route consults current T3 observations, policy and explicit constraints without dispatching', t => {
  const home = mkdtempSync(join(tmpdir(), 't3-orch-route-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const cache = join(home, '.t3', 'caches')
  mkdirSync(cache, { recursive: true })
  const source = fileURLToPath(new URL('../bin/cli.mjs', import.meta.url))
  const installed = join(home, '.t3-lite-orch', 'cli', 'bin', 'cli.mjs')
  const run = (cli, ...args) => spawnSync(process.execPath, [cli, ...args, '--target-home', home],
    { cwd: home, encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home } })
  function set(id, usedPercent, options = {}) {
    const snapshot = {
      instanceId: id, driver: 'codex', enabled: true, status: 'ready',
      models: [{ slug: 'm', capabilities: { optionDescriptors: [
        { id: 'reasoningEffort', options: [{ id: 'low' }, { id: 'high' }] },
        { id: 'serviceTier', options: [{ id: 'priority' }] },
      ] } }],
      usageLimits: { checkedAt: new Date().toISOString(), windows: [{ id: 'primary', usedPercent }],
        credentialFingerprint: 'private-data', externalUsage: { url: 'private-data' } },
      auth: { email: 'private-data' }, ...options,
    }
    writeFileSync(join(cache, id + '.json'), JSON.stringify(snapshot))
  }
  set('one', 80)
  set('two', 10)
  set('reserve', 1)
  set('extra', 0)
  set('disabled', 0, { enabled: false })
  set('excluded', 0)
  const init = run(source, 'install', '--hosts', 'codex', '--allow', 'one/m,two/m,reserve/m,disabled/m,excluded/m',
    '--prefer', 'one/*', '--tight-quota', 'reserve/*', '--avoid', 'excluded/*')
  assert.equal(init.status, 0, init.stderr)
  const hubFile = join(home, '.t3-lite-orch', 'cache', 'usage-hubs.json')
  writeFileSync(hubFile, JSON.stringify({ 'https://gateway.example': 'https://usage.example' }))
  assert.ok(readFileSync(join(home, '.t3-lite-orch', 'cli', 'src', 't3-hub-reader.mjs')).length)
  const route = (...args) => {
    const r = run(installed, 'route', '--repo', '.', '--host', 'codex', ...args)
    assert.doesNotMatch(r.stdout + r.stderr, /private-data|serviceTier|priority/)
    const result = JSON.parse(r.stdout)
    assert.equal(r.status, result.target ? 0 : 1, r.stderr)
    return result
  }
  set('one', null, { auth: { endpoint: 'https://gateway.example' }, usageLimits: undefined })
  assert.deepEqual(route('--pin', 'one/m').choices[0].quota, { state: 'unknown', reason: 'unavailable' })
  const local = () => spawnSync(process.execPath, [installed, 'route', '--host', 'codex', '--pin', 'one/m'],
    { cwd: home, encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home } })
  const offline = local()
  assert.equal(offline.status, 0, offline.stderr)
  assert.deepEqual(JSON.parse(offline.stdout).choices[0].quota,
    { state: 'unknown', source: 'cliproxy', reason: 'local-t3-unavailable' })
  writeFileSync(hubFile, 'private-data invalid JSON')
  const malformed = local()
  assert.equal(malformed.status, 1)
  assert.match(malformed.stderr, /usage-hubs\.json/)
  assert.doesNotMatch(malformed.stderr, /private-data/)
  set('one', 80)
  assert.deepEqual(route('--effort', 'high').target,
    { providerInstanceId: 'one', model: 'm', options: { reasoningEffort: 'high' } })
  assert.equal(route('--candidates', 'two/m,reserve/m').target.providerInstanceId, 'two')
  assert.equal(route('--candidates', 'disabled/m,extra/m,excluded/m').target, null)
  assert.equal(route('--failed', 'one/m').target, null)
  assert.equal(route('--effort', 'persistent').target, null)
  assert.equal(run(installed, 'config', '--repo', '.', '--allow', 'none').status, 0)
  assert.equal(route().target, null)
  assert.equal(run(installed, 'route', '--host', 'codex', '--repo', 'missing-subdir').status, 1)
  assert.equal(run(installed, 'route', '--host', 'codex', '--repo', installed).status, 1)
  const broken = join(home, 'unresolved-checkout')
  mkdirSync(join(broken, 'child'), { recursive: true })
  writeFileSync(join(broken, '.git'), 'gitdir: no-such-directory\n')
  const unresolved = run(installed, 'route', '--host', 'codex', '--repo', join(broken, 'child'))
  assert.equal(unresolved.status, 1)
  assert.match(unresolved.stderr, /resolve Git checkout/)
  assert.equal(run(installed, 'config', '--repo', '.', '--allow', 'inherit').status, 0)
  assert.equal(run(installed, 'config', '--repo', '.', '--fallback', 'two/m,reserve/m').status, 0)
  const policy = join(home, '.t3-lite-orch', 'cache', 'policy.md')
  const before = readFileSync(policy)
  assert.equal(route('--failed', 'one/m').target.providerInstanceId, 'two')
  assert.equal(route('--failed', 'one/m,two/m').target.providerInstanceId, 'reserve')
  assert.equal(route('--pin', 'one/m', '--failed', 'one/m').target, null)
  set('one', 100)
  const configured = run(installed, 'config', '--show', '--repo', '.', '--candidates', 'one/m,two/m')
  assert.match(configured.stdout, /^- Within policy: one\/m, two\/m$/m)
  assert.equal(route('--pin', 'one/m').target, null)
  assert.equal(route().target.providerInstanceId, 'two')
  set('two', 100)
  assert.equal(route('--failed', 'one/m').target.providerInstanceId, 'reserve')
  set('reserve', 100)
  assert.equal(route('--failed', 'one/m').target, null)
  assert.deepEqual(readFileSync(policy), before)
  for (const args of [['--host', 'claude'], ['--host', 'bad'], ['--host', 'codex', '--pin', 'one/*'],
    ['--host', 'codex', '--failed', 'none'], ['--host', 'codex', '--effort', ''], []]) {
    assert.equal(run(installed, 'route', ...args).status, 1)
  }
})

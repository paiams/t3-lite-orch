import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs'
import { basename, join } from 'node:path'
import { Worker } from 'node:worker_threads'

export const SUPPORTED_HOSTS = [
  {
    id: 'antigravity', label: 'Antigravity / Gemini (~/.gemini/GEMINI.md)',
    ruleRelPath: '.gemini/GEMINI.md', skillParentRelPath: '.gemini/config/skills',
  },
  {
    id: 'claude', label: 'Claude Code (~/.claude/CLAUDE.md)',
    ruleRelPath: '.claude/CLAUDE.md', skillParentRelPath: '.claude/skills',
  },
  {
    id: 'codex', label: 'Codex (~/.codex/AGENTS.md, config.toml untouched)',
    ruleRelPath: '.codex/AGENTS.md', skillParentRelPath: '.agents/skills',
  },
]

function isActive(provider) {
  return provider.enabled === true && provider.status === 'ready'
}

function httpsOrigin(value) {
  if (typeof value !== 'string' || !/^https:\/\/[^/?#@\\\s]+\/?$/i.test(value)) return
  return URL.canParse(value) ? new URL(value).origin : undefined
}

export function usageHubs(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('Expected a usage hub mapping')
  const hubs = new Map()
  for (const [endpoint, source] of Object.entries(input)) {
    const from = httpsOrigin(endpoint)
    const to = httpsOrigin(source)
    if (!from || !to) throw Error('Usage hub mappings require HTTPS origins without credentials, paths or queries')
    if (hubs.has(from)) throw Error('Duplicate usage hub mapping')
    hubs.set(from, to)
  }
  return hubs
}

const date = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT/.test(value) ? Date.parse(value) : NaN
const fresh = (checked, now) => Number.isFinite(checked) && checked <= now && now - checked <= 10 * 60_000

function appliesToModel(window, driver, slug, windows) {
  if (window.modelIds && !window.modelIds.includes(slug)) return false
  if (window.providerIds && !window.providerIds.includes(slug.split('/')[0])) return false
  const id = window.id
  // Paid overage and separate model pools must not be counted as subscription headroom.
  if (driver === 'codex' && id === 'individual') return !windows.some(w => w?.id === 'primary' || w?.id === 'secondary')
  if ((driver === 'claudeAgent' || driver === 'claude') && id === 'monthly_spend') return false
  if (window.modelIds || window.providerIds) return true
  if (driver === 'claudeAgent' || driver === 'claude') {
    if (id.startsWith('seven_day_')) return slug.toLowerCase().replace(/[^a-z0-9]+/g, '_').includes(id.slice(10))
  }
  if (driver === 'antigravity' && /^(gemini|3p)-/.test(id) && /^(gemini|gpt|claude)-/.test(slug)) {
    return id.startsWith('gemini-') === slug.startsWith('gemini-')
  }
  if (driver === 'opencode' && id.startsWith('go_')) return slug.startsWith('opencode-go/')
  return true
}

export function modelQuota(limits, driver, slug, now = Date.now()) {
  const unknown = reason => ({ state: 'unknown', reason })
  if (!limits || limits.needsUsageAccess || limits.unavailable) return unknown('unavailable')
  const checked = date(limits.checkedAt)
  // Allow two normal T3 refresh intervals. A timestamp alone never confirms a reset.
  if (!fresh(checked, now)) return unknown('stale')
  if (!Array.isArray(limits.windows)) return unknown('missing')
  const active = []
  let incomplete = false
  for (const w of limits.windows) {
    if (!w || typeof w.id !== 'string' || !w.id ||
        [w.modelIds, w.providerIds].some(ids => ids !== undefined &&
          (!Array.isArray(ids) || ids.some(id => typeof id !== 'string' || !id.trim())))) {
      incomplete = true
      continue
    }
    if (!appliesToModel(w, driver, slug, limits.windows)) continue
    let reset = w.resetsAt === undefined ? null : date(w.resetsAt)
    if (w.usedPercent === 100 && Number.isNaN(reset)) reset = null
    if (!Number.isFinite(w.usedPercent) || w.usedPercent < 0 || w.usedPercent > 100 ||
        (reset !== null && !(reset > now))) {
      incomplete = true
      continue
    }
    active.push({ used: w.usedPercent, reset })
  }
  const checkedAt = new Date(checked).toISOString()
  const spent = active.filter(w => w.used === 100)
  if (spent.length) {
    const last = spent.every(w => w.reset !== null) && Math.max(...spent.map(w => w.reset))
    return { state: 'exhausted', checkedAt, ...(last ? { resetsAt: new Date(last).toISOString() } : {}) }
  }
  if (incomplete || !active.length) return unknown(incomplete ? 'incomplete' : 'missing')
  return { state: 'available', checkedAt, remainingPercent: 100 - Math.max(...active.map(w => w.used)) }
}

export function hubQuota(sources, origin, driver, slug, now = Date.now()) {
  const unknown = reason => ({ source: 'cliproxy', state: 'unknown', reason })
  if (!Array.isArray(sources)) return unknown('hub-unavailable')
  const matches = sources.filter(s => s?.kind === 'cliproxy' && httpsOrigin(s.origin) === origin &&
    httpsOrigin(s.endpoint ?? s.origin) === origin)
  if (matches.length !== 1) return unknown('hub-unconfirmed')
  const [hub] = matches
  if (hub.error || !Array.isArray(hub.accounts) ||
      (hub.unreadProviders !== undefined && !Array.isArray(hub.unreadProviders))) return unknown('hub-unavailable')
  if (!fresh(date(hub.checkedAt), now)) return unknown('stale')

  const accounts = { available: 0, exhausted: 0, unknown: 0 }
  let best
  const resets = []
  for (const account of hub.accounts) {
    if (account?.driver !== driver) continue
    if (!Array.isArray(account.models)) {
      accounts.unknown++
      continue
    }
    if (!account.models.includes(slug)) continue
    const quota = modelQuota(account.usageLimits, driver, slug, now)
    accounts[quota.state]++
    if (quota.state === 'available' && (!best || quota.remainingPercent > best.remainingPercent)) best = quota
    if (quota.resetsAt) resets.push(date(quota.resetsAt))
  }
  // Each request can use one account. Percentages across plans cannot be added.
  if (best) return { ...best, source: 'cliproxy', basis: 'best-account', accounts }
  if (!accounts.exhausted || accounts.unknown || hub.unreadProviders?.includes(driver)) {
    return { ...unknown('hub-incomplete'), accounts }
  }
  const resetsAt = resets.length === accounts.exhausted ? new Date(Math.min(...resets)).toISOString() : undefined
  return { state: 'exhausted', source: 'cliproxy', checkedAt: new Date(date(hub.checkedAt)).toISOString(), resetsAt, accounts }
}

async function readHubQuotas(requests) {
  // End the one-shot reader after its reply, even if the server delays the WebSocket close.
  const reader = new Worker(new URL('./t3-hub-reader.mjs', import.meta.url), { workerData: requests, execArgv: [] })
  try {
    return await new Promise(resolve => {
      reader.once('message', resolve)
      reader.once('error', () => resolve(null))
      reader.once('exit', () => resolve(null))
    })
  } finally {
    await reader.terminate()
  }
}

export async function fillHubQuotas(providers, choices, read = readHubQuotas) {
  const eligible = new Set(choices.map(choice => choice.id))
  const models = []
  const requests = []
  for (const { hub, driver, instanceId, models: catalog } of providers) {
    if (!hub) continue
    for (const model of catalog) {
      if (model.quota.state !== 'unknown' || !eligible.has(instanceId + '/' + model.slug)) continue
      models.push(model)
      requests.push({ hub, driver, slug: model.slug })
    }
  }
  if (!models.length) return false
  const quotas = await read(requests)
  for (const [index, model] of models.entries()) {
    model.quota = quotas?.[index] ?? { state: 'unknown', source: 'cliproxy', reason: 'local-t3-unavailable' }
  }
  return true
}

function modelEffort(model) {
  const descriptors = model.capabilities?.optionDescriptors
  if (!Array.isArray(descriptors)) return
  const option = descriptors.find(d => ['reasoningEffort', 'effort', 'thinkingLevel'].includes(d?.id))
  if (!Array.isArray(option?.options)) return
  const values = option.options.map(item => item?.id).filter(id => typeof id === 'string' && /^[\w-]+$/.test(id))
  if (values.length) return { id: option.id, values }
}

export function discoverT3Providers(home, { includeInactive = false, routing = false, hubs } = {}) {
  const t3 = join(home, '.t3')
  const cache = join(t3, 'caches')
  let files
  try {
    if (!lstatSync(t3).isDirectory() || !lstatSync(cache).isDirectory()) return []
    files = readdirSync(cache)
  } catch {
    return []
  }

  const providers = []
  for (const file of files) {
    if (!file.endsWith('.json')) continue
    const path = join(cache, file)
    let entry
    try {
      if (!lstatSync(path).isFile()) continue
      entry = JSON.parse(readFileSync(path, 'utf8'))
    } catch {
      continue
    }
    const { models: cacheModels, instanceId, displayName, driver, enabled, status, usageLimits } = entry ?? {}
    if (!Array.isArray(cacheModels) && !instanceId && !displayName) continue
    if (!includeInactive && !isActive(entry)) continue

    const id = typeof instanceId === 'string' && instanceId ? instanceId : basename(file, '.json')
    if (routing && id !== instanceId) continue
    const hub = routing && hubs?.get(httpsOrigin(entry.auth?.endpoint))
    const models = new Map()
    for (const model of Array.isArray(cacheModels) ? cacheModels : []) {
      const slug = model?.slug
      if (typeof slug !== 'string' || !slug || models.has(slug)) continue
      const name = typeof model.name === 'string' && model.name ? model.name : slug
      const details = routing ? { quota: modelQuota(usageLimits, driver, slug), effort: modelEffort(model) } : {}
      models.set(slug, { slug, name, ...details })
    }
    providers.push({
      instanceId: id,
      ...(hub ? { hub } : {}),
      displayName: typeof displayName === 'string' && displayName ? displayName : id,
      driver: typeof driver === 'string' ? driver : '',
      enabled: enabled === true,
      status: typeof status === 'string' ? status : '',
      models: [...models.values()],
      hasUsageLimits: Boolean(usageLimits),
    })
  }
  return providers.sort((a, b) => a.instanceId.localeCompare(b.instanceId))
}

export function buildModelChoiceItems(providers) {
  const choices = new Map()
  for (const provider of providers.filter(isActive)) {
    const wildcard = `${provider.instanceId}/*`
    if (!choices.has(wildcard)) {
      choices.set(wildcard, { value: wildcard, label: `${provider.displayName} (all models)`, detail: wildcard })
    }
    for (const model of provider.models ?? []) {
      const value = `${provider.instanceId}/${model.slug}`
      if (!choices.has(value)) {
        choices.set(value, { value, label: `  ${model.name || model.slug}`, detail: value })
      }
    }
  }
  return [...choices.values()]
}

export function discoverHosts(home, providers = []) {
  const active = providers.filter(isActive)
  const exists = (...parts) => existsSync(join(home, ...parts))
  const detected = {
    antigravity: exists('.gemini') || exists('.t3', 'userdata', 'providers', 'antigravity')
      || active.some(p => p.driver === 'antigravity' || p.instanceId === 'antigravity'),
    claude: exists('.claude') || active.some(p => p.driver === 'claudeAgent' || p.instanceId?.toLowerCase().includes('claude')),
    codex: exists('.codex') || exists('.agents') || active.some(p => p.driver === 'codex' || p.instanceId?.startsWith('codex')),
  }
  return SUPPORTED_HOSTS.map(host => ({ ...host, detected: detected[host.id] }))
}

export function getDefaultHosts(home, providers = []) {
  const hosts = discoverHosts(home, providers).filter(host => host.detected).map(host => host.id)
  return hosts.length ? hosts : ['antigravity']
}

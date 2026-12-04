import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs'
import { basename, join } from 'node:path'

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

export function discoverT3Providers(home, { includeInactive = false } = {}) {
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
    const models = new Map()
    for (const model of Array.isArray(cacheModels) ? cacheModels : []) {
      const slug = model?.slug
      if (typeof slug !== 'string' || !slug || models.has(slug)) continue
      const name = typeof model.name === 'string' && model.name ? model.name : slug
      models.set(slug, { slug, name })
    }
    providers.push({
      instanceId: id,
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

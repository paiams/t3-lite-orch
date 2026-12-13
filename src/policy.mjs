import { SUPPORTED_HOSTS } from './t3-discovery.mjs'

export const VALID_HOSTS = SUPPORTED_HOSTS.map(host => host.id)

export const PRESETS = {
  lead: {
    id: 'lead',
    label: 'Lead Orchestrator',
    description: 'Choose delegation, effort, and independent review based on the task and remaining risk.',
    scopeGate: 'Main acts as Lead: set goals, constraints, and completion criteria, integrate the work, and verify the result. Handle clear, self-contained work directly. Delegate when context isolation, independent parallel work, a separate worktree, or a different model or provider adds value.',
    effortPolicy: 'Match effort to complexity and the cost of mistakes. For shallow results, try higher supported effort before adding instructions or switching models.',
    reviewPolicy: 'Seek independent review on user request, when required by project rules, or when a fresh perspective could materially reduce remaining risk. Risk signals and retries are evidence, not triggers.',
  },
  balanced: {
    id: 'balanced',
    label: 'Balanced',
    description: 'Use standard routing, effort, and review.',
    scopeGate: 'Handle focused, self-contained tasks directly on main. Delegate when parallel work, context isolation, or cross-model routing helps.',
    effortPolicy: 'T0: low. T1: low–medium. T2: high–xhigh. Escalate effort before switching models.',
    reviewPolicy: 'Require review for security, auth, data risk, or multi-module changes.',
  },
  'token-saver': {
    id: 'token-saver',
    label: 'Token Saver',
    description: 'Limit delegation, effort, and review to work that benefits from them.',
    scopeGate: 'Keep work on main by default. Delegate only when parallelism, worktree isolation, or specialized model routing clearly outweighs the handoff cost.',
    effortPolicy: 'T0 and T1: low. T2: medium–high. Reserve xhigh and max for escalation after failure.',
    reviewPolicy: 'Require review only for security, auth, irreversible data risk, or large cross-module refactors.',
  },
  'quality-first': {
    id: 'quality-first',
    label: 'Quality First',
    description: 'Clean Lead with always-on independent T2 review and higher reasoning effort.',
    scopeGate: 'Main acts as Lead and handles focused work directly. Delegate when context isolation, parallel work, or a different model perspective helps.',
    effortPolicy: 'T0: low. T1: medium. T2: high–xhigh. Allow max for the hardest tasks.',
    reviewPolicy: 'Always delegate independent fresh-context T2 review (prefer a different model family from the implementer) for code changes; separate BLOCKER vs NIT and cap fix loops at 2 rounds.',
  },
}

// Only changed values need migration. Unchanged stock values still match PRESETS.
const legacyDefaults = {
  'lead': {
    scopeGate: [
      'Main sets goals, reviews delegated direction briefs, and coordinates integration. Delegate design, code edits, and review; handle only pure Q&A, policy edits, or trivial 1-2 line fixes directly.',
      'Main sets goals, reviews delegated direction briefs, and coordinates integration. Delegate design, code edits, and review; handle only pure Q&A, policy edits, mechanical Git/CLI, or trivial 1-2 line fixes directly.',
    ],
    effortPolicy: [
      'T0: low. T1: low–medium. T2 (design, complex implementation, review): medium–high. Escalate effort before switching models.',
      'T0: low. T1: low–medium. T2 (design, complex implementation, review): medium–high. Escalate supported reasoning effort before adding instructions or switching models.',
    ],
    reviewPolicy: [
      'Always delegate independent fresh-context review (prefer a different model family from the implementer) for code changes; separate BLOCKER vs NIT and cap fix loops at 2 rounds.',
      'Delegate independent fresh-context T2 review (prefer a different model family from the implementer) when verify reports any risk signal, after any retry (Attempt >= 2), or on user request; separate BLOCKER vs NIT and cap fix loops at 2 rounds.',
    ],
  },
  'balanced': {
    scopeGate: ['Handle simple questions and edits to 1–2 files directly on main.'],
  },
  'token-saver': {
    scopeGate: ['Handle simple questions and edits to up to 3 small files directly on main. Avoid delegating low-value research.'],
  },
  'quality-first': {
    scopeGate: [
      'Delegate multi-file work early and verify with independent review.',
      'Main sets goals, reviews delegated direction briefs, and coordinates integration. Delegate design, code edits, and review; handle only pure Q&A, policy edits, or trivial 1-2 line fixes directly.',
      'Main acts as Lead and handles focused work directly. Delegate when context isolation, parallel work, or a different model perspective helps. Always delegate independent fresh-context T2 review for code changes with higher reasoning effort.',
    ],
    reviewPolicy: ['Require independent T2 review for all non-trivial multi-file or behavior-changing edits.'],
  },
}

export const DEFAULT_POLICY = { preset: 'lead', hosts: ['antigravity'], prefer: [], tightQuota: [], avoid: [] }

const workerLimits = ['allow', 'fallback']
export const PROJECT_FIELDS = ['preset', ...workerLimits, 'prefer', 'tightQuota', 'avoid']

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(value))
}

const exactId = /^[^/*\s,;|=]+(?:\/[^/*\s,;|=]+)+$/

function exactModels(input, field, separator = ',') {
  const values = Array.isArray(input) ? input : [input]
  if (values.some(value => typeof value !== 'string')) throw new Error('Invalid model list for ' + field)
  const ids = values.flatMap(value => value.split(separator)).map(id => id.trim())
  if (ids.length === 1 && /^none$/i.test(ids[0])) return []
  if (ids.some(id => !exactId.test(id))) {
    throw new Error('Expected exact provider/model IDs or none for ' + field)
  }
  return [...new Set(ids)]
}

function matches(patterns, id) {
  return patterns.some(pattern => pattern.endsWith('*') ? id.startsWith(pattern.slice(0, -1)) : id === pattern)
}

function eligibleWorker(policy, id) {
  if (!policy.hosts.length || (policy.allow && !policy.allow.includes(id))) return false
  return !matches(policy.avoid, id)
}

export function workerCandidates(policy, candidates) {
  const eligible = exactModels(candidates, 'candidates').filter(id => eligibleWorker(policy, id))
  return { eligible, fallback: eligible.filter(id => policy.fallback?.includes(id)) }
}

export function routeWorker(policy, providers, { host, candidates, pin, failed, effort } = {}) {
  if (!VALID_HOSTS.includes(host)) throw new Error('Specify the current --host: ' + VALID_HOSTS.join(', '))
  if (pin !== undefined && (typeof pin !== 'string' || !exactId.test(pin))) {
    throw new Error('Expected a single exact --pin provider/model')
  }
  const previous = failed === undefined ? [] : exactModels(failed, 'failed')
  if (failed !== undefined && !previous.length) throw new Error('Expected failed worker IDs')
  if (effort !== undefined && !/^[\w-]+$/.test(effort)) throw new Error('Expected an effort value')
  const blocked = reason => ({ target: null, reason })
  if (!policy.hosts.includes(host)) return blocked('host-disabled')
  if (pin && previous.length) return blocked('pinned-worker')
  if (previous.length && !policy.fallback?.length) return blocked('no-approved-replacement')

  const catalog = new Map()
  for (const provider of providers) {
    if (provider.instanceId.includes('/')) continue
    for (const model of provider.models) {
      const id = provider.instanceId + '/' + model.slug
      if (!exactId.test(id)) continue
      if (catalog.has(id)) catalog.set(id, null)
      else catalog.set(id, model)
    }
  }
  const ids = candidates === undefined ? [...catalog.keys()] : exactModels(candidates, 'candidates')
  if (pin && !ids.includes(pin)) return blocked('pin-unavailable')
  const choices = []
  const excluded = []
  for (const id of pin ? [pin] : ids) {
    const model = catalog.get(id)
    const reserve = matches(policy.tightQuota, id)
    let reason
    if (!eligibleWorker(policy, id)) reason = 'policy'
    else if (previous.includes(id)) reason = 'already-failed'
    else if (previous.length && !policy.fallback.includes(id)) reason = 'not-approved'
    else if (!model) reason = 'unconfirmed-model'
    else if (model.quota.state === 'exhausted') reason = 'exhausted'
    else if (effort && !model.effort?.values.includes(effort)) reason = 'unsupported-effort'
    else if (reserve && !previous.length && !pin) reason = 'reserved'
    if (reason) {
      excluded.push({ id, reason, ...(reason === 'exhausted' ? { quota: model.quota } : {}) })
    } else {
      choices.push({ id, reserve, preferred: matches(policy.prefer, id), quota: model.quota, effort: model.effort })
    }
  }
  choices.sort((a, b) => a.reserve - b.reserve ||
    (a.quota.state === 'unknown') - (b.quota.state === 'unknown') || b.preferred - a.preferred ||
    (b.quota.remainingPercent ?? -1) - (a.quota.remainingPercent ?? -1))
  if (!choices.length) return { ...blocked('no-eligible-worker'), excluded }
  const first = choices[0]
  const slash = first.id.indexOf('/')
  const target = { providerInstanceId: first.id.slice(0, slash), model: first.id.slice(slash + 1) }
  if (effort) target.options = { [first.effort.id]: effort }
  return { target, choices, excluded }
}

export function projectKey(value) {
  if (typeof value !== 'string') throw new Error('Empty project name in override')
  if (/[\r\n]/.test(value)) throw new Error('Invalid project name in override: newlines are not allowed')
  const path = value.trim().replaceAll('\\', '/')
  if (!path) throw new Error('Empty project name in override')
  if (/^(?:[a-z]:)?\/+$/i.test(path)) return path.replace(/\/+$/, '/')
  return path.replace(/\/+$/, '')
}

function normalizeProject(entry) {
  if (!isPlainObject(entry)) throw new Error('Invalid project override entry')
  const result = {}
  for (const [key, value] of Object.entries(entry)) {
    const normKey = key.trim().toLowerCase()
    if (normKey === 'preset') {
      if (typeof value !== 'string' || !Object.hasOwn(PRESETS, value.trim())) throw new Error('Invalid project preset: ' + value)
      result.preset = value.trim()
    } else if (workerLimits.includes(normKey)) {
      if (value === 'inherit') delete result[normKey]
      else result[normKey] = exactModels(value, normKey, /[|,]/)
    } else if (['prefer', 'tight-quota', 'tightquota', 'avoid'].includes(normKey)) {
      if (typeof value !== 'string' && (!Array.isArray(value) || !value.every(item => typeof item === 'string'))) {
        throw new Error('Invalid project override value for ' + key)
      }
      const targetKey = normKey === 'tight-quota' || normKey === 'tightquota' ? 'tightQuota' : normKey
      result[targetKey] = normalizeList([value].flat().flatMap(item => item.split(/[|;]/)))
    } else {
      throw new Error('Unknown project override key: ' + key)
    }
  }
  return result
}

export function normalizeList(input) {
  const items = Array.isArray(input) ? input : [input ?? '']
  const list = items.flatMap(item => item.split(/[,\r\n]/)).map(item => item.trim())
  return [...new Set(list.filter(item => item && !/^(?:none|\(none\))$/i.test(item)))]
}

export function normalizeHosts(input) {
  if (input === null || (typeof input !== 'string' && !Array.isArray(input))) {
    throw new Error(`Invalid policy hosts: ${input}`)
  }
  const normalizedHosts = [...new Set(normalizeList(input).map(host => host === 'gemini' ? 'antigravity' : host))]
  if (normalizedHosts.some(host => !VALID_HOSTS.includes(host))) {
    throw new Error(`Invalid policy hosts: ${input}`)
  }
  return normalizedHosts
}

export function normalizePolicy(input = {}) {
  const { preset, hosts, prefer, tightQuota, avoid, scopeGate, effortPolicy, reviewPolicy } = { ...DEFAULT_POLICY, ...input }
  if (typeof preset !== 'string' || !Object.hasOwn(PRESETS, preset)) {
    throw new Error(`Invalid policy preset: ${preset}`)
  }
  const normalizedHosts = normalizeHosts(hosts)
  const presetDefaults = PRESETS[preset]
  const overrides = {}
  for (const key of workerLimits) {
    if (input?.[key] !== undefined && input[key] !== 'inherit') overrides[key] = exactModels(input[key], key)
  }
  const projects = input?.projects
  if (isPlainObject(projects) && Object.keys(projects).length) {
    overrides.projects = Object.fromEntries(Object.entries(projects).map(([key, entry]) => [projectKey(key), normalizeProject(entry)]))
  }
  for (const [key, value] of [['scopeGate', scopeGate], ['effortPolicy', effortPolicy], ['reviewPolicy', reviewPolicy]]) {
    const trimmed = typeof value === 'string' ? value.trim() : ''
    if (trimmed && trimmed !== presetDefaults[key] && !legacyDefaults[preset][key]?.includes(trimmed)) overrides[key] = trimmed
  }
  return {
    preset,
    hosts: normalizedHosts,
    prefer: normalizeList(prefer),
    tightQuota: normalizeList(tightQuota),
    avoid: normalizeList(avoid),
    ...overrides,
  }
}

function renderProjectOverridesLines(projects) {
  if (!projects) return []
  const lines = ['## Project Overrides', '']
  for (const name of Object.keys(projects).sort()) {
    const entry = projects[name]
    const parts = []
    for (const key of PROJECT_FIELDS) {
      if (!Object.hasOwn(entry, key)) continue
      const value = key === 'preset' ? entry[key] : entry[key].join('|') || 'none'
      parts.push((key === 'tightQuota' ? 'tight-quota' : key) + '=' + value)
    }
    lines.push('- ' + name + ': ' + parts.join(', '))
  }
  return lines
}

export function renderPolicyMd(policy) {
  const { preset, hosts, allow, fallback, prefer, tightQuota, avoid, scopeGate, effortPolicy, reviewPolicy, projects } = normalizePolicy(policy)
  const presetDefaults = PRESETS[preset]
  const lines = [
    '# Orchestrator Routing Policy',
    '',
    'Edit this policy with `t3-lite-orch config` or in chat.',
    '',
    `- Preset: ${preset}`,
    `- Scope Gate: ${scopeGate || presetDefaults.scopeGate}`,
    `- Effort Policy: ${effortPolicy || presetDefaults.effortPolicy}`,
    `- Gate 2 Review: ${reviewPolicy || presetDefaults.reviewPolicy}`,
    `- Hosts: ${hosts.join(', ') || 'none'}`,
    ...(allow ? ['- Allow: ' + (allow.join(', ') || 'none')] : []),
    ...(fallback ? ['- Fallback: ' + (fallback.join(', ') || 'none')] : []),
    `- Prefer: ${prefer.join(', ') || 'none'}`,
    `- Tight-Quota: ${tightQuota.join(', ') || 'none'}`,
    `- Avoid: ${avoid.join(', ') || 'none'}`,
    '',
  ]
  const projectLines = renderProjectOverridesLines(projects)
  if (projectLines.length) {
    lines.push(...projectLines, '')
  }
  return lines.join('\n')
}

const projectOverridesHeading = /^\s*##\s+project overrides\s*$/i
const projectOverrideBullet = /^\s*-\s*(.+):\s+([^:=\s]+\s*=.*)$|^\s*-\s*(.+?):(?![\\/])\s*(.*?)\s*$/
const policyField = /^(\s*-\s*(Preset|Scope Gate|Effort Policy|Gate 2 Review|Hosts|Allow|Fallback|Prefer|Tight-Quota|Avoid)\s*:\s*)(.*?)(\s*)$/i
const fieldMap = {
  preset: 'preset',
  'scope gate': 'scopeGate',
  'effort policy': 'effortPolicy',
  'gate 2 review': 'reviewPolicy',
  hosts: 'hosts',
  allow: 'allow',
  fallback: 'fallback',
  prefer: 'prefer',
  'tight-quota': 'tightQuota',
  avoid: 'avoid',
}

export function upgradeLegacyPolicyMd(rawText, preset) {
  if (!Object.hasOwn(legacyDefaults, preset)) return rawText
  let inProjects = false
  return rawText.replace(/[^\r\n]+/g, line => {
    if (/^\s*#{1,6}\s/.test(line)) inProjects = projectOverridesHeading.test(line)
    if (inProjects) return line
    const match = line.match(policyField)
    if (!match) return line
    const key = fieldMap[match[2].toLowerCase()]
    return legacyDefaults[preset][key]?.includes(match[3])
      ? match[1] + PRESETS[preset][key] + match[4]
      : line
  })
}

function policyLines(text) {
  let inProjects = false
  let inHeader = true
  let started = false
  return text.split(/\r?\n/).map(line => {
    if (/^\s*#{1,6}\s/.test(line)) {
      inProjects = projectOverridesHeading.test(line)
      if (started || /^\s*##/.test(line)) inHeader = false
      started = true
    }
    const match = inProjects ? null : line.match(policyField)
    if (match) started = true
    const field = match && fieldMap[match[2].toLowerCase()]
    // Examples in other sections must never authorize a worker replacement.
    const key = !inHeader && workerLimits.includes(field) ? null : field
    return { line, inHeader, inProjects, key, value: match?.[3] }
  })
}

export function updatePolicyFieldsMd(rawText, policy) {
  if (!rawText) return renderPolicyMd(policy)
  const eol = rawText.includes('\r\n') ? '\r\n' : '\n'
  const fields = renderPolicyMd({ ...policy, projects: undefined }).split('\n').filter(line => policyField.test(line))
  const lines = policyLines(rawText)
  const first = lines.findIndex(({ key, inHeader }) => key || !inHeader)
  const kept = lines.filter(({ key }) => !key).map(({ line }) => line)
  kept.splice(first < 0 ? kept.length : first, 0, ...fields)
  return kept.join(eol)
}

export function updatePolicyProjectOverridesMd(rawText, policy) {
  const normalized = normalizePolicy(policy)
  if (!rawText) return renderPolicyMd(normalized)
  const eol = rawText.includes('\r\n') ? '\r\n' : '\n'
  const lines = rawText.replace(/\r\n/g, '\n').split('\n')
  if (lines.at(-1) === '') lines.pop()

  const sections = []
  for (let i = 0; i < lines.length; i++) {
    if (projectOverridesHeading.test(lines[i])) {
      let end = lines.length
      for (let j = i + 1; j < lines.length; j++) {
        if (/^\s*#{1,6}\s/.test(lines[j])) {
          end = j
          break
        }
      }
      sections.push([i, end])
      i = end - 1
    }
  }

  const projectLines = renderProjectOverridesLines(normalized.projects)
  let nextLines
  if (sections.length > 0) {
    const preservedNotes = []
    for (const [start, end] of sections) {
      const sectionNotes = []
      for (let i = start + 1; i < end; i++) {
        const line = lines[i]
        if (projectOverrideBullet.test(line)) continue
        if (!line.trim()) {
          if (sectionNotes.length && sectionNotes.at(-1) !== '') sectionNotes.push('')
        } else {
          sectionNotes.push(line)
        }
      }
      while (sectionNotes.length && sectionNotes.at(-1) === '') sectionNotes.pop()
      if (sectionNotes.length) {
        if (preservedNotes.length) preservedNotes.push('')
        preservedNotes.push(...sectionNotes)
      }
    }
    const replacement = projectLines.length
      ? [...projectLines, ...(preservedNotes.length ? ['', ...preservedNotes] : [])]
      : preservedNotes
    const chunks = []
    let cursor = 0
    sections.forEach(([start, end], idx) => {
      const before = lines.slice(cursor, start)
      while (before.length && before[0] === '') before.shift()
      while (before.length && before.at(-1) === '') before.pop()
      if (before.length) chunks.push(before.join('\n'))
      if (idx === 0 && replacement.length) chunks.push(replacement.join('\n'))
      cursor = end
    })
    const tail = lines.slice(cursor)
    while (tail.length && tail[0] === '') tail.shift()
    while (tail.length && tail.at(-1) === '') tail.pop()
    if (tail.length) chunks.push(tail.join('\n'))
    nextLines = chunks.join('\n\n')
  } else {
    while (lines.length && lines.at(-1) === '') lines.pop()
    if (projectLines.length) {
      nextLines = (lines.length ? lines.join('\n') + '\n\n' : '') + projectLines.join('\n')
    } else {
      nextLines = lines.join('\n')
    }
  }
  return (nextLines ? nextLines + '\n' : '').replace(/\n/g, eol)
}

export function parsePolicyMd(text, { requireHosts = false } = {}) {
  const policy = {}
  for (const { line, inProjects, key, value } of policyLines(text)) {
    if (inProjects) {
      const match = line.match(/^\s*-\s*(.+):\s+([^:=\s]+\s*=.*)$/)
        || line.match(/^\s*-\s*(.+?):(?![\\/])\s*(.*?)\s*$/)
      if (!match) continue
      const name = projectKey(match[1])
      const entry = Object.create(null)
      for (const part of match[2] ? match[2].split(',') : []) {
        const trimmed = part.trim()
        const index = trimmed.indexOf('=')
        if (index <= 0) throw new Error('Invalid project override: ' + trimmed)
        const field = trimmed.slice(0, index).trim().toLowerCase()
        if (workerLimits.includes(field) && Object.hasOwn(entry, field)) throw new Error('Duplicate ' + field + ' for ' + name)
        entry[field] = trimmed.slice(index + 1).trim()
      }
      policy.projects ??= Object.create(null)
      const previous = policy.projects[name]
      if (previous && workerLimits.some(field => field in previous || field in entry)) {
        throw new Error('Duplicate project with worker limits: ' + name)
      }
      policy.projects[name] = entry
      continue
    }
    if (workerLimits.includes(key) && Object.hasOwn(policy, key)) throw new Error('Duplicate policy field: ' + key)
    if (key) policy[key] = value
  }
  if (requireHosts && !policy.hosts?.split(',').some(host => host.trim())) {
    throw new Error('Policy requires an explicit Hosts field (use none to pause).')
  }
  return normalizePolicy(policy)
}

export function resolvePolicyForProject(policy, projectPath, { caseInsensitive = process.platform === 'win32', mainWorktree, canonicalPath } = {}) {
  const normalized = normalizePolicy(policy)
  if (!projectPath) return normalized
  const { projects = {}, ...base } = normalized
  const keys = Object.keys(projects)
  const pathKeys = keys.filter(key => key.includes('/'))
  const baseKeys = keys.filter(key => !key.includes('/'))
  function matchingEntries(project) {
    const targetPath = projectKey(project)
    const basename = targetPath.split('/').at(-1)
    const allowFold = caseInsensitive || /^[a-z]:\//i.test(targetPath)
    const lookup = (list, value) => list.find(key => key === value)
      ?? (allowFold ? list.find(key => key.toLowerCase() === value.toLowerCase()) : undefined)
    const exact = lookup(pathKeys, targetPath)
    const canonical = canonicalPath?.(project)
    const byPath = exact ?? (canonical ? pathKeys.find(key => canonicalPath(key) === canonical) : undefined)
    const byName = lookup(baseKeys, basename)
      ?? (canonical ? lookup(baseKeys, projectKey(canonical).split('/').at(-1)) : undefined)
    return [byPath, byName].filter(key => key !== undefined).map(key => projects[key])
  }
  const fallbacks = Array.isArray(mainWorktree) ? mainWorktree : mainWorktree ? [mainWorktree] : []
  const entries = keys.length ? [projectPath, ...fallbacks].flatMap(matchingEntries) : []
  const [entry = {}] = entries
  if (entry.preset) {
    delete base.scopeGate
    delete base.effortPolicy
    delete base.reviewPolicy
  }
  const effective = { ...base, ...entry }
  // More specific presets must never widen worker limits set by another matching scope.
  for (const key of workerLimits) {
    const lists = [base, ...entries].map(scope => scope[key]).filter(Boolean)
    if (lists.length) effective[key] = lists.reduce((left, right) => left.filter(id => right.includes(id)))
  }
  if (effective.fallback) effective.fallback = effective.fallback.filter(id => eligibleWorker(effective, id))
  return normalizePolicy(effective)
}

function resolveCanonicalKey(canonicalPath, targetKey, rawKey) {
  const direct = canonicalPath(targetKey)
  const resolved = direct === undefined && typeof rawKey === 'string' && rawKey !== targetKey ? canonicalPath(rawKey) : direct
  return typeof resolved === 'string' && resolved.trim() ? projectKey(resolved) : resolved
}

function findProjectOverrideKey(projects, targetKey, rawKey, { caseInsensitive = process.platform === 'win32', canonicalPath } = {}) {
  if (!projects) return null
  const isPathKey = targetKey.includes('/')
  const candidates = Object.keys(projects).filter(existingKey => existingKey.includes('/') === isPathKey)
  const exact = candidates.find(existingKey => existingKey === targetKey)
  if (exact !== undefined) return exact
  const allowFold = caseInsensitive || /^[a-z]:\//i.test(targetKey)
  if (allowFold) {
    const lower = targetKey.toLowerCase()
    const folded = candidates.find(existingKey => existingKey.toLowerCase() === lower)
    if (folded !== undefined) return folded
  }
  if (isPathKey && typeof canonicalPath === 'function') {
    const canonical = resolveCanonicalKey(canonicalPath, targetKey, rawKey)
    if (canonical) {
      const alias = candidates.find(existingKey => resolveCanonicalKey(canonicalPath, existingKey) === canonical)
      if (alias !== undefined) return alias
    }
  }
  return null
}

export function setProjectOverride(policy, key, patch, { caseInsensitive = process.platform === 'win32', canonicalPath } = {}) {
  const normalized = normalizePolicy(policy)
  const targetKey = projectKey(key)
  if (!isPlainObject(patch) || Object.keys(patch).length === 0) {
    throw new Error('Project override patch must be a non-empty plain object')
  }
  const matchedKey = findProjectOverrideKey(normalized.projects, targetKey, key, { caseInsensitive, canonicalPath })
  const entryKey = matchedKey ?? targetKey
  const entry = normalizeProject({ ...normalized.projects?.[entryKey], ...patch })
  if (!Object.keys(entry).length) return removeProjectOverride(normalized, entryKey, { caseInsensitive, canonicalPath }).policy
  const nextProjects = { ...normalized.projects, [entryKey]: entry }
  return normalizePolicy({ ...normalized, projects: nextProjects })
}

export function removeProjectOverride(policy, key, { caseInsensitive = process.platform === 'win32', canonicalPath } = {}) {
  const normalized = normalizePolicy(policy)
  const targetKey = projectKey(key)
  const matchedKey = findProjectOverrideKey(normalized.projects, targetKey, key, { caseInsensitive, canonicalPath })
  if (matchedKey === null) {
    return { policy: normalized, removed: false, matchedKey: null }
  }
  const { [matchedKey]: _, ...remainingProjects } = normalized.projects
  const { projects: _projects, ...basePolicy } = normalized
  const nextPolicy = Object.keys(remainingProjects).length > 0
    ? normalizePolicy({ ...basePolicy, projects: remainingProjects })
    : normalizePolicy(basePolicy)
  return { policy: nextPolicy, removed: true, matchedKey }
}

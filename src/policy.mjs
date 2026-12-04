export const VALID_HOSTS = ['antigravity', 'claude', 'codex']

export const PRESETS = {
  balanced: {
    id: 'balanced',
    label: 'Balanced',
    description: 'Use standard routing, effort, and review.',
    scopeGate: 'Handle simple questions and edits to 1–2 files directly on main.',
    effortPolicy: 'T0: low. T1: low–medium. T2: high–xhigh. Escalate effort before switching models.',
    reviewPolicy: 'Require review for security, auth, data risk, or multi-module changes.',
  },
  'token-saver': {
    id: 'token-saver',
    label: 'Token Saver',
    description: 'Limit delegation, effort, and review to work that benefits from them.',
    scopeGate: 'Handle simple questions and edits to up to 3 small files directly on main. Avoid delegating low-value research.',
    effortPolicy: 'T0 and T1: low. T2: medium–high. Reserve xhigh and max for escalation after failure.',
    reviewPolicy: 'Require review only for security, auth, irreversible data risk, or large cross-module refactors.',
  },
  'quality-first': {
    id: 'quality-first',
    label: 'Quality First',
    description: 'Delegate early and verify changes independently.',
    scopeGate: 'Delegate multi-file work early and verify with independent review.',
    effortPolicy: 'T0: low. T1: medium. T2: high–xhigh. Allow max for the hardest tasks.',
    reviewPolicy: 'Require independent T2 review for all non-trivial multi-file or behavior-changing edits.',
  },
}

export const DEFAULT_POLICY = { preset: 'balanced', hosts: ['antigravity'], prefer: [], tightQuota: [], avoid: [] }

export function normalizeList(input) {
  const items = Array.isArray(input) ? input : [input ?? '']
  const list = items.flatMap(item => item.split(',')).map(item => item.trim())
  return [...new Set(list.filter(item => item && !/^(?:none|\(none\))$/i.test(item)))]
}

export function normalizePolicy(input = {}) {
  const { preset, hosts, prefer, tightQuota, avoid, scopeGate, effortPolicy, reviewPolicy } = { ...DEFAULT_POLICY, ...input }
  if (typeof preset !== 'string' || !Object.hasOwn(PRESETS, preset)) {
    throw new Error(`Invalid policy preset: ${preset}`)
  }
  if (hosts === null || (typeof hosts !== 'string' && !Array.isArray(hosts))) {
    throw new Error(`Invalid policy hosts: ${hosts}`)
  }
  const normalizedHosts = [...new Set(normalizeList(hosts).map(host => host === 'gemini' ? 'antigravity' : host))]
  if (normalizedHosts.some(host => !VALID_HOSTS.includes(host))) {
    throw new Error(`Invalid policy hosts: ${hosts}`)
  }
  const presetDefaults = PRESETS[preset]
  const overrides = {}
  for (const [key, value] of [['scopeGate', scopeGate], ['effortPolicy', effortPolicy], ['reviewPolicy', reviewPolicy]]) {
    const trimmed = typeof value === 'string' ? value.trim() : ''
    if (trimmed && trimmed !== presetDefaults[key]) overrides[key] = trimmed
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

export function renderPolicyMd(policy) {
  const { preset, hosts, prefer, tightQuota, avoid, scopeGate, effortPolicy, reviewPolicy } = normalizePolicy(policy)
  const presetDefaults = PRESETS[preset]
  return [
    '# Orchestrator Routing Policy',
    '',
    'Edit this policy with `t3-lite-orch config` or in chat.',
    '',
    `- Preset: ${preset}`,
    `- Scope Gate: ${scopeGate || presetDefaults.scopeGate}`,
    `- Effort Policy: ${effortPolicy || presetDefaults.effortPolicy}`,
    `- Gate 2 Review: ${reviewPolicy || presetDefaults.reviewPolicy}`,
    `- Hosts: ${hosts.join(', ') || 'none'}`,
    `- Prefer: ${prefer.join(', ') || 'none'}`,
    `- Tight-Quota: ${tightQuota.join(', ') || 'none'}`,
    `- Avoid: ${avoid.join(', ') || 'none'}`,
    '',
  ].join('\n')
}

export function parsePolicyMd(text) {
  const policy = {}
  const fieldMap = {
    preset: 'preset',
    'scope gate': 'scopeGate',
    'effort policy': 'effortPolicy',
    'gate 2 review': 'reviewPolicy',
    hosts: 'hosts',
    prefer: 'prefer',
    'tight-quota': 'tightQuota',
    avoid: 'avoid',
  }
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*-\s*(Preset|Scope Gate|Effort Policy|Gate 2 Review|Hosts|Prefer|Tight-Quota|Avoid)\s*:\s*(.*?)\s*$/i)
    if (!match) continue
    policy[fieldMap[match[1].toLowerCase()]] = match[2]
  }
  return normalizePolicy(policy)
}

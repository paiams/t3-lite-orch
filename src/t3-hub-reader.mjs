import { spawnSync } from 'node:child_process'
import { lstatSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parentPort, workerData } from 'node:worker_threads'
import { hubQuota } from './t3-discovery.mjs'

const root = join(homedir(), '.t3')
const win = process.platform === 'win32'

function sessionCommand(args) {
  const options = {
    cwd: win ? join(root, 'bin') : homedir(), env: { ...process.env, T3CODE_HOME: root },
    encoding: 'utf8', timeout: 5000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
  }
  const result = win
    ? spawnSync('cmd.exe', ['/d', '/s', '/c', '.\\t3.cmd auth session ' + args.join(' ')], options)
    : spawnSync('t3', ['auth', 'session', ...args], options)
  if (result.status !== 0) throw Error('T3 CLI unavailable')
  return result.stdout
}

function subscribe(port, ticket) {
  // T3 protocol 2 sends hub snapshots separately from the initial server configuration.
  const ws = new WebSocket('ws://127.0.0.1:' + port + '/ws?orchestrationProtocol=2&wsTicket=' + encodeURIComponent(ticket))
  return new Promise((resolve, reject) => {
    const timer = setTimeout(reject, 5000)
    ws.onerror = ws.onclose = () => reject()
    ws.onopen = () => ws.send(JSON.stringify({
      _tag: 'Request', id: '1', tag: 'subscribeServerConfig', headers: [],
      payload: { usageLimitSources: true, omitKeybindings: true, workspaceSnapshotsOnDemand: true, providerCatalogsOnDemand: true },
    }))
    ws.onmessage = ({ data }) => {
      try {
        const frame = JSON.parse(data)
        if (frame._tag !== 'Chunk' || frame.requestId !== '1') return reject()
        ws.send(JSON.stringify({ _tag: 'Ack', requestId: '1' }))
        const update = frame.values.find(event => event.type === 'usageLimitSourcesUpdated')
        if (update) {
          clearTimeout(timer)
          resolve(update.payload.sources)
        }
      } catch { reject() }
    }
  }).finally(() => {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ _tag: 'Interrupt', requestId: '1', interruptors: [] }))
    ws.close()
  })
}

async function readQuotas() {
  const runtime = join(root, 'userdata', 'server-runtime.json')
  if (!lstatSync(join(root, 'userdata')).isDirectory() || !lstatSync(runtime).isFile()) return
  const { origin, port, pid } = JSON.parse(readFileSync(runtime, 'utf8'))
  if (!Number.isInteger(port) || port < 1 || port > 65535 || origin !== 'http://127.0.0.1:' + port) return
  if (!Number.isInteger(pid) || pid <= 0) return
  process.kill(pid, 0)
  const access = JSON.parse(sessionCommand(['issue', '--scope', 'orchestration:read', '--ttl', '30s', '--label', 't3-lite-orch', '--json']))
  try {
    if (access.scopes?.join() !== 'orchestration:read' || !access.token) return
    const response = await fetch(origin + '/api/auth/websocket-ticket/rpc', {
      method: 'POST', headers: { authorization: 'Bearer ' + access.token },
      redirect: 'error', signal: AbortSignal.timeout(3000),
    })
    if (!response.ok) return
    const { ticket } = await response.json()
    if (!ticket) return
    const sources = await subscribe(port, ticket)
    return workerData.map(({ hub, driver, slug }) => hubQuota(sources, hub, driver, slug))
  } finally {
    if (typeof access.sessionId === 'string' && /^\w[\w:-]*$/.test(access.sessionId)) sessionCommand(['revoke', access.sessionId])
  }
}

// Only aggregate quota data leaves this worker. Never forward CLI or transport errors.
parentPort.postMessage(await readQuotas().catch(() => null))

import { EventEmitter } from 'events'
import { networkInterfaces } from 'os'
import { app, powerMonitor } from 'electron'
import { WebSocket, WebSocketServer } from 'ws'
import { Cipher } from './crypto'
import { pressKey, typeText } from './keyboard'
import { loadRevocations, type Revocation } from './revocations'

export type Connection = 'offline' | 'waiting' | 'connected'

// Port the phone uses to reach this Mac directly when both are on the same network.
// The development build uses a different port, so it can run next to the installed app.
const LOCAL_PORT = app.isPackaged ? 47821 : 47822

const log = (...args: unknown[]): void => console.log('[typelink]', ...args)

// Addresses of real Wi-Fi/Ethernet adapters (en0, en1, ...)
const lanAddresses = (): string[] =>
  Object.entries(networkInterfaces())
    .filter(([name]) => /^en\d+$/.test(name))
    .flatMap(([, list]) =>
      (list ?? []).filter((i) => i.family === 'IPv4' && !i.internal).map((i) => i.address)
    )
    .sort()

const networkSignature = (): string => lanAddresses().join(',')

// Events: 'connection' (Connection), 'verified', 'unpair', 'online' (joined the relay)
export class RelayClient extends EventEmitter {
  private relayCipher: Cipher
  private localCipher: Cipher // separate replay tracking for the direct path
  private ws: WebSocket | null = null
  private local: WebSocketServer | null = null
  private localPeers = new Set<WebSocket>() // direct connections that proved they hold the key
  private lastReplay = new WeakMap<WebSocket, number>()
  private retryTimer?: NodeJS.Timeout
  private ticker?: NodeJS.Timeout
  private stopped = false
  private relayOnline = false // we are connected to the relay
  private phonePresent = false // the relay says the phone is in our session
  private lastLocalSignal = 0 // last genuine message that came directly from the phone
  private verified = false
  private connection: Connection = 'offline'
  private sig = ''
  private onResume = (): void => {
    log('woke from sleep, reconnecting')
    this.reconnectNow()
  }

  constructor(
    private url: string,
    private session: string,
    key: string
  ) {
    super()
    this.relayCipher = new Cipher(key)
    this.localCipher = new Cipher(key)
  }

  start(): void {
    this.stopped = false
    this.sig = networkSignature()
    this.startLocal()
    this.connect()
    this.ticker = setInterval(() => this.tick(), 1000)
    powerMonitor.on('resume', this.onResume)
  }

  // Resolves once the direct port is free again, so a new client can reuse it straight away
  stop(): Promise<void> {
    this.stopped = true
    clearTimeout(this.retryTimer)
    clearInterval(this.ticker)
    powerMonitor.removeListener('resume', this.onResume)
    this.ws?.terminate()
    const local = this.local
    this.local = null
    this.localPeers.clear()
    if (!local) return Promise.resolve()
    local.clients.forEach((c) => c.terminate())
    return new Promise((resolve) => {
      const giveUp = setTimeout(resolve, 1000)
      local.close(() => {
        clearTimeout(giveUp)
        resolve()
      })
    })
  }

  // Send an encrypted "revoked" notice to the paired phone on every path that works right now
  revokePhone(blob: object): Promise<void> {
    log(`revoking the phone: direct connections = ${this.localPeers.size}, relay = ${this.phonePresent}`)
    const text = JSON.stringify(blob)
    let sent = false
    if (this.phonePresent && this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(text)
      sent = true
    }
    for (const peer of this.localPeers) {
      if (peer.readyState === WebSocket.OPEN) {
        peer.send(text)
        sent = true
      }
    }
    return sent ? new Promise((resolve) => setTimeout(resolve, 500)) : Promise.resolve()
  }

  // Leave saved revocation notices on the relay, for phones that were not reachable earlier
  postTombstones(list: Revocation[]): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return
    for (const r of list) {
      this.ws.send(JSON.stringify({ type: 'tombstone', session: r.session, blob: r.blob }))
    }
  }

  private setConnection(): void {
    const localAlive = Date.now() - this.lastLocalSignal < 4000
    const next: Connection = localAlive
      ? 'connected'
      : !this.relayOnline
        ? 'offline'
        : this.phonePresent
          ? 'connected'
          : 'waiting'
    if (next !== this.connection) {
      this.connection = next
      log('status:', next)
      this.emit('connection', next)
    }
  }

  private reconnectNow(): void {
    this.ws?.terminate() // the close handler reconnects
  }

  // Runs every second: notices a real Wi-Fi/Ethernet change, and expires the direct-path status
  private tick(): void {
    const sig = networkSignature()
    if (sig !== this.sig) {
      log('network changed:', this.sig || '(none)', '->', sig || '(none)')
      this.sig = sig
      this.reconnectNow()
    }
    this.setConnection()
  }

  // A phone that used an old key asks us something we cannot read: hand it our saved notices
  private replayNotices(ws: WebSocket): void {
    const now = Date.now()
    if (now - (this.lastReplay.get(ws) ?? 0) < 3000) return
    this.lastReplay.set(ws, now)
    const list = loadRevocations().slice(-10)
    if (list.length === 0) return
    log(`a direct connection used an old key: sending ${list.length} revocation notice(s)`)
    for (const r of list) {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(r.blob))
    }
  }

  // Direct path: the phone connects here when both are on the same network
  private startLocal(): void {
    const wss = new WebSocketServer({ port: LOCAL_PORT, maxPayload: 4096 })
    wss.on('connection', (ws) => {
      ws.on('message', (raw) => {
        let msg: Record<string, unknown>
        try {
          msg = JSON.parse(raw.toString())
        } catch {
          return
        }
        // Anyone on the network can connect here, so only encrypted messages are ever acted on
        if (msg.type === 'enc') {
          const ok = this.handleEncrypted(ws, msg, 'local')
          if (!ok) this.replayNotices(ws)
        }
      })
      ws.on('close', () => this.localPeers.delete(ws))
      ws.on('error', () => {})
    })
    wss.on('error', (err) => log('direct server error:', err.message))
    this.local = wss
    log('direct path listening on port', LOCAL_PORT)
  }

  private connect(): void {
    if (this.stopped) return
    clearTimeout(this.retryTimer)
    const ws = new WebSocket(this.url)
    this.ws = ws

    // If nothing arrives from the relay for 20 seconds, assume the connection died
    let watchdog: NodeJS.Timeout
    const arm = (): void => {
      clearTimeout(watchdog)
      watchdog = setTimeout(() => {
        log('no signal from the relay for 20 s, reconnecting')
        ws.terminate()
      }, 20000)
    }
    arm()

    ws.on('open', () => {
      arm()
      log('connected to the relay')
      ws.send(JSON.stringify({ type: 'join', session: this.session, role: 'mac' }))
    })
    ws.on('ping', arm) // the relay pings every 5 seconds
    ws.on('message', (raw) => {
      arm()
      this.onRelayMessage(ws, raw.toString())
    })
    ws.on('close', (code, reason) => {
      clearTimeout(watchdog)
      if (this.ws !== ws || this.stopped) return
      log('relay connection closed, code', code, reason.toString() || '(no reason)')
      this.relayOnline = false
      this.phonePresent = false
      this.setConnection()
      this.retryTimer = setTimeout(() => this.connect(), 1000)
    })
    ws.on('error', (err) => log('relay error:', err.message))
  }

  private onRelayMessage(ws: WebSocket, raw: string): void {
    let msg: Record<string, unknown>
    try {
      msg = JSON.parse(raw)
    } catch {
      return
    }

    if (msg.type === 'joined') {
      this.relayOnline = true
      this.phonePresent = false // if the phone is already there, peer_connected follows right away
      this.setConnection()
      this.emit('online')
      return
    }
    if (msg.type === 'peer_connected') {
      this.phonePresent = true
      this.setConnection()
      return
    }
    if (msg.type === 'peer_disconnected') {
      this.phonePresent = false
      this.setConnection()
      return
    }
    if (msg.type === 'enc') this.handleEncrypted(ws, msg, 'relay')
  }

  // Handles a message from the phone, whichever path it arrived on.
  // Returns false when the message could not be decrypted with our current key.
  private handleEncrypted(
    ws: WebSocket,
    msg: Record<string, unknown>,
    via: 'relay' | 'local'
  ): boolean {
    // Only messages encrypted with our key count as coming from the real phone
    const data = (via === 'local' ? this.localCipher : this.relayCipher).decrypt(msg)
    if (!data) return false

    if (via === 'local') {
      this.localPeers.add(ws)
      this.lastLocalSignal = Date.now()
      this.setConnection()
    }
    if (!this.verified) {
      this.verified = true
      this.emit('verified')
    }

    // The phone asks "are you there?" and we answer, and tell it how to reach us directly
    if (data.type === 'hello' && typeof data.id === 'string') {
      ws.send(
        JSON.stringify(
          this.relayCipher.encrypt({ type: 'ack', id: data.id, ips: lanAddresses(), port: LOCAL_PORT })
        )
      )
      return true
    }
    // The user tapped "Unpair" on the phone
    if (data.type === 'unpair') {
      this.emit('unpair')
      return true
    }

    // How long the keystroke took to get here (both clocks must be right, so it is approximate)
    const age = typeof data.ts === 'number' ? Date.now() - data.ts : -1
    if (data.type === 'text' && typeof data.value === 'string') {
      log(`text arrived ${age} ms after the phone sent it (${via})`)
      typeText(data.value)
    } else if (data.type === 'key' && typeof data.key === 'string') {
      log(`key arrived ${age} ms after the phone sent it (${via})`)
      pressKey(data.key, data.modifiers)
    }
    return true
  }
}
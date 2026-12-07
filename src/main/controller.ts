import { EventEmitter } from 'events'
import { toDataURL } from 'qrcode'
import { RELAY_URL } from './config'
import { Cipher } from './crypto'
import { diagnose, type Reason } from './diagnose'
import { loadPairing, markPaired, resetPairing, type Pairing } from './pairing'
import { hasAccessibility } from './permissions'
import { RelayClient, type Connection } from './relay'
import { addRevocation, loadRevocations } from './revocations'

export interface TypeLinkState {
  connection: Connection
  paired: boolean
  qr: string | null // only set when a phone still has to scan AND pairing can work right now
  accessibility: boolean // is TypeLink allowed to type?
  reason: Reason // why we are offline, when we are
}

// Emits 'state' (TypeLinkState) whenever something the UI shows changes
export class Controller extends EventEmitter {
  private pairing: Pairing = loadPairing()
  private relay: RelayClient | null = null
  private connection: Connection = 'offline'
  private qr: string | null = null
  private accessibility = hasAccessibility()
  private reason: Reason = 'ok'
  private offlineTicks = 0
  private diagnosing = false
  private lastRotate = 0
  private timer?: NodeJS.Timeout

  async start(): Promise<void> {
    await this.refreshQr()
    await this.startRelay()
    this.timer = setInterval(() => this.poll(), 1000)
  }

  stop(): void {
    clearInterval(this.timer)
    void this.relay?.stop()
  }

  getState(): TypeLinkState {
    // A code that cannot complete a pairing right now is never shown
    const showQr = !this.pairing.paired && this.connection !== 'offline'
    return {
      connection: this.connection,
      paired: this.pairing.paired,
      qr: showQr ? this.qr : null,
      accessibility: this.accessibility,
      reason: this.reason
    }
  }

  // "Pair a new phone": revoke the current phone for good, then start fresh
  async newPairing(): Promise<void> {
    const old = this.pairing
    console.log('[typelink] pairing a new phone; revoking the old one (paired =', old.paired + ')')
    const notice = new Cipher(old.key).encrypt({ type: 'revoked' })
    // Saved first, so a phone that misses the live message still finds out later
    if (old.paired) addRevocation({ session: old.session, blob: notice, at: Date.now() })
    await this.relay?.revokePhone(notice) // live delivery, over the direct path and the relay
    await this.rotate()
  }

  // New session and key, new QR code, new relay connection
  private async rotate(): Promise<void> {
    this.lastRotate = Date.now()
    this.pairing = resetPairing()
    this.connection = 'offline'
    this.reason = 'ok'
    this.offlineTicks = 0
    await this.refreshQr()
    await this.startRelay()
    this.emitState()
  }

  // Runs every second: watches the permission, and explains why we are offline
  private poll(): void {
    const access = hasAccessibility()
    if (access !== this.accessibility) {
      this.accessibility = access
      this.emitState()
    }

    if (this.connection !== 'offline') {
      this.offlineTicks = 0
      if (this.reason !== 'ok') {
        this.reason = 'ok'
        this.emitState()
      }
      return
    }

    // After 3 seconds offline, work out why, then look again every 5 seconds
    this.offlineTicks++
    if (this.offlineTicks >= 3 && (this.offlineTicks - 3) % 5 === 0 && !this.diagnosing) {
      this.diagnosing = true
      diagnose()
        .then((r) => {
          if (this.connection === 'offline' && r !== this.reason) {
            this.reason = r
            this.emitState()
          }
        })
        .finally(() => {
          this.diagnosing = false
        })
    }
  }

  private async startRelay(): Promise<void> {
    const previous = this.relay
    this.relay = null
    await previous?.stop() // wait until its direct port is free before opening the next one

    const relay = new RelayClient(RELAY_URL, this.pairing.session, this.pairing.key)
    relay.on('connection', (c: Connection) => {
      if (this.relay !== relay) return
      this.connection = c
      this.emitState()
    })
    relay.on('verified', () => {
      if (this.relay !== relay) return
      if (!this.pairing.paired) {
        this.pairing = markPaired(this.pairing)
        this.emitState()
      }
    })
    relay.on('unpair', () => {
      if (this.relay !== relay) return
      if (Date.now() - this.lastRotate < 3000) return // ignore a duplicate request
      void this.rotate() // the phone unpaired itself: show a fresh QR code
    })
    relay.on('online', () => {
      if (this.relay !== relay) return
      // Every time we reach the relay, make sure it holds our saved revocation notices
      relay.postTombstones(loadRevocations())
    })
    this.relay = relay
    relay.start()
  }

  private async refreshQr(): Promise<void> {
    const payload = JSON.stringify({ r: RELAY_URL, s: this.pairing.session, k: this.pairing.key })
    this.qr = await toDataURL(payload, { margin: 1, width: 280, errorCorrectionLevel: 'M' })
  }

  private emitState(): void {
    this.emit('state', this.getState())
  }
}
import { app, safeStorage } from 'electron'
import { randomBytes } from 'crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'

export interface Pairing {
  session: string // random room ID on the relay
  key: string // secret key (base64), shared with the phone through the QR code
  paired: boolean // has a phone ever connected with this key?
}

// What is written to disk: the key is encrypted by the operating system when possible
interface Stored {
  session: string
  paired: boolean
  keyEnc?: string // key protected by the macOS Keychain / Windows data protection
  key?: string // plain key, only if the system cannot protect it
}

const file = (): string => join(app.getPath('userData'), 'pairing.json')

function seal(key: string): Pick<Stored, 'keyEnc' | 'key'> {
  if (safeStorage.isEncryptionAvailable()) {
    return { keyEnc: safeStorage.encryptString(key).toString('base64') }
  }
  console.warn('[typelink] secure storage is not available here; the key is stored unprotected')
  return { key }
}

function unseal(s: Stored): string | null {
  try {
    if (s.keyEnc) return safeStorage.decryptString(Buffer.from(s.keyEnc, 'base64'))
    if (s.key) return s.key
  } catch (err) {
    console.error('[typelink] could not read the stored key:', (err as Error).message)
  }
  return null
}

function save(p: Pairing): void {
  const stored: Stored = { session: p.session, paired: p.paired, ...seal(p.key) }
  mkdirSync(app.getPath('userData'), { recursive: true })
  writeFileSync(file(), JSON.stringify(stored), { mode: 0o600 })
}

function create(): Pairing {
  const p: Pairing = {
    session: randomBytes(16).toString('hex'),
    key: randomBytes(32).toString('base64'),
    paired: false
  }
  save(p)
  return p
}

export function loadPairing(): Pairing {
  try {
    if (existsSync(file())) {
      const s = JSON.parse(readFileSync(file(), 'utf8')) as Stored
      const key = typeof s.session === 'string' ? unseal(s) : null
      if (key) {
        const p: Pairing = { session: s.session, key, paired: s.paired === true }
        // An older plain-text pairing gets protected the first time we can
        if (!s.keyEnc && safeStorage.isEncryptionAvailable()) save(p)
        return p
      }
    }
  } catch {
    // fall through and create a fresh pairing
  }
  return create()
}

export function markPaired(p: Pairing): Pairing {
  const next = { ...p, paired: true }
  save(next)
  return next
}

export function resetPairing(): Pairing {
  return create()
}
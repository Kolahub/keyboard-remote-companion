import nacl from 'tweetnacl'

const MAX_AGE_MS = 5 * 60 * 1000

export class Cipher {
  private key: Uint8Array
  private lastTs = 0

  constructor(keyB64: string) {
    this.key = new Uint8Array(Buffer.from(keyB64, 'base64'))
  }

  // Returns the message only if it is genuine, untampered and fresh
  decrypt(msg: Record<string, unknown>): Record<string, unknown> | null {
    try {
      if (typeof msg.n !== 'string' || typeof msg.c !== 'string') return null
      const nonce = new Uint8Array(Buffer.from(msg.n, 'base64'))
      if (nonce.length !== nacl.secretbox.nonceLength) return null
      const box = new Uint8Array(Buffer.from(msg.c, 'base64'))
      const plain = nacl.secretbox.open(box, nonce, this.key)
      if (!plain) return null
      const data = JSON.parse(Buffer.from(plain).toString('utf8')) as Record<string, unknown>
      const ts = data.ts
      if (typeof ts !== 'number' || ts <= this.lastTs || Math.abs(Date.now() - ts) > MAX_AGE_MS) {
        return null
      }
      this.lastTs = ts
      return data
    } catch {
      return null
    }
  }

  encrypt(obj: object): { type: 'enc'; n: string; c: string } {
    const nonce = nacl.randomBytes(nacl.secretbox.nonceLength)
    const plain = new Uint8Array(Buffer.from(JSON.stringify({ ...obj, ts: Date.now() }), 'utf8'))
    const box = nacl.secretbox(plain, nonce, this.key)
    return {
      type: 'enc',
      n: Buffer.from(nonce).toString('base64'),
      c: Buffer.from(box).toString('base64')
    }
  }
}
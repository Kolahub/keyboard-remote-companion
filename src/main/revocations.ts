import { app } from 'electron'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'

// A saved "this phone was unpaired" notice, encrypted with the old key (so it holds no secret)
export interface Revocation {
  session: string
  blob: { type: 'enc'; n: string; c: string }
  at: number
}

const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000
const MAX_ITEMS = 20

const file = (): string => join(app.getPath('userData'), 'revocations.json')

export function loadRevocations(): Revocation[] {
  try {
    if (!existsSync(file())) return []
    const list = JSON.parse(readFileSync(file(), 'utf8')) as Revocation[]
    return list.filter(
      (r) =>
        typeof r?.session === 'string' &&
        r.blob?.type === 'enc' &&
        typeof r.blob.n === 'string' &&
        typeof r.blob.c === 'string' &&
        typeof r.at === 'number' &&
        Date.now() - r.at < MAX_AGE_MS
    )
  } catch {
    return []
  }
}

export function addRevocation(r: Revocation): void {
  const list = [...loadRevocations().filter((x) => x.session !== r.session), r].slice(-MAX_ITEMS)
  mkdirSync(app.getPath('userData'), { recursive: true })
  writeFileSync(file(), JSON.stringify(list), { mode: 0o600 })
}
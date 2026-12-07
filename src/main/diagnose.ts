import { networkInterfaces } from 'os'
import { RELAY_URL } from './config'

export type Reason = 'ok' | 'no-network' | 'no-internet' | 'sign-in-needed' | 'server-starting'

const hasNetwork = (): boolean =>
  Object.entries(networkInterfaces()).some(
    ([name, list]) =>
      /^en\d+$/.test(name) && (list ?? []).some((i) => i.family === 'IPv4' && !i.internal)
  )

interface Probe {
  reached: boolean
  status: number
  body: string
}

async function probe(url: string, ms: number): Promise<Probe> {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), ms)
  try {
    const res = await fetch(url, { signal: ctl.signal, redirect: 'manual', cache: 'no-store' })
    const body = (await res.text()).slice(0, 300)
    return { reached: true, status: res.status, body }
  } catch {
    return { reached: false, status: 0, body: '' }
  } finally {
    clearTimeout(timer)
  }
}

// Works out, in plain terms, why this Mac cannot reach the relay
export async function diagnose(): Promise<Reason> {
  if (!hasNetwork()) return 'no-network'

  // Apple's own captive-portal test page: says "Success" when the internet is open
  const apple = await probe('http://captive.apple.com/hotspot-detect.html', 4000)
  if (!apple.reached) return 'no-internet'
  if (apple.status !== 200 || !apple.body.includes('Success')) return 'sign-in-needed'

  const health = RELAY_URL.replace(/^ws/, 'http').replace(/\/+$/, '') + '/healthz'
  const relay = await probe(health, 6000)
  const up = relay.reached && relay.status === 200 && relay.body.trim() === 'ok'
  return up ? 'ok' : 'server-starting'
}
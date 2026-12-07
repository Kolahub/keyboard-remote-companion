import { execFile } from 'child_process'
import { hasAccessibility } from './permissions'

const KEY_CODES: Record<string, number> = {
  return: 36, tab: 48, space: 49, delete: 51, escape: 53, forwarddelete: 117,
  left: 123, right: 124, down: 125, up: 126,
  home: 115, end: 119, pageup: 116, pagedown: 121,
  f1: 122, f2: 120, f3: 99, f4: 118, f5: 96, f6: 97,
  f7: 98, f8: 100, f9: 101, f10: 109, f11: 103, f12: 111
}

// Key codes for a US keyboard layout (used for letters and shortcuts such as Cmd+A)
const CHAR_CODES: Record<string, number> = {
  a: 0, s: 1, d: 2, f: 3, h: 4, g: 5, z: 6, x: 7, c: 8, v: 9, b: 11, q: 12, w: 13,
  e: 14, r: 15, y: 16, t: 17, '1': 18, '2': 19, '3': 20, '4': 21, '6': 22, '5': 23,
  '=': 24, '9': 25, '7': 26, '-': 27, '8': 28, '0': 29, ']': 30, o: 31, u: 32, '[': 33,
  i: 34, p: 35, l: 37, j: 38, "'": 39, k: 40, ';': 41, '\\': 42, ',': 43, '/': 44,
  n: 45, m: 46, '.': 47, '`': 50
}

// Modifier flags used by the native path
const FLAGS: Record<string, number> = {
  shift: 0x20000,
  control: 0x40000,
  option: 0x80000,
  command: 0x100000
}

// Modifier names used by the osascript fallback
const MODS: Record<string, string> = {
  command: 'command down',
  option: 'option down',
  shift: 'shift down',
  control: 'control down'
}

// ---------- Fast path: post key events directly through macOS ----------

interface Native {
  tap(code: number, flags: number): void
  tapText(text: string, flags: number): void
}

function loadNative(): Native | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const koffi = require('koffi')
    const cg = koffi.load('/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics')
    const cf = koffi.load('/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation')
    const createEvent = cg.func(
      'void *CGEventCreateKeyboardEvent(void *source, uint16_t virtualKey, bool keyDown)'
    )
    const setString = cg.func(
      'void CGEventKeyboardSetUnicodeString(void *event, uint64_t length, const uint16_t *string)'
    )
    const setFlags = cg.func('void CGEventSetFlags(void *event, uint64_t flags)')
    const postEvent = cg.func('void CGEventPost(uint32_t tap, void *event)')
    const release = cf.func('void CFRelease(void *cf)')

    const post = (code: number, down: boolean, flags: number, text?: string): void => {
      const ev = createEvent(null, code, down)
      if (!ev) return
      if (text !== undefined) {
        const units = new Uint16Array(text.length)
        for (let i = 0; i < text.length; i++) units[i] = text.charCodeAt(i)
        setString(ev, units.length, units)
      }
      setFlags(ev, flags)
      postEvent(0, ev) // 0 = the HID event tap
      release(ev)
    }

    console.log('[typelink] keyboard backend: native')
    return {
      tap(code, flags) {
        post(code, true, flags)
        post(code, false, flags)
      },
      tapText(text, flags) {
        post(0, true, flags, text)
        post(0, false, flags, text)
      }
    }
  } catch (err) {
    console.log('[typelink] keyboard: native backend unavailable, using osascript:', (err as Error).message)
    return null
  }
}

let native: Native | null = null
let nativeBroken = false // true only if the native library itself could not be loaded

const getNative = (): Native | null => {
  if (native) return native
  // No permission yet: use the fallback now, and try the fast path again once it is granted
  if (nativeBroken || !hasAccessibility()) return null
  native = loadNative()
  if (!native) nativeBroken = true
  return native
}

// ---------- Fallback: osascript, one keystroke job at a time ----------

type Job = { text: string } | { key: string; using: string[] }
const jobs: Job[] = []
let busy = false

// User text is passed as an argument, never pasted into the script itself
function osa(lines: string[], args: string[] = []): Promise<void> {
  const flags = lines.flatMap((line) => ['-e', line])
  return new Promise((resolve) => {
    execFile('osascript', [...flags, ...args], (err) => {
      if (err) console.error('osascript error:', err.message)
      resolve()
    })
  })
}

async function run(job: Job): Promise<void> {
  if ('text' in job) {
    await osa(
      ['on run argv', 'tell application "System Events" to keystroke (item 1 of argv)', 'end run'],
      [job.text]
    )
    return
  }
  const clause = job.using.length ? ` using {${job.using.join(', ')}}` : ''
  if (Object.hasOwn(KEY_CODES, job.key)) {
    await osa([`tell application "System Events" to key code ${KEY_CODES[job.key]}${clause}`])
  } else {
    await osa(
      [
        'on run argv',
        `tell application "System Events" to keystroke (item 1 of argv)${clause}`,
        'end run'
      ],
      [job.key]
    )
  }
}

async function drain(): Promise<void> {
  if (busy) return
  busy = true
  while (jobs.length > 0) {
    const job = jobs.shift()!
    const started = Date.now()
    await run(job)
    console.log(`[typelink] osascript took ${Date.now() - started} ms (${jobs.length} waiting)`)
  }
  busy = false
}

function queueOsascript(job: Job): void {
  const last = jobs[jobs.length - 1]
  // Letters typed while a keystroke is still running are merged into one call
  if ('text' in job && last && 'text' in last && last.text.length + job.text.length <= 500) {
    last.text += job.text
  } else {
    jobs.push(job)
  }
  void drain()
}

// ---------- What the rest of the app calls ----------

export function typeText(text: string): void {
  if (text.length === 0 || text.length > 500) return
  const n = getNative()
  if (!n) return queueOsascript({ text })

  const started = Date.now()
  for (const ch of Array.from(text)) {
    const lower = ch.toLowerCase()
    const known = ch.length === 1 && lower.length === 1 && Object.hasOwn(CHAR_CODES, lower)
    if (known) n.tap(CHAR_CODES[lower], ch !== lower ? FLAGS.shift : 0)
    else n.tapText(ch, 0)
  }
  console.log(`[typelink] typed in ${Date.now() - started} ms`)
}

export function pressKey(key: string, modifiers: unknown): void {
  if (!Object.hasOwn(KEY_CODES, key) && key.length !== 1) return
  const mods = (Array.isArray(modifiers) ? modifiers : []).filter(
    (m): m is string => typeof m === 'string' && Object.hasOwn(MODS, m)
  )
  const n = getNative()
  if (!n) return queueOsascript({ key, using: mods.map((m) => MODS[m]) })

  const flags = mods.reduce((acc, m) => acc | FLAGS[m], 0)
  if (Object.hasOwn(KEY_CODES, key)) {
    n.tap(KEY_CODES[key], flags)
  } else {
    const lower = key.toLowerCase()
    if (Object.hasOwn(CHAR_CODES, lower)) {
      n.tap(CHAR_CODES[lower], flags | (key !== lower ? FLAGS.shift : 0))
    } else {
      n.tapText(key, flags)
    }
  }
}
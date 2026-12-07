import { app } from 'electron'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'

// The same arguments must be used when registering and when checking the login item (Windows)
const LOGIN_ARGS = ['--hidden']

interface Settings {
  loginDefaultApplied: boolean
}

const file = (): string => join(app.getPath('userData'), 'settings.json')

function read(): Settings {
  try {
    if (existsSync(file())) {
      return { loginDefaultApplied: false, ...JSON.parse(readFileSync(file(), 'utf8')) }
    }
  } catch {
    // fall through to the defaults
  }
  return { loginDefaultApplied: false }
}

function write(s: Settings): void {
  mkdirSync(app.getPath('userData'), { recursive: true })
  writeFileSync(file(), JSON.stringify(s))
}

// Only the installed app registers itself, never the development build
export const isLoginItemEnabled = (): boolean =>
  app.isPackaged && app.getLoginItemSettings({ args: LOGIN_ARGS }).openAtLogin

export function setStartAtLogin(enabled: boolean): void {
  if (!app.isPackaged) return
  app.setLoginItemSettings({ openAtLogin: enabled, args: LOGIN_ARGS })
}

// First launch of the installed app: start at login by default (the user can turn it off)
export function applyLoginDefault(): void {
  if (!app.isPackaged) return
  const s = read()
  if (!s.loginDefaultApplied) {
    setStartAtLogin(true)
    write({ ...s, loginDefaultApplied: true })
  }
}

// Was the app started automatically at login (so it should stay quiet)?
export const startedHidden = (): boolean =>
  process.argv.includes('--hidden') ||
  (process.platform === 'darwin' && app.getLoginItemSettings().wasOpenedAtLogin)
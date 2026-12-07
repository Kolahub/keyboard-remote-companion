import { app, BrowserWindow, ipcMain, powerSaveBlocker } from 'electron'
import { existsSync } from 'fs'
import { join } from 'path'
import { is } from '@electron-toolkit/utils'
import { Controller, type TypeLinkState } from './controller'
import { openAccessibilitySettings, requestAccessibility } from './permissions'
import { applyLoginDefault, isLoginItemEnabled, setStartAtLogin, startedHidden } from './settings'
import { createTray } from './tray'

let win: BrowserWindow | null = null
let controller: Controller | null = null
let quitting = false

// The development build keeps its own data folder, so it never mixes with the installed app
if (is.dev) app.setPath('userData', join(app.getPath('appData'), 'TypeLink-dev'))

function createWindow(): BrowserWindow {
  // Works whichever file name the build produces for the preload script
  const preload = ['index.js', 'index.cjs', 'index.mjs']
    .map((f) => join(__dirname, '../preload', f))
    .find((p) => existsSync(p))

  const w = new BrowserWindow({
    width: 420,
    height: 620,
    show: false,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    title: 'TypeLink',
    titleBarStyle: 'hiddenInset', // macOS look; ignored on Windows for now
    backgroundColor: '#0a0a0a',
    webPreferences: { preload, sandbox: false, contextIsolation: true, nodeIntegration: false }
  })

  w.webContents.on('preload-error', (_event, path, error) => {
    console.error('Preload failed:', path, error)
  })
  if (is.dev) w.webContents.openDevTools({ mode: 'detach' })

  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  w.webContents.on('will-navigate', (e) => e.preventDefault())

  // Closing the window hides it; the app keeps running in the menu bar / system tray
  w.on('close', (e) => {
    if (!quitting) {
      e.preventDefault()
      w.hide()
    }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    w.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    w.loadFile(join(__dirname, '../renderer/index.html'))
  }
  return w
}

function showWindow(): void {
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.show()
  // Without a Dock icon, the app must ask macOS explicitly to come to the front
  if (process.platform === 'darwin') app.focus({ steal: true })
  win.focus()
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', showWindow)

  app.whenReady().then(async () => {
    app.setAppUserModelId('com.typelink.app')

    // Menu-bar-only: no Dock icon in the installed app (the Dock exists only on macOS)
    if (app.isPackaged) app.dock?.hide()
    applyLoginDefault()

    // Stop macOS from slowing the app down ("App Nap") while its window is hidden
    powerSaveBlocker.start('prevent-app-suspension')

    controller = new Controller()
    const c = controller

    // Register the handlers before the window loads, so the page never asks too early
    ipcMain.handle('typelink:get-state', () => c.getState())
    ipcMain.handle('typelink:new-pairing', () => c.newPairing())
    ipcMain.handle('typelink:request-accessibility', () => {
      if (!requestAccessibility()) openAccessibilitySettings()
    })

    win = createWindow()
    const tray = createTray({
      show: showWindow,
      quit: () => app.quit(),
      loginAvailable: app.isPackaged,
      loginEnabled: isLoginItemEnabled,
      toggleLogin: () => setStartAtLogin(!isLoginItemEnabled())
    })

    c.on('state', (s: TypeLinkState) => {
      win?.webContents.send('typelink:state', s)
      tray.update(s.connection, s.paired, !s.accessibility)
    })

    try {
      await c.start()
    } catch (err) {
      console.error('Controller failed to start:', err)
    }

    const state = c.getState()
    tray.update(state.connection, state.paired, !state.accessibility)

    // Stay quiet after an automatic login start, unless setup still needs the user
    const needsAttention = !state.paired || !state.accessibility
    if (needsAttention || !startedHidden()) showWindow()
  })

  app.on('activate', showWindow)
  app.on('window-all-closed', () => {
    // keep running in the menu bar / system tray
  })
  app.on('before-quit', () => {
    quitting = true
    controller?.stop()
  })
}
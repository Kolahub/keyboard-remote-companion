import { Menu, Tray, nativeImage, type NativeImage } from 'electron'
import type { Connection } from './relay'

// Draws a small anti-aliased dot (BGRA pixels, 18pt at 2x)
function dot(r: number, g: number, b: number): NativeImage {
  const size = 36
  const buf = Buffer.alloc(size * size * 4)
  const center = (size - 1) / 2
  const radius = 11
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - center, y - center)
      const a = Math.max(0, Math.min(1, radius + 0.5 - d))
      const i = (y * size + x) * 4
      buf[i] = Math.round(b * a)
      buf[i + 1] = Math.round(g * a)
      buf[i + 2] = Math.round(r * a)
      buf[i + 3] = Math.round(a * 255)
    }
  }
  return nativeImage.createFromBitmap(buf, { width: size, height: size, scaleFactor: 2 })
}

interface TrayActions {
  show: () => void
  quit: () => void
  toggleLogin: () => void
  loginEnabled: () => boolean
  loginAvailable: boolean // false while running from source
}

export function createTray(actions: TrayActions): {
  update: (connection: Connection, paired: boolean, needsPermission: boolean) => void
} {
  const icons: Record<Connection, NativeImage> = {
    offline: dot(142, 142, 147),
    waiting: dot(245, 165, 36),
    connected: dot(48, 209, 88)
  }
  const attention = dot(255, 69, 58)
  const labels: Record<Connection, string> = {
    offline: 'Offline, reconnecting automatically',
    waiting: 'Waiting for your phone',
    connected: 'Phone connected'
  }

  const tray = new Tray(icons.offline)
  tray.setToolTip('TypeLink')
  // Windows: clicking the icon opens the window (on macOS a click opens the menu)
  if (process.platform === 'win32') tray.on('click', actions.show)

  let last = { connection: 'offline' as Connection, paired: false, needsPermission: false }

  const render = (): void => {
    const { connection, paired, needsPermission } = last
    tray.setImage(needsPermission ? attention : icons[connection])
    const status = needsPermission
      ? 'Needs permission to type'
      : !paired && connection !== 'offline'
        ? 'Ready to pair'
        : labels[connection]
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: `TypeLink: ${status}`, enabled: false },
        { type: 'separator' },
        { label: needsPermission ? 'Fix permission...' : 'Open TypeLink', click: actions.show },
        {
          label: actions.loginAvailable ? 'Start at login' : 'Start at login (installed app only)',
          type: 'checkbox',
          checked: actions.loginEnabled(),
          enabled: actions.loginAvailable,
          click: () => {
            actions.toggleLogin()
            render()
          }
        },
        { type: 'separator' },
        { label: 'Quit TypeLink', click: actions.quit }
      ])
    )
  }

  return {
    update(connection, paired, needsPermission) {
      last = { connection, paired, needsPermission }
      render()
    }
  }
}
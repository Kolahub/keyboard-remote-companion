import { contextBridge, ipcRenderer } from 'electron'

type State = {
  connection: 'offline' | 'waiting' | 'connected'
  paired: boolean
  qr: string | null
  accessibility: boolean
  reason: 'ok' | 'no-network' | 'no-internet' | 'sign-in-needed' | 'server-starting'
}

// The UI can do exactly these four things and nothing else
contextBridge.exposeInMainWorld('typelink', {
  getState: (): Promise<State> => ipcRenderer.invoke('typelink:get-state'),
  newPairing: (): Promise<void> => ipcRenderer.invoke('typelink:new-pairing'),
  requestAccessibility: (): Promise<void> => ipcRenderer.invoke('typelink:request-accessibility'),
  onState: (cb: (s: State) => void): (() => void) => {
    const handler = (_: unknown, s: State): void => cb(s)
    ipcRenderer.on('typelink:state', handler)
    return () => ipcRenderer.removeListener('typelink:state', handler)
  }
})
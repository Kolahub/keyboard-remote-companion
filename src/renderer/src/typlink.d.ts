interface TypeLinkState {
  connection: 'offline' | 'waiting' | 'connected'
  paired: boolean
  qr: string | null
  accessibility: boolean
  reason: 'ok' | 'no-network' | 'no-internet' | 'sign-in-needed' | 'server-starting'
}

interface Window {
  typelink: {
    getState(): Promise<TypeLinkState>
    newPairing(): Promise<void>
    requestAccessibility(): Promise<void>
    onState(cb: (s: TypeLinkState) => void): () => void
  }
}
export {}

declare global {
  interface TypeLinkState {
    connection: 'offline' | 'waiting' | 'connected'
    paired: boolean
    qr: string | null
  }
  interface Window {
    typelink: {
      getState(): Promise<TypeLinkState>
      newPairing(): Promise<void>
      onState(cb: (s: TypeLinkState) => void): () => void
    }
  }
}
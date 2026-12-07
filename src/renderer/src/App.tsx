import { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import {
  CircleCheck,
  Keyboard,
  LoaderCircle,
  ShieldCheck,
  Smartphone,
  WifiOff
} from 'lucide-react'
import { Button } from '@/components/ui/button'

type Reason = TypeLinkState['reason']

// What to tell the user when this Mac cannot reach the TypeLink server
const REASONS: Record<Reason, string> = {
  ok: 'Preparing your pairing code...',
  'no-network':
    "This Mac isn't connected to Wi-Fi. Connect it to Wi-Fi, Ethernet or your phone's hotspot. Your pairing code appears automatically.",
  'no-internet':
    'This Mac is connected to a network that has no internet access. Your pairing code appears automatically once it is back.',
  'sign-in-needed':
    'This network wants you to sign in first. Open your browser to finish connecting.',
  'server-starting': 'Starting the TypeLink server. This can take up to a minute.'
}

function PermissionView(): React.JSX.Element {
  return (
    <div className="space-y-5">
      <Keyboard className="mx-auto h-12 w-12 text-muted-foreground" />
      <h1 className="text-xl font-semibold">Allow TypeLink to type for you</h1>
      <p className="text-sm text-muted-foreground">
        macOS asks you to approve any app that types on your behalf. TypeLink only types what you
        send from your phone, and it never reads your keystrokes or your screen.
      </p>
      <ol className="space-y-2 rounded-xl border border-border p-4 text-left text-sm">
        <li>1. Click the button below.</li>
        <li>2. In the list that opens, switch TypeLink on.</li>
        <li>3. Come back here. TypeLink continues by itself.</li>
      </ol>
      <Button onClick={() => window.typelink.requestAccessibility()}>
        <ShieldCheck className="mr-2 h-4 w-4" />
        Open System Settings
      </Button>
      <div className="flex items-center justify-center gap-2 text-xs text-muted-foreground">
        <LoaderCircle className="h-3 w-3 animate-spin" />
        Waiting for permission...
      </div>
    </div>
  )
}

function PairView({
  qr,
  reason
}: {
  qr: string | null
  reason: Reason
}): React.JSX.Element {
  return (
    <div className="space-y-5">
      <h1 className="text-xl font-semibold">Pair your iPhone</h1>
      <div className="mx-auto flex h-[264px] w-[264px] items-center justify-center rounded-2xl bg-white p-3">
        {qr ? (
          <img src={qr} alt="Pairing code" className="h-60 w-60" />
        ) : (
          <div className="flex h-full w-full items-center justify-center rounded-xl bg-muted">
            <LoaderCircle className="h-8 w-8 animate-spin text-muted-foreground" />
          </div>
        )}
      </div>
      <p className="text-sm text-muted-foreground">
        {qr ? 'Open TypeLink on your iPhone and scan this code.' : REASONS[reason]}
      </p>
      {qr && (
        <div className="flex items-center justify-center gap-2 text-sm text-muted-foreground">
          <LoaderCircle className="h-4 w-4 animate-spin" />
          Waiting for your phone...
        </div>
      )}
    </div>
  )
}

function StatusView({
  connection,
  reason
}: {
  connection: TypeLinkState['connection']
  reason: Reason
}): React.JSX.Element {
  const [confirming, setConfirming] = useState(false)

  const offlineBody =
    reason === 'ok' ? 'TypeLink reconnects by itself as soon as this Mac has internet.' : REASONS[reason]

  const info = {
    connected: {
      icon: <CircleCheck className="mx-auto h-14 w-14 text-green-500" />,
      title: 'Phone connected',
      body: 'Open the keyboard on your iPhone and start typing.'
    },
    waiting: {
      icon: <LoaderCircle className="mx-auto h-14 w-14 animate-spin text-amber-500" />,
      title: 'Waiting for your phone',
      body: 'Open TypeLink on your iPhone. It connects automatically.'
    },
    offline: {
      icon: <WifiOff className="mx-auto h-14 w-14 text-muted-foreground" />,
      title: 'This Mac is offline',
      body: offlineBody
    }
  }[connection]

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        {info.icon}
        <h1 className="text-xl font-semibold">{info.title}</h1>
        <p className="text-sm text-muted-foreground">{info.body}</p>
      </div>

      {confirming ? (
        <div className="space-y-3 rounded-xl border border-border p-4">
          <p className="text-sm">This disconnects your current phone. Continue?</p>
          <div className="flex justify-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={async () => {
                await window.typelink.newPairing()
                setConfirming(false)
              }}
            >
              Pair a new phone
            </Button>
          </div>
        </div>
      ) : (
        <Button variant="outline" onClick={() => setConfirming(true)}>
          <Smartphone className="mr-2 h-4 w-4" />
          Pair a new phone
        </Button>
      )}
    </div>
  )
}

function App(): React.JSX.Element {
  const [state, setState] = useState<TypeLinkState | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    document.documentElement.classList.add('dark')
    if (!window.typelink) {
      setError('The app could not connect to the system (the preload script did not load).')
      return
    }
    window.typelink.getState().then(setState).catch((e) => setError(String(e)))
    return window.typelink.onState(setState)
  }, [])

  if (error) return <div className="p-8 text-sm text-red-400">{error}</div>
  if (!state) return <div className="h-screen bg-background" />

  const view = !state.accessibility ? 'permission' : state.paired ? 'status' : 'pair'

  return (
    <div className="flex h-screen flex-col bg-background text-foreground">
      <div className="h-10 shrink-0 [-webkit-app-region:drag]" />
      <div className="flex flex-1 items-center justify-center px-8 pb-8">
        <AnimatePresence mode="wait">
          <motion.div
            key={view}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ duration: 0.25 }}
            className="w-full text-center"
          >
            {view === 'permission' && <PermissionView />}
            {view === 'pair' && <PairView qr={state.qr} reason={state.reason} />}
            {view === 'status' && (
              <StatusView connection={state.connection} reason={state.reason} />
            )}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  )
}

export default App
// ONBOARD.6 — the signed-in person's setup, or null: for nearly everybody it is
// null. A read that fails holds nobody back, as on
// the website.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { AppState } from 'react-native'
import { useAuth } from './auth-context'
import { getMySetup } from './setup-api'

const GIVE_UP_MS = 8000
const ASK_AGAIN_MS = 60_000
const SetupContext = createContext({ setup: null, loading: false, reload: async () => {} })

async function readSetup() {
  // A shared studio iPad belongs to nobody, so nobody is set up on one.
  const { getPairing } = await import('./studio-device')
  if (await getPairing()) return { success: true, data: null }
  let timer
  const tooSlow = new Promise((resolve) => { timer = setTimeout(() => resolve({ success: false }), GIVE_UP_MS) })
  return Promise.race([getMySetup(), tooSlow]).finally(() => clearTimeout(timer))
}

export function SetupProvider({ children }) {
  const { session, impersonatingFrom } = useAuth()
  const userId = session?.user?.id || null
  const key = userId ? `${userId}:${impersonatingFrom ? 'viewing' : ''}` : null
  const [read, setRead] = useState({ key: null, setup: null, failed: false })
  const latest = useRef(0)
  const askedAt = useRef(0)

  const reload = useCallback(async () => {
    const mine = ++latest.current
    if (!key) return
    askedAt.current = Date.now()
    const res = await readSetup().catch(() => ({ success: false }))
    if (mine !== latest.current) return
    setRead((was) => (res?.success
      ? { key, setup: res.data || null, failed: false }
      // Keep what we had for this person; for a new one, nothing is held back.
      : { key, setup: was.key === key ? was.setup : null, failed: true }))
  }, [key])
  useEffect(() => { reload() }, [reload])

  const setup = read.key === key ? read.setup : null
  const again = !!setup || read.failed
  useEffect(() => {
    // They may have done a step in the browser, or a contract may have arrived.
    // An owner may also ask anybody for a step (ONEASK.1), so somebody with
    // nothing to do is looked up again too, once a minute at most.
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active' && (again || Date.now() - askedAt.current > ASK_AGAIN_MS)) reload()
    })
    return () => sub.remove()
  }, [again, reload])

  const value = useMemo(() => ({ setup, loading: !!key && read.key !== key, reload }), [setup, key, read.key, reload])
  return <SetupContext.Provider value={value}>{children}</SetupContext.Provider>
}

export const useSetup = () => useContext(SetupContext)

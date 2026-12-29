// GEO-ATT, ONBOARD.7 — is this person asked for location, and is their phone
// set to it? Read on sign-in and on every return to the app, so coming back
// from the phone's settings lets them straight in.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { AppState } from 'react-native'
import * as Location from 'expo-location'
import { useAuth } from './auth-context'
import { api } from './api'
import { syncGeofences } from './geofence'
import { resolveGeofencePermission } from './geofence-permission'
import { reportDeviceState } from './push-register'
import { locationState } from './location-wall'

const LocationContext = createContext({ state: null, config: null, permission: null, loading: false, reload: async () => {}, turnOn: async () => null })

/** What the phone allows now. An unreadable answer is 'unknown', which blocks nobody. */
async function readPermission() {
  let bg = null
  let fg = null
  let error = null
  try {
    bg = await Location.getBackgroundPermissionsAsync()
    try { fg = await Location.getForegroundPermissionsAsync() } catch { /* bg alone is enough */ }
  } catch (e) { error = e || new Error('permission read failed') }
  return { ...resolveGeofencePermission({ bg, fg, error }), whileUsing: fg?.status === 'granted' }
}

export function LocationProvider({ children }) {
  const { session, impersonatingFrom } = useAuth()
  const userId = session?.user?.id || null
  // GEO-ATT.10b — nothing is asked of somebody viewing as a colleague: the
  // answer would be the colleague's, on the wrong phone.
  const key = userId && !impersonatingFrom ? userId : null
  const [read, setRead] = useState({ key: null, config: null })
  const [permission, setPermission] = useState(null)
  // GEO-ATT.17 — a paired studio iPad is shared and never asked. Unreadable
  // counts as an ordinary phone.
  const [isKiosk, setIsKiosk] = useState(null)
  const keyRef = useRef(key)
  useEffect(() => { keyRef.current = key }, [key])
  // STAFF-DEV.7 — the last value the server confirmed, so a return to the app
  // that changed nothing costs no request.
  const reportedRef = useRef(null)

  useEffect(() => {
    let alive = true
    import('./studio-device').then((m) => m.getPairing()).then((p) => { if (alive) setIsKiosk(!!p) }, () => { if (alive) setIsKiosk(false) })
    return () => { alive = false }
  }, [])

  const keep = useCallback((forKey, config) => {
    if (forKey && forKey === keyRef.current) setRead((was) => ({ key: forKey, config: config || (was.key === forKey ? was.config : null) }))
  }, [])

  const check = useCallback(async () => {
    const now = await readPermission()
    setPermission(now)
    // Best-effort, and never while viewing as somebody (reportDeviceState has
    // the guard that counts). 'unknown' is reported too (GEO-ATT.21).
    try {
      if (keyRef.current && now.value !== reportedRef.current) {
        const res = await reportDeviceState({ geofencePermission: now.value })
        if (res?.result?.success) reportedRef.current = now.value
      }
    } catch { /* never surfaces */ }
    return now
  }, [])

  /** The server's answer again, at once; then what the phone watches follows it. */
  const reload = useCallback(async () => {
    const mine = keyRef.current
    if (!mine) return
    const res = await api('/api/attendance/geofence-config').catch(() => null)
    keep(mine, res?.success ? res.data : null)
    syncGeofences().catch(() => {})
  }, [keep])

  useEffect(() => {
    if (!key) return undefined
    keyRef.current = key
    reportedRef.current = null
    api('/api/attendance/geofence-config').then((r) => keep(key, r?.success ? r.data : null), () => keep(key, null))
    check()
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active') return
      check()
      syncGeofences().then((d) => { if (d) keep(key, d) }).catch(() => {})
    })
    return () => sub.remove()
  }, [key, check, keep])

  const config = key && isKiosk === false && read.key === key ? read.config : null
  const allowed = permission?.mayRegister === true
  // Once allowed, make sure the studio is being watched for.
  useEffect(() => { if (allowed && config?.required) syncGeofences() }, [allowed, config])

  /** Asks the phone's own questions. "While Using" has to come first. */
  const turnOn = useCallback(async () => {
    try {
      const fg = await Location.requestForegroundPermissionsAsync()
      if (fg.status === 'granted') await Location.requestBackgroundPermissionsAsync()
    } catch { /* the read below says where it stands */ }
    return check()
  }, [check])

  const value = useMemo(() => ({
    state: locationState(config, permission),
    config,
    permission,
    loading: !!key && (isKiosk === null || permission === null || read.key !== key),
    reload,
    turnOn,
  }), [config, permission, key, isKiosk, read.key, reload, turnOn])
  return <LocationContext.Provider value={value}>{children}</LocationContext.Provider>
}

export const useLocationRule = () => useContext(LocationContext)

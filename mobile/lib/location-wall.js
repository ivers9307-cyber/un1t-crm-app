// ONBOARD.7 — what the app does about a phone that is not set to share its
// location. No native imports, so it is tested in Node. Who is asked is the
// server's answer (GET /api/attendance/geofence-config); nothing here decides it.
import { OPEN_WHILE_HELD, isKeptOpen } from './setup'

export const LOCATION_HOME = '/location'
export const CLOCK_IN = '/location/clock-in'

// Also open behind this wall: their own pay plan, and the page with "Sign out".
const OPEN = [...OPEN_WHILE_HELD, '/plan', '/settings/app']

/**
 * Where this person's phone stands, or null when nothing is asked of it, or it
 * is not known: a failed read must never lock anybody out.
 * @param {{ required?: boolean, by_hand?: boolean }|null} config
 * @param {{ value: string, blocks: boolean }|null} permission  resolveGeofencePermission()
 * @returns {'on'|'off'|'by_hand'|null}
 */
export function locationState(config, permission) {
  if (config?.required) {
    if (!permission || permission.value === 'unknown') return null
    return permission.blocks ? 'off' : 'on'
  }
  return config?.by_hand ? 'by_hand' : null
}

/** Must this screen give way to the location page? A new person's setup comes first. */
export function locationHolds({ state, setup, setupLoading, segments, pathname }) {
  if (state !== 'off' || setupLoading || setup?.locked) return false
  if (segments?.[0] !== '(staff)' || segments[1] === '(auth)') return false
  return !isKeptOpen(pathname, OPEN)
}

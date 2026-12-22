// DOORMODE.1 — reading a scanned ticket code. Pure and isomorphic (no crypto):
// the server verifies the signature (event-checkin-tokens.js); this only pulls
// the signed token out of whatever the camera read.
//
// A ticket QR is the URL {origin}/events/{eventId}/checkin/scan?t={token}
// (src/app/api/public/events/checkin-qr/route.js); a bare token is accepted
// too. Anything else is not a ticket. The text is untrusted: it is never
// fetched, followed or rendered, only matched.

export const DOOR_CODE_MAX = 2000
const SCAN_PATH = /^\/events\/([^/]+)\/checkin\/scan\/?$/
const TOKEN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/

/** @returns {{ token: string, eventId: string|null }|null} */
export function parseDoorCode(text) {
  if (typeof text !== 'string') return null
  const raw = text.trim()
  if (!raw || raw.length > DOOR_CODE_MAX) return null
  if (TOKEN.test(raw)) return { token: raw, eventId: null }
  let url
  try { url = new URL(raw) } catch { return null }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  const m = url.pathname.match(SCAN_PATH)
  const token = url.searchParams.get('t') || ''
  if (!m || !TOKEN.test(token)) return null
  return { token, eventId: m[1] }
}

/**
 * What a token SAYS it names, unverified: for finding the row on a roster the
 * browser already holds (the offline queue), never for deciding anything.
 * @returns {{ eventId: string, registrationId: string, memberId: string }|null}
 */
export function peekDoorCode(token) {
  if (typeof token !== 'string' || !TOKEN.test(token)) return null
  try {
    const b64 = token.split('.')[0].replace(/-/g, '+').replace(/_/g, '/')
    const obj = JSON.parse(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4)))
    if (!obj || typeof obj.e !== 'string' || typeof obj.r !== 'string' || typeof obj.m !== 'string') return null
    return { eventId: obj.e, registrationId: obj.r, memberId: obj.m }
  } catch {
    return null
  }
}

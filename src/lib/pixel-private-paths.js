// pixel-private-paths — TIKTOKPIXEL.1: pages an advertising pixel must not
// load on, because the address itself is the key to something private.
//
// A pixel reports the page's address with every event. These pages are opened
// from a link sent to one person (cancel a booking, manage an entry, pay a
// link, change email preferences) and the link's last part is a token: anyone
// holding the address can act as that person. The TikTok Pixel is not loaded
// on them, so no such address is ever sent to TikTok.
//
// The Pixel's own rule is stricter than that list, so a page nobody thought
// to list is refused by default (`tiktokPixelMayLoad`): it loads only on the
// home page or a one-part address (`/trial`, a landing page), and only when
// every query parameter is one an ad or the studio choice puts there. An
// address with a booking, entry, registration or purchase id in it, in the
// path or the query, never loads it.

export const PRIVATE_LINK_PREFIXES = Object.freeze([
  '/cancel/',
  '/book/manage/',
  '/event/entry/',
  '/event/rate/',
  '/preferences/',
  '/unsubscribe/',
  '/fee-appeal/',
  '/buy/',
  '/pay-link/',
  '/pay-done/',
  '/deposit/',
  '/bca/',
  '/host-connect/',
  '/event-pay/',
])

/** True when the path is, or is under, a page opened by a private link. */
export function isPrivateLinkPath(pathname) {
  const raw = String(pathname || '').toLowerCase()
  const path = raw.endsWith('/') ? raw : `${raw}/`
  return PRIVATE_LINK_PREFIXES.some((prefix) => path.startsWith(prefix))
}

// Query parameters that say where a visitor came from or which studio they
// chose. Anything else in the query (purchase, registration, wl, a token) and
// the Pixel stays off.
const SAFE_QUERY_KEYS = new Set(['studio', 'ttclid', 'fbclid', 'gclid', 'meta_ad_id'])
const isSafeQueryKey = (key) => SAFE_QUERY_KEYS.has(key) || key.startsWith('utm_')

function addressIsSafe(pathname, search) {
  const path = String(pathname || '/').toLowerCase()
  if (isPrivateLinkPath(path)) return false
  const parts = path.split('/').filter(Boolean)
  if (parts.length > 1) return false
  try {
    for (const key of new URLSearchParams(String(search || '')).keys()) {
      if (!isSafeQueryKey(key.toLowerCase())) return false
    }
  } catch { return false }
  return true
}

/**
 * True when the TikTok Pixel may load on this address. Refuses when unsure.
 * The Pixel also reports the page the visitor came from, so a referrer on
 * this same site must pass the same rule; one that cannot be read refuses.
 * Another site's referrer is that site's own address and is not judged.
 */
export function tiktokPixelMayLoad(pathname, search, { referrer = '', origin = '' } = {}) {
  if (!addressIsSafe(pathname, search)) return false
  if (!referrer) return true
  try {
    const from = new URL(String(referrer))
    if (origin && from.origin !== origin) return true
    if (!origin) return false
    return addressIsSafe(from.pathname, from.search)
  } catch { return false }
}

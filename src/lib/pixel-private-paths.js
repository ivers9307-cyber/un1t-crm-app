// pixel-private-paths — TIKTOKPIXEL.1: pages an advertising pixel must not
// load on, because the address itself is the key to something private.
//
// A pixel reports the page's address with every event. These pages are opened
// from a link sent to one person (cancel a booking, manage an entry, pay a
// link, change email preferences) and the link's last part is a token: anyone
// holding the address can act as that person. The TikTok Pixel is not loaded
// on them, so no such address is ever sent to TikTok.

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
])

/** True when the path is, or is under, a page opened by a private link. */
export function isPrivateLinkPath(pathname) {
  const raw = String(pathname || '').toLowerCase()
  const path = raw.endsWith('/') ? raw : `${raw}/`
  return PRIVATE_LINK_PREFIXES.some((prefix) => path.startsWith(prefix))
}

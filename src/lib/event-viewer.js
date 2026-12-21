// EVENTFUNNEL.1 — is the person looking at a public event page one of ours?
//
// A staff member or a host checking their own event page is not a visitor,
// so the page-view and funnel-step beacons ask here first and record nothing
// for them. The answer comes from the two resolvers every other route uses
// (getCurrentUser for staff, a paired studio device included; getCurrentHost
// for a host, an admin viewing as one included), so an OAuth-issued token in
// the cookie is no session here either.
//
// What this can and cannot see: the session cookie belongs to the host it was
// set on. It is seen when the event page is opened on that same host (the
// host portal's own "Event page" links, an event opened on the CRM's host),
// and NOT when a signed-in person opens the page on a tenant's customer host
// (<org>.repset.ie or a custom domain), where the browser sends no CRM
// cookie. The CRM events page's links carry ?preview=1 instead
// (previewEventUrl in event-attribution.js), which the page honours by
// sending no beacon. The host portal's links do not: they are same-origin.
//
// Never throws, and a visitor costs no network call: with no cookie both
// resolvers answer null from the request alone. A resolver that fails counts
// the visit (a lost exclusion is a slightly high number; a lost visit is a
// wrong one).

import { getCurrentUser } from '@/lib/auth'
import { getCurrentHost } from '@/lib/host-auth'

export async function isStaffOrHostViewer() {
  try {
    if (await getCurrentUser()) return true
  } catch { /* not staff, as far as we can tell */ }
  try {
    if (await getCurrentHost()) return true
  } catch { /* not a host, as far as we can tell */ }
  return false
}

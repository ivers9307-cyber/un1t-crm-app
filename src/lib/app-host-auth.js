// HOSTAPP.1 — a host's way in from the staff app.
//
// The host portal reads a cookie session (getCurrentHost). The app sends a
// Bearer token, and only for someone who is BOTH staff and a host: an admin
// linked their one login to a host (POST /api/hosts/[id]/link-staff).
//
// This door is opt-in, route by route: only the event routes the app draws ask
// for it, and tests/app-host-reach-guard.test.js holds the list. Money, email,
// statement and settings routes keep the cookie session alone.
//
// A request with a Bearer token is judged on that token and nothing else:
//   - an OAuth-issued token (a connector) is refused, as everywhere;
//   - the person must be active staff, and must be the token's own person, so a
//     master using "View as user" is nobody's host, not even their own;
//   - it never falls back to the cookie, nor to an admin's "view as host".
import { headers } from 'next/headers'
import { getBearerUser, getCurrentUser } from './auth'
import { getCurrentHost, loadLinkedHost } from './host-auth'
import { createServerClient } from './supabase'

async function sentBearer() {
  try {
    return ((await headers()).get('authorization') || '').startsWith('Bearer ')
  } catch {
    return false // outside a request
  }
}

/** The host of the app's signed-in staff member, or null. */
export async function getAppHost() {
  const sender = await getBearerUser()
  if (!sender?.id) return null
  const staff = await getCurrentUser()
  if (!staff || staff.id !== sender.id || staff.impersonatingFrom) return null
  const host = await loadLinkedHost(createServerClient(), sender.id)
  return host ? { host, authUserId: sender.id, email: sender.email || null } : null
}

/** getCurrentHost() for a route the app may also call. */
export async function getHostSession() {
  return (await sentBearer()) ? getAppHost() : getCurrentHost()
}

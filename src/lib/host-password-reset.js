// HOSTSETUP.1 — "Forgot password?" for the host portal.
//
// A host signs in with an email and a password, and until now the host login
// page had no way to set a new one: a host who forgot theirs had to ask staff
// to press "invite" again. This sends the same set-password email that button
// sends (a Supabase recovery link, minted by admin.generateLink and delivered
// by us through Postmark: sendHostPortalAccessEmail), landing on the same
// /host/set-password page with its shared recovery handshake.
//
// Who gets a link: only a login that is a host login TODAY.
//   - It has a host_users row (a login staff removed has none, and the portal
//     would not let it in after a reset either: getCurrentHost reads the same
//     row on every request).
//   - That row's host still exists.
//   - The login's own email at Supabase is the one typed (the copy on
//     host_users is only how the row is found; the link goes to the address
//     Supabase holds, never to a stale copy).
//   - It is not banned at Supabase.
//   - It is not also a staff login. A staff member linked to a host
//     (link-staff) resets their password on the staff sign-in page: the host
//     door never changes a staff password.
// Everyone else gets nothing, and the route's answer is the same either way.
//
// The link is a bearer credential: it goes into the email body and nowhere
// else. Nothing here logs it, returns it, or logs the address typed.

import { createHash } from 'node:crypto'
import { escapeLikePattern } from './like-escape'
import { resolveCustomerBaseUrl } from './tenant-host'
import { getAppUrl } from './app-url'
import { sendHostPortalAccessEmail } from './host-portal-access-email'
import { logError, logWarn } from './log'

export const HOST_RESET_PATH = '/host/set-password'
/** One generic answer, whether or not the address is a host login. */
export const HOST_RESET_GENERIC_MESSAGE = 'If that email has a host login, we have sent it a link to set a new password.'

// Budgets (both fail open inside checkRateLimit). One address may ask five
// times in 15 minutes; one email is sent at most three links an hour, whoever
// asks, so the form cannot be used to flood a host's inbox.
export const HOST_RESET_IP_LIMIT = Object.freeze({ max: 5, windowMs: 15 * 60_000 })
export const HOST_RESET_EMAIL_LIMIT = Object.freeze({ max: 3, windowMs: 60 * 60_000 })

export const normalizeResetEmail = (raw) => String(raw || '').trim().toLowerCase()
/** A limiter key never carries an email, only a fingerprint of it. */
export const resetEmailFingerprint = (email) => createHash('sha256').update(normalizeResetEmail(email)).digest('hex').slice(0, 32)

const MATCH_MAX = 5

/**
 * Send the set-password email to a host login, or do nothing. Never throws.
 * The return value is for tests and server logs only: the route answers the
 * same whatever it is.
 * @param {object} db  service-role client
 * @param {string} rawEmail
 * @returns {Promise<'sent'|'unknown'|'staff'|'failed'>}
 */
export async function sendHostPasswordReset(db, rawEmail) {
  const email = normalizeResetEmail(rawEmail)
  if (!email) return 'unknown'
  let hostId = null
  try {
    // host_users.email is a copy and is not unique: read the few rows that
    // carry this address and keep the one whose login really has it.
    const { data: links, error } = await db
      .from('host_users')
      .select('host_id, auth_user_id, event_hosts:host_id ( id, organization_id, anchor_location_id )')
      .ilike('email', escapeLikePattern(email))
      .order('created_at')
      .limit(MATCH_MAX)
    if (error) throw new Error(`host_users read failed: ${error.message}`)

    for (const link of links || []) {
      const host = link.event_hosts
      if (!host?.id) continue
      const { data: found, error: userErr } = await db.auth.admin.getUserById(link.auth_user_id)
      const user = found?.user
      if (userErr || !user) {
        // An auth outage must be visible. Never the address.
        logWarn('host-password-reset', 'login could not be read', { hostId: host.id, err: userErr?.message || 'no user came back' })
        continue
      }
      if (normalizeResetEmail(user.email) !== email) continue
      if (user.banned_until && new Date(user.banned_until).getTime() > Date.now()) continue

      hostId = host.id
      const { data: staff, error: staffErr } = await db.from('profiles').select('id').eq('id', link.auth_user_id).maybeSingle()
      if (staffErr) throw new Error(`profiles read failed: ${staffErr.message}`)
      if (staff) return 'staff'

      // As the invite: the link lands on the customer host of the host's
      // anchor location, floored on the CRM host.
      let baseUrl
      try { baseUrl = await resolveCustomerBaseUrl(db, host.anchor_location_id) } catch { baseUrl = getAppUrl() }
      const { data: linkData, error: linkErr } = await db.auth.admin.generateLink({
        type: 'recovery',
        email: user.email,
        options: { redirectTo: `${baseUrl}${HOST_RESET_PATH}` },
      })
      const actionLink = linkData?.properties?.action_link
      if (linkErr || !actionLink) throw new Error(`recovery link not minted: ${linkErr?.message || 'no link came back'}`)
      await sendHostPortalAccessEmail({ db, host, to: user.email, url: actionLink })
      return 'sent'
    }
    return 'unknown'
  } catch (err) {
    // Never the address, never the link.
    logError('host-password-reset', 'reset email not sent', { hostId, err: err?.message })
    return 'failed'
  }
}

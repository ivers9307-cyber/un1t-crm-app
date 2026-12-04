// The platform masters' alert for a card dispute no studio can be told about.
// Moved out of revolut-disputes.js so the Stripe dispute path sends the same one.

import { sendTransactionalEmail } from './postmark'
import { sendPush } from './push'
import { excludeTombstones } from './staff-tombstone'
import { logWarn, logError } from './log'

/**
 * REVPAY.12 — the platform fallback for a dispute no studio can be told about
 * (a payment that resolves to none of our rows, or a studio whose organisation
 * cannot be read). Shared by the Revolut path (one platform merchant account)
 * and the Stripe path (STRIPEDISPUTE.1). The platform's operators, the
 * masters, own a dispute nobody else can be matched to: the same audience and
 * channels as the fleet-health alert (email to every active, non-tombstoned
 * master, plus an UNCATEGORISED push, since an unregistered category fails
 * closed). Not every organisation's ops recipients: an unmatched dispute
 * belongs to no tenant, and its order id and amount are not theirs to see.
 * `scope` names the caller in the logs and `pushType` is the push's data type.
 * Best-effort; never throws. Returns whether anyone was reached.
 */
export async function alertMastersOfDispute(db, { subject, htmlBody, pushBody, disputeId, scope = 'disputes', pushType = 'dispute' }) {
  let masters = []
  try {
    const { data, error } = await excludeTombstones(db.from('profiles')
      .select('id, email')
      .eq('role', 'master')
      .eq('active', true))
    if (error) throw error
    masters = Array.isArray(data) ? data : []
  } catch (e) {
    logError(scope, 'masters unreadable: an unmatched dispute alerted NOBODY', { disputeId, err: e })
    return false
  }
  let delivered = false
  const ids = masters.map((m) => m.id).filter(Boolean)
  if (ids.length) {
    try {
      const res = await sendPush(ids, { title: subject, body: pushBody, data: { type: pushType } })
      if ((res?.sent ?? 0) > 0) delivered = true
    } catch (e) {
      logWarn(scope, 'dispute push to masters failed', { disputeId, err: e })
    }
  }
  for (const to of masters.map((m) => m.email).filter(Boolean)) {
    try {
      await sendTransactionalEmail({ to, subject, htmlBody, tag: 'ops-alert' })
      delivered = true
    } catch (e) {
      logWarn(scope, 'dispute email to a master failed', { disputeId, err: e })
    }
  }
  if (!delivered) logError(scope, 'unmatched dispute reached no master', { disputeId, masters: masters.length })
  return delivered
}

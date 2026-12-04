// POST /api/hosts/[id]/hire-fees/[feeId]/retry — HIREFEE.1
//
// Staff "Retry now" on an OUTSTANDING venue hire fee: one more attempt on the
// host's saved card, for the amount frozen on the row. It goes through the
// charge run's own claimFee (a compare-and-set from `outstanding` to
// `charging`, so a second click, a Pay now or the hourly run cannot also own
// the fee) and chargeOneFee(…, { manual: true }), which asks Stripe first (a
// payment that already succeeded settles the fee with no new charge) and
// never starts a new cycle of automatic retries: a decline leaves the fee
// outstanding.
//
// Every outcome is a plain 200 the page shows as it is:
//   charged   — the card was charged;
//   declined  — still outstanding, with the decline reason;
//   not_live  — the event is not live, so nothing was charged;
//   no_card   — the host has no usable card on file;
//   card_changed — the host's card changed as the retry started: nothing
//               charged, the fee left outstanding as it was (HIREFEE.2);
//   in_doubt  — the charge could not be confirmed; the hourly run checks it.
//
// Manager+ (ADMIN_ROLES on the active role); the host in the caller's
// organisation and the fee that host's, else 404.
// 409 when the fee is not outstanding or someone else holds it.
import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { loadHostForOrg } from '@/lib/hosts'
import { HIRE_FEE_STAFF_ROLES, activeOrgId, readStaffHireFee } from '@/lib/host-hire-fee-staff'
import { RETRYABLE } from '@/lib/host-hire-fee'
import { claimFee, chargeOneFee } from '@/lib/host-hire-fee-run'
import { logWarn } from '@/lib/log'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const LOG_MODULE = 'host-hire-fee-retry'
const GATE = { permission: null, location: false, roles: [...HIRE_FEE_STAFF_ROLES], forbiddenMessage: 'Manager+ required' }

const MESSAGES = {
  charged: 'The card was charged.',
  declined: 'The card was declined. The fee is still outstanding.',
  not_live: 'The event is not live, so nothing was charged.',
  no_card: 'The host has no usable card on file.',
  card_changed: "The host's card changed as the retry started, so nothing was charged. Try again.",
  in_doubt: 'The charge could not be confirmed; it will be checked automatically.',
}

const notFound = () => NextResponse.json({ success: false, error: 'Not found' }, { status: 404 })

/** chargeOneFee's result (manual) → what the page is told. */
function outcomeOf(result) {
  if (result === 'charged') return 'charged'
  if (result === 'outstanding') return 'declined'
  if (result === 'not_live' || result === 'no_card') return result
  if (result === 'card_replaced') return 'card_changed'
  return 'in_doubt'
}

export const POST = withAuth(GATE, async ({ user, db, params }) => {
  const orgId = activeOrgId(user)
  if (!orgId) return NextResponse.json({ success: false, error: 'no_active_organization' }, { status: 400 })
  const host = await loadHostForOrg(db, params?.id, orgId)
  if (!host) return notFound()
  const fee = await readStaffHireFee(db, host.id, params?.feeId)
  if (!fee) return notFound()

  const claimed = await claimFee(db, fee.id, [...RETRYABLE], Date.now())
  if (!claimed) {
    return NextResponse.json({
      success: false,
      code: 'not_retryable',
      error: 'This fee is not waiting for a retry, or it is being charged right now. Refresh to see its state.',
    }, { status: 409 })
  }

  let result = 'in_doubt'
  try {
    ;({ result } = await chargeOneFee(db, claimed, { manual: true }))
  } catch (err) {
    // The row stays `charging` under our lease; the hourly run picks it up
    // once the lease is stale and reconciles it with Stripe.
    logWarn(LOG_MODULE, 'retry left in doubt; the charge run reconciles it', { feeId: fee.id, code: /** @type {any} */ (err)?.code ?? 'threw' })
  }

  const outcome = outcomeOf(result)
  const data = { result: outcome, message: MESSAGES[outcome] }
  if (outcome === 'declined') {
    const now = await readStaffHireFee(db, host.id, fee.id).catch(() => null)
    data.decline_reason = now?.failure_message ?? now?.failure_code ?? null
  }
  return NextResponse.json({ success: true, data })
})

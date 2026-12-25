// POST /api/hosts/[id]/backfill-stripe-fees?dry=0&after=<payment id>&limit=<n>
//
// FEEBACKFILL.1 — one page of the Stripe processing-fee backfill for this
// host's completed event payments (src/lib/stripe-fee-backfill.js). Dry-run by
// default: it asks Stripe for each fee and writes nothing; an operator must
// pass ?dry=0 to store anything. The caller pages with `after` (the answer's
// `next_after`) until `done`.
//
// An admin job, so ORGANISATION ADMINS only (C18 ORGROLE.1: master or an
// org_admin grant on the active organisation), org-scoped like the rest of
// /api/hosts/[id]: a host in another organisation answers 404.

import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { activeOrganizationId, isOrgAdmin } from '@/lib/org-admin'
import { loadHostForOrg } from '@/lib/hosts'
import { backfillStripeProcessingFees, FEE_BACKFILL_PAGE_MAX } from '@/lib/stripe-fee-backfill'
import { logInfo } from '@/lib/log'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
// A page is up to 100 Stripe reads, and stops itself at 45 seconds.
export const maxDuration = 60

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// withAuth signs the caller in; the organisation-admin check runs here.
function gate(user) {
  const orgId = activeOrganizationId(user)
  if (!isOrgAdmin(user, orgId)) {
    return { error: NextResponse.json({ success: false, error: 'Organisation admin required' }, { status: 403 }) }
  }
  if (!orgId) return { error: NextResponse.json({ success: false, error: 'no_active_organization' }, { status: 400 }) }
  return { user, orgId }
}

export const POST = withAuth({ permission: null, location: false }, async ({ user, db, request, params }) => {
  const g = gate(user)
  if (g.error) return g.error

  const host = await loadHostForOrg(db, params?.id, g.orgId)
  if (!host) return NextResponse.json({ success: false, error: 'Host not found' }, { status: 404 })

  const search = new URL(request.url).searchParams
  const dry = search.get('dry') !== '0'
  const after = search.get('after')
  if (after && !UUID_RE.test(after)) {
    return NextResponse.json({ success: false, error: 'after must be a payment id' }, { status: 400 })
  }
  const asked = Number(search.get('limit'))
  const limit = Number.isInteger(asked) && asked >= 1 ? Math.min(asked, FEE_BACKFILL_PAGE_MAX) : FEE_BACKFILL_PAGE_MAX

  const summary = await backfillStripeProcessingFees(db, { host, dry, limit, after: after || null })
  // The audit trail: a preview and a live run must not look the same in the logs.
  logInfo('stripe-fee-backfill', dry ? 'fee backfill preview' : 'fee backfill run', {
    host_id: host.id, dry, user_id: g.user.id, after: after || null,
    outstanding: summary.outstanding, scanned: summary.scanned, readable: summary.readable,
    written: summary.written, unreadable: summary.unreadable, done: summary.done,
  })
  return NextResponse.json({ success: true, data: summary })
})

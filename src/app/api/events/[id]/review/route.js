// Staff approve/reject a host event pending review. Master, owner or manager,
// by global role or by the role at the active studio (canReviewHostEvents, the
// same rule the approvals provider shows the item by); the event's
// host must be in the caller's org (IDOR guard). (HOST-PORTAL.3)
// HOSTAUTOPUB.1 — hosts now publish with no review, so this only decides rows
// left in pending_review from before (the /settings/hosts queue calls it).
// PUBLISHCHECK.1 — an approval puts the event on sale, so it asks publishChecks
// first: a blocked approval answers 409 with the reasons in `issues` and writes
// nothing. A rejection is never judged. For staff the date and booking-window
// findings never block: they ride the 200 as `warnings`.
import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { canReviewHostEvents } from '@/lib/host-event-review-access'
import { loadHostForOrg } from '@/lib/hosts'
import { notifyHostEventReviewed } from '@/lib/host-notifications'
import { logError } from '@/lib/log'
import { PUBLISH_CHECK_COLS, publishChecks, publishBlockedBody } from '@/lib/event-publish-checks'
import { z } from 'zod'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const ReviewSchema = z.object({
  action: z.enum(['approve', 'reject']),
  reason: z.string().max(2000).optional().nullable(),
})

// Signed in (401), the reviewer rule ('Manager+ required' 403), then the active
// organisation (400): the order and texts as before. (The arrow keeps
// canReviewHostEvents on its default active studio; withAuth passes null.)
export const POST = withAuth({
  permission: null, location: false,
  allow: (user) => canReviewHostEvents(user), forbiddenMessage: 'Manager+ required',
}, async ({ request, user, db, params }) => {
  const orgId = user.activeOrganization?.id || user.activeLocation?.organization_id || null
  if (!orgId) return NextResponse.json({ success: false, error: 'no_active_organization' }, { status: 400 })

  let body
  try { body = await request.json() } catch { return NextResponse.json({ success: false, error: 'Invalid JSON' }, { status: 400 }) }
  const parsed = ReviewSchema.safeParse(body)
  if (!parsed.success) return NextResponse.json({ success: false, error: 'Invalid', issues: parsed.error.issues }, { status: 400 })
  if (parsed.data.action === 'reject' && !parsed.data.reason?.trim()) {
    return NextResponse.json({ success: false, error: 'A reason is required to reject.' }, { status: 400 })
  }

  const { data: event } = await db.from('race_events').select(`name, slug, location_id, ${PUBLISH_CHECK_COLS}`).eq('id', params.id).maybeSingle()
  if (!event || !event.host_id) return NextResponse.json({ success: false, error: 'Not found' }, { status: 404 })
  const host = await loadHostForOrg(db, event.host_id, orgId)
  if (!host) return NextResponse.json({ success: false, error: 'Not found' }, { status: 404 })
  if (event.status !== 'pending_review') {
    return NextResponse.json({ success: false, error: `Event is ${event.status}, not pending review.` }, { status: 409 })
  }

  // PUBLISHCHECK.1 — the host row is the one the org guard just read (HOST_COLS
  // carries its Stripe facts), so "could not check" cannot arise here.
  let warnings = []
  if (parsed.data.action === 'approve') {
    const checks = publishChecks(event, { host, audience: 'staff' })
    if (checks.blockers.length > 0) return NextResponse.json(publishBlockedBody(checks.blockers), { status: 409 })
    warnings = checks.warnings
  }

  const nowIso = new Date().toISOString()
  const patch = parsed.data.action === 'approve'
    ? { status: 'published', reviewed_at: nowIso, reviewed_by: user.id, rejected_reason: null }
    : { status: 'rejected', reviewed_at: nowIso, reviewed_by: user.id, rejected_reason: parsed.data.reason.trim() }
  // CAS-on-status (repo convention): only flip a row that's still
  // pending_review, so a concurrent approve+reject can't clobber each other.
  // 0 rows affected = another reviewer already moved it → 409, not a silent win.
  const { data: updated, error } = await db
    .from('race_events')
    .update(patch)
    .eq('id', event.id)
    .eq('status', 'pending_review')
    .select('id')
  if (error) {
    logError('host-event-review', 'review update failed', { eventId: event.id, err: error })
    return NextResponse.json({ success: false, error: 'Could not save the review. Try again.' }, { status: 500 })
  }
  if (!updated || updated.length === 0) {
    return NextResponse.json({ success: false, error: 'Event is no longer pending review.' }, { status: 409 })
  }

  // Fire-and-forget: tell the host their event was approved/rejected.
  // HOST_COLS includes name + email, so `host` is enough. Never changes
  // the response — the review already succeeded.
  try {
    await notifyHostEventReviewed({ db, event, host, action: parsed.data.action, reason: parsed.data.reason?.trim() || null })
  } catch (e) { logError('host-event-review', 'notify host failed', { err: e }) }

  return NextResponse.json({ success: true, data: { id: event.id, status: patch.status }, ...(warnings.length > 0 ? { warnings } : {}) })
})

// Host publishes their own draft event. (HOST-PORTAL.3)
//
// HOSTAUTOPUB.1 — no staff approval step: a draft (or a row left 'rejected' or
// 'pending_review' from before HOSTAUTOPUB.1) goes straight to 'published'.
// It is public at once when it is also active (eventIsPublic); staff take an
// event down with its active switch. The org's admins are TOLD, not asked
// (notifyAdminsEventPublished: a push and an email, nothing to decide).
//
// The UN1T-only levers stay forced off: they are written at create
// (hostEventDefaults) and no host route accepts them (HostEventSchema is
// strict), and this route writes only the status fields.
//
// PUBLISHCHECK.1 — an event that could not take a booking is not put on sale:
// publishChecks (src/lib/event-publish-checks.js) is asked first, and a
// blocked publish answers 409 with the reasons in `issues` and writes nothing.
// The date and booking-window findings stop only a FIRST publish: an event that
// has been on sale before (everPublished) always goes back on sale, and they
// ride the 200 as `warnings`.
// The host's Stripe facts are the session's own (getCurrentHost reads the host
// row on every request).
import { NextResponse } from 'next/server'
import { getHostSession } from '@/lib/app-host-auth'
import { createServerClient } from '@/lib/supabase'
import { notifyAdminsEventPublished } from '@/lib/host-notifications'
import { logError } from '@/lib/log'
import { HOST_PUBLISHABLE_STATUSES } from '@/lib/host-events'
import { PUBLISH_CHECK_COLS, publishChecks, publishBlockedBody } from '@/lib/event-publish-checks'
import { everPublished } from '@/lib/event-slug'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(_request, props) {
  const params = await props.params
  const session = await getHostSession()
  if (!session) return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })

  const db = createServerClient()
  const { data: event } = await db.from('race_events').select(`name, slug, location_id, ${PUBLISH_CHECK_COLS}`).eq('id', params.id).maybeSingle()
  if (!event || event.host_id !== session.host.id) return NextResponse.json({ success: false, error: 'Not found' }, { status: 404 })
  if (!HOST_PUBLISHABLE_STATUSES.includes(event.status)) {
    return NextResponse.json({ success: false, error: `Cannot publish an event that is ${event.status}.` }, { status: 409 })
  }

  // PUBLISHCHECK.1 — judged before anything is written.
  const { blockers, warnings } = publishChecks(event, { host: session.host, audience: 'host', republish: everPublished(event) })
  if (blockers.length > 0) return NextResponse.json(publishBlockedBody(blockers), { status: 409 })

  const submittedAt = new Date().toISOString()
  // CAS on the status read above, so a racing unpublish or a staff decision
  // on a leftover pending_review row cannot be overwritten. 0 rows = 409.
  const { data: updated, error } = await db.from('race_events').update({
    status: 'published',
    submitted_at: submittedAt,
    rejected_reason: null,
  }).eq('id', event.id).eq('status', event.status).select('id')
  if (error) return NextResponse.json({ success: false, error: error.message }, { status: 500 })
  if (!updated || updated.length === 0) {
    return NextResponse.json({ success: false, error: 'The event changed while you were publishing it. Reload and try again.' }, { status: 409 })
  }
  // Carried into the notify so the push dedupe key is per-PUBLISH (an event
  // taken off sale and published again tells staff again).
  event.submitted_at = submittedAt

  // Fire-and-forget: tell the org's admins a host event went live.
  // Never changes the response — the publish already succeeded.
  try {
    const { data: host } = await db
      .from('event_hosts')
      .select('id, name, email, organization_id')
      .eq('id', event.host_id)
      .single()
    if (host) {
      await notifyAdminsEventPublished({ db, event, host, orgId: host.organization_id })
    }
  } catch (e) { logError('host-event-submit', 'notify admins failed', { err: e }) }

  return NextResponse.json({ success: true, data: { id: event.id, status: 'published' }, ...(warnings.length > 0 ? { warnings } : {}) })
}

// POST /api/public/events/[slug]/step — EVENTFUNNEL.1
//
// The signup page's funnel-step beacon, the sibling of ../view. The widget
// posts its per-tab session id and one of the two steps only the browser
// knows: `form_start` (the visitor first touched the signup form) and
// `checkout_opened` (they were sent to the payment page). One row per
// (event, session, step) is kept; a repeat hits the unique key and is not
// counted. "Submitted" and "paid" are not beaconed: the stats read them from
// race_registrations (src/lib/event-stats.js).
//
// Same rules as the page view: a draft / unpublished / unknown event is 404,
// a signed-in staff member or host is not counted (`recorded:false`),
// telemetry never 5xxs the visitor (a failed insert is logged and answered
// `recorded:false`), and it is rate-limited per slug + IP. No auth — public
// page. It stores no attribution: the step is joined to the visit by the
// session id.

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createServerClient } from '@/lib/supabase'
import { checkRateLimit, getClientIp, rateLimitResponse } from '@/lib/rate-limit'
import { validateBody } from '@/lib/validate'
import { eventIsPublic } from '@/lib/host-events'
import { EVENT_FUNNEL_STEPS } from '@/lib/event-attribution'
import { isStaffOrHostViewer } from '@/lib/event-viewer'
import { logWarn } from '@/lib/log'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const StepBodySchema = z.object({
  session_id: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
  step: z.enum(EVENT_FUNNEL_STEPS),
})

const notFound = () => NextResponse.json({ success: false, error: 'Not found' }, { status: 404 })
const notRecorded = () => NextResponse.json({ success: true, data: { recorded: false } })

export async function POST(request, props) {
  const params = await props.params
  const db = createServerClient()
  const ip = getClientIp(request)
  const limit = await checkRateLimit(db, `event-step:${params.slug}:${ip}`, { max: 60, windowMs: 5 * 60_000 })
  if (!limit.allowed) return rateLimitResponse(limit)

  const validation = await validateBody(request, StepBodySchema)
  if (!validation.ok) return validation.response
  const body = validation.data

  const { data: race, error } = await db
    .from('race_events')
    .select('id, active, status')
    .eq('slug', params.slug)
    .eq('active', true)
    .eq('status', 'published')
    .maybeSingle()
  if (error) {
    logWarn('event-step', 'event read failed', { err: error, slug: params.slug })
    return notRecorded()
  }
  if (!race || !eventIsPublic(race)) return notFound()
  if (await isStaffOrHostViewer()) return notRecorded()

  const { error: insErr } = await db.from('event_funnel_steps').insert({
    race_event_id: race.id,
    session_id: body.session_id,
    step: body.step,
  })
  if (insErr) {
    // 23505 = this session already reached this step: by design, not news.
    if (insErr.code !== '23505') logWarn('event-step', 'funnel step not recorded', { err: insErr, slug: params.slug })
    return notRecorded()
  }
  return NextResponse.json({ success: true, data: { recorded: true } })
}

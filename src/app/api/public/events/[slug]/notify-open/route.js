// POST /api/public/events/[slug]/notify-open — OPENSOON.1
//
// Public, no auth: "tell me when booking opens", from the page of an event
// whose booking window has not opened yet. Stores an email address, and only
// that, on event_open_notices; the event-waitlist-offers cron sends
// ONE email when the window opens (src/lib/event-open-notices.js).
//
// A notice the person asked for, not marketing: no contact is created, no
// consent is written, nothing is emailed now. Asking twice is the same answer.
//
// Budget: 5 per 15 min per slug + IP (the waitlist join's), failing open, and
// the same bot check. Refuses (never adds a row) when the event:
//   - is not published, active and public           → 404 (as a missing event)
//   - is in the past                                → 409 past
//   - is already open for booking                   → 409 open ("book now")
//   - has closed                                    → 409 closed
//
// Answers only "done" or a refusal: never how many asked.

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createServerClient } from '@/lib/supabase'
import { checkRateLimit, getClientIp, rateLimitResponse } from '@/lib/rate-limit'
import { validateBody } from '@/lib/validate'
import { WAITLIST_EVENT_COLUMNS } from '@/lib/event-waitlist'
import { requestOpenNotice, openNoticeEligibility } from '@/lib/event-open-notices'
import { logError } from '@/lib/log'
import { refuseUnlessHuman } from '@/lib/turnstile'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const NotifyOpenSchema = z.object({
  email: z.string().trim().email().max(320),
})

const refuse = (status, code, error) => NextResponse.json({ success: false, error, code }, { status })

const REFUSALS = {
  past: [409, 'This event has already happened.'],
  open: [409, 'Booking is open now. Refresh the page to book.'],
  closed: [409, 'Booking for this event has closed.'],
}

export async function POST(request, props) {
  const params = await props.params
  const db = createServerClient()

  const ip = getClientIp(request)
  const limit = await checkRateLimit(db, `notify-open:${params.slug}:${ip}`, { max: 5, windowMs: 15 * 60_000 })
  if (!limit.allowed) {
    return rateLimitResponse(limit, 'Too many attempts. Please wait a few minutes and try again.')
  }

  const validation = await validateBody(request, NotifyOpenSchema)
  if (!validation.ok) return validation.response
  const notHuman = await refuseUnlessHuman(request, 'event-notify-open')
  if (notHuman) return notHuman
  const body = validation.data

  // race_events.slug is unique (mig 451): at most one row.
  const { data: race, error: raceErr } = await db
    .from('race_events')
    .select(WAITLIST_EVENT_COLUMNS)
    .eq('slug', params.slug)
    .eq('active', true)
    .eq('status', 'published')
    .maybeSingle()
  if (raceErr) {
    logError('event-open-notices', 'public ask: event read failed', { err: raceErr, slug: params.slug })
    return refuse(500, 'load_failed', 'Something went wrong. Please try again.')
  }

  // The one booking-window rule, on the event studio's clock (the locations
  // embed in WAITLIST_EVENT_COLUMNS carries the timezone).
  const verdict = race ? openNoticeEligibility(race) : 'not_public'
  if (verdict === 'not_public') return refuse(404, 'not_found', 'Event not found')
  if (verdict !== 'ok') return refuse(REFUSALS[verdict][0], verdict, REFUSALS[verdict][1])

  const asked = await requestOpenNotice(db, { race, email: body.email })
  if (asked.error) {
    return refuse(500, 'write_failed', 'We could not save that. Please try again.')
  }
  // No row id: the same answer whether or not this address had asked before.
  return NextResponse.json({ success: true })
}

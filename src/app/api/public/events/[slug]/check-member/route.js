// POST /api/public/events/[slug]/check-member
//
// Live email-check used by the public race signup widget as the
// captain/team-member types. Returns:
//   { is_member: boolean, applicable: boolean }
//
// Privacy posture:
//   - It answers the one thing the price display needs: whether the typed
//     email gets the member price. Anyone who knows an email can ask, so the
//     answer carries nothing else about the person: no name, no race history.
//   - Same response shape whether the email is unknown OR known-but-
//     not-a-member.
//   - Rate-limited per client address (60/min) across ALL of an
//     organisation's events, so the yes/no cannot be asked in bulk by
//     moving from one event's address to the next.
//
// No auth — this is a public-form helper.

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createServerClient } from '@/lib/supabase'
import { checkRateLimit, getClientIp, rateLimitResponse } from '@/lib/rate-limit'
import { validateBody } from '@/lib/validate'
import { validateMemberByEmail } from '@/lib/member-validation'

export const runtime = 'nodejs'

const Schema = z.object({
  email: z.string().email().max(320),
})

export async function POST(request, props) {
  const params = await props.params;
  const db = createServerClient()

  const ip = getClientIp(request)

  // Reading by slug validates the race exists and is active, gives the
  // location that scopes the contact lookup, and names the organisation the
  // limiter counts for. One indexed read, the same cost class as the limiter
  // RPC itself.
  const { data: race } = await db
    .from('race_events')
    .select('id, location_id, member_pricing_enabled, members_only, status, locations:location_id ( organization_id )')
    .eq('slug', params.slug)
    .eq('active', true)
    .eq('status', 'published')
    .maybeSingle()

  // SAAS-6: tenant-keyed, so one tenant's lookups can never consume another
  // tenant's window for the same IP. The tenant is the event's ORGANISATION,
  // not the event: a member lookup reads the whole organisation's members,
  // so every event of it shares one window. Nothing resolved shares an
  // 'unresolved' bucket.
  const tenant = race ? (race.locations?.organization_id || race.location_id || race.id) : 'unresolved'
  const limit = await checkRateLimit(db, `race-check-member:${tenant}:${ip}`, {
    max: 60,
    windowMs: 60_000,
  })
  if (!limit.allowed) {
    return rateLimitResponse(limit, 'Too many lookups. Please slow down.')
  }

  const validation = await validateBody(request, Schema)
  if (!validation.ok) return validation.response
  const { email } = validation.data

  if (!race) {
    return NextResponse.json({ success: false, error: 'Race not found' }, { status: 404 })
  }

  // If member pricing is disabled AND this isn't a members-only race,
  // there's no functional reason to check — short-circuit. Saves a
  // contacts query on a high-volume keystroke endpoint.
  if (!race.member_pricing_enabled && !race.members_only) {
    return NextResponse.json({
      success: true,
      data: { is_member: false, applicable: false },
    })
  }

  const result = await validateMemberByEmail({
    db,
    email,
    locationId: race.location_id,
    // PACKPRICE.1 — a training class-pack customer gets the member price, not a members-only place.
    trainingPacks: !race.members_only,
  })

  return NextResponse.json({
    success: true,
    data: { is_member: result.is_member, applicable: true },
  })
}

// POST /api/public/events/[slug]/promo-check
//
// EVENTFORM.1 — the signup form's "Apply" button: would this code apply to
// this booking, and what would the booking then cost? Public, no auth.
//
// READ-ONLY. It prices the booking and judges the code with the SAME functions
// the register route uses (validateEntryRoster, priceEntryRoster,
// judgeEntryPromo in src/lib/event-entry-pricing.js; entryCharge for the
// booking fee, the sum createRacePayment charges) and writes nothing: a use is
// taken only by claimPromoRedemption, in the register route, when the entry is
// made. The form still sends the code on submit and the register route judges
// it again, so this answer is a preview, never a promise.
//
// NOT AN ORACLE FOR CODES.
//   * Every refusal is one sentence (PROMO_CHECK_REFUSAL): unknown, switched
//     off, expired, used up, another event's, members-only. The answer never
//     says which, so it tells a guesser less than the register route does.
//   * The budget is tight (PROMO_CHECK_LIMIT) and is keyed on the client
//     address and the STUDIO whose codes are read (promo_codes.location_id),
//     not on the event: moving to another of the studio's events buys no more
//     guesses. It fails open (checkRateLimit), like every public limit.
//
// The bot check runs as on the register route (refuseUnlessHuman); the form
// sends a token of its own with each Apply.
//
// Body: { promo_code, team_size?, find_team?, emails?, entry_amount_cents? }.
// `emails` is the roster's emails in order (the registrant first; null for a
// blank one): the member rate is decided per email, exactly as on submit.

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createServerClient } from '@/lib/supabase'
import { checkRateLimit, getClientIp, rateLimitResponse } from '@/lib/rate-limit'
import { validateBody } from '@/lib/validate'
import { refuseUnlessHuman } from '@/lib/turnstile'
import { eventIsPublic } from '@/lib/host-events'
import { resolveEventHost, entryCharge } from '@/lib/event-hosts'
import { resolveEntryAmountSettings, validateEntryAmount } from '@/lib/charity-entry-amount'
import { resolveFindTeamSettings } from '@/lib/find-team'
import { validateEntryRoster, priceEntryRoster, judgeEntryPromo, PROMO_CHECK_REFUSAL, PROMO_CHECK_LIMIT } from '@/lib/event-entry-pricing'

export const runtime = 'nodejs'

const Schema = z.object({
  promo_code: z.string().trim().min(1).max(64),
  team_size: z.number().int().positive().max(50).optional(),
  find_team: z.boolean().optional(),
  emails: z.array(z.string().trim().max(320).nullable()).max(50).optional(),
  entry_amount_cents: z.number().int().positive().max(100000000).optional(),
})

const refusal = () => NextResponse.json({ success: true, data: { applies: false, message: PROMO_CHECK_REFUSAL } })
const badRequest = (error) => NextResponse.json({ success: false, error }, { status: 400 })

export async function POST(request, props) {
  const params = await props.params
  const db = createServerClient()
  const ip = getClientIp(request)

  // Read by slug first: it names the studio the budget counts for, as the
  // check-member route does. The same columns the register route prices from.
  const { data: race } = await db
    .from('race_events')
    .select(`
      id, location_id, kind, allowed_team_sizes, active, status,
      member_pricing_enabled, member_fee_cents, non_member_fee_cents,
      members_only, payment_currency, host_id, find_team, pricing_tiers,
      charity_enabled, charity
    `)
    .eq('slug', params.slug)
    .eq('active', true)
    .eq('status', 'published')
    .maybeSingle()

  const tenant = race?.location_id || 'unresolved'
  const limit = await checkRateLimit(db, `promo-check:${tenant}:${ip}`, PROMO_CHECK_LIMIT)
  if (!limit.allowed) {
    return rateLimitResponse(limit, 'Too many attempts. Please wait a few minutes and try again.')
  }

  const validation = await validateBody(request, Schema)
  if (!validation.ok) return validation.response
  // TURNSTILE.1 — the bot check, as the register route runs it (same helper:
  // off when not configured, logged only in monitor mode, 400 in enforce).
  const notHuman = await refuseUnlessHuman(request, 'event-promo-check')
  if (notHuman) return notHuman
  const body = validation.data

  if (!race || !eventIsPublic(race)) {
    return NextResponse.json({ success: false, error: 'Race not found' }, { status: 404 })
  }

  // The seats, as the register route counts them: a find_team solo is one
  // person; otherwise one of the event's own sizes.
  const findTeam = body.find_team === true
  if (findTeam && !(race.kind === 'race' && resolveFindTeamSettings(race).enabled)) return badRequest('Invalid booking details.')
  const teamSize = findTeam ? 1 : body.team_size
  if (!teamSize) return badRequest('Invalid booking details.')
  if (!findTeam && Array.isArray(race.allowed_team_sizes) && !race.allowed_team_sizes.includes(teamSize)) {
    return badRequest('Invalid booking details.')
  }
  // No more emails than seats: the seats are already one of the event's own
  // sizes (the register route's limit), so this caps every lookup below at
  // what the event can take. Refused before anything else is read.
  if ((body.emails || []).length > teamSize) return badRequest('Invalid booking details.')

  // CHARITYENTRY.1 — a chosen entry amount, held to the event's own range; a
  // missing one is the suggested amount, as on submit.
  const entryAmount = resolveEntryAmountSettings(race)
  let chosenEntryCents = null
  if (entryAmount.enabled) {
    const judged = validateEntryAmount(entryAmount, body.entry_amount_cents ?? entryAmount.suggested_cents)
    if (!judged.ok) return badRequest(judged.error)
    chosenEntryCents = judged.cents
  }

  const emails = body.emails || []
  const roster = Array.from({ length: teamSize }, (_, i) => {
    const email = typeof emails[i] === 'string' ? emails[i].toLowerCase().trim() : ''
    return { name: '', email: email.includes('@') ? email : null }
  })

  const validatedRoster = await validateEntryRoster(db, { race, roster, chosenEntryCents })
  const priced = await priceEntryRoster(db, { race, validatedRoster, chosenEntryCents })
  if (!priced.ok) {
    return NextResponse.json({ success: false, error: 'Pricing is unavailable right now. Please try again in a moment.', code: 'pricing_unavailable' }, { status: 503 })
  }
  const pricing = priced.pricing
  const entryCents = Math.max(0, Number(pricing.total_cents) || 0)

  const judged = await judgeEntryPromo(db, { race, promoCode: body.promo_code, pricing })
  // One sentence for every refusal; a code that takes nothing off (a free
  // booking) does not apply either.
  if (!judged.ok || !judged.code || judged.discountCents <= 0) return refusal()

  const host = await resolveEventHost(db, race)
  const charge = entryCharge(host, { ...pricing, total_cents: judged.totalCents })

  return NextResponse.json({
    success: true,
    data: {
      applies: true,
      currency: race.payment_currency || 'EUR',
      entry_cents: entryCents,
      discount_cents: judged.discountCents,
      total_cents: judged.totalCents,
      booking_fee_cents: charge.applicationFeeCents,
      payable_cents: charge.chargeCents,
    },
  })
}

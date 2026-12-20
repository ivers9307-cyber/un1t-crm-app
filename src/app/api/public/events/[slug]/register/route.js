// POST /api/public/events/[slug]/register
//
// Public team registration for a standalone race event. No auth.
// Rate-limited per IP same as /api/public/book.
//
// Flow (mig 084 update — adds member validation + payment kickoff):
//   1. Validate body shape
//   2. Look up race by slug; check it's active + within registration window
//   3. Validate team_size against allowed_team_sizes
//   4. Wave validation (mig 083) + per-wave capacity check
//   5. Find-or-create the captain contact
//   6. Find-or-create the team by (event, name) (resolveEventTeam,
//      TEAMNAMES.1); update size. A
//      find_team solo is deduped by person instead and always gets a fresh
//      team row of its own (FINDTEAM.8), which every later refusal discards
//      again (FINDTEAM.9: discardSoloTeam), so attempts never pile up rows.
//   7. Validate every member's email against UN1T members (mig 084)
//   8. members_only race? — refuse if any non-member detected
//   9. Compute pricing per head (member_fee × verified + non_member_fee × rest)
//  10. Refresh team_members with is_member + member_contact_id stamps
//  11. Insert race_registration row (status = pending_payment if paid,
//      confirmed if free)
//  12. Create race_payment + Revolut order (or mark paid for free entry)
//  13. Return either { payment_url, payment_token, payment_id } for the
//      embedded checkout, or { confirmed: true } for free entries.
//
// EVENT-WAITLIST.1: an optional `waitlist_token` (from a waitlist offer link,
// /event/<slug>?wl=<token>) marks that waitlist row claimed once the
// registration exists (free confirmed, or paid pending), and the lead's own
// row for this event (same email) is claimed either way. An abandoned
// checkout is re-opened by the offer round. Best effort, logged:
// it never changes the answer. This route stays the arbiter of who gets a
// freed place: the capacity gate above is the only gate.

import { NextResponse } from 'next/server'
import { getLocationOrgBrandName } from '@/lib/location-branding'
import { z } from 'zod'
import { createServerClient } from '@/lib/supabase'
import { checkRateLimit, getClientIp, rateLimitResponse } from '@/lib/rate-limit'
import { recordContactIp, requestAddress } from '@/lib/contact-ip-log'
import { validateBody } from '@/lib/validate'
import { validateTeamRoster, computeTeamPricing } from '@/lib/member-validation'
import { applyTierPricing } from '@/lib/pricing-tiers'
import { resolveCharitySettings } from '@/lib/charity-donations'
import { resolveEntryAmountSettings, validateEntryAmount, priceRaceAtChosenAmount } from '@/lib/charity-entry-amount'
import { resolveRegistrationQuestions, validateAnswers } from '@/lib/registration-questions'
import { normalizeCode, computeDiscountCents, promoCodeError, claimPromoRedemption, releasePromoRedemption, entryEverPaid, releasePromoForDeletedEntry } from '@/lib/promo-codes'
import { createRacePayment, refreshRacePaymentFromProvider } from '@/lib/race-payments'
import { sendRaceConfirmations } from '@/lib/race-confirmations'
import { resolveCustomerBaseUrl } from '@/lib/tenant-host'
import { findOrCreateRaceContact } from '@/lib/race-contact-linking'
import { writeContactTags } from '@/lib/contact-tags'
import { triggerSequencesForRaceRegistered } from '@/lib/sequences'
import { logWarn } from '@/lib/log'
import { checkedWrite } from '@/lib/checked-write'
import { wouldFit } from '@/lib/event-signups'
import { LIVE_REGISTRATION_STATUSES } from '@/lib/audience-filter'
import { eventIsPublic, resolveMasterLocationId } from '@/lib/host-events'
import { bookingWindow } from '@/lib/event-booking-window'
import { resolveEventAttribution } from '@/lib/event-attribution-server'
import { claimWaitlistOnRegistration, claimWaitlistByEmail } from '@/lib/event-waitlist'
import { resolveFindTeamSettings, soloTeamName, isSoloClosedForWave } from '@/lib/find-team'
import { resolveEventTeam } from '@/lib/event-team'
import { holdingPlaces, pendingLapsed } from '@/lib/entry-policy'
import { refuseUnlessHuman } from '@/lib/turnstile'

export const runtime = 'nodejs'

const RegisterSchema = z.object({
  // team_name / team_size / wave_id are required for race + the
  // ticketed kinds, but NOT for lead_gen (a name/email/phone capture
  // form with no team or wave). They're optional at the schema layer;
  // the handler enforces them for non-lead_gen kinds.
  team_name: z.string().trim().min(1).max(200).optional(),
  team_size: z.number().int().positive().max(50).optional(),
  wave_id: z.string().uuid().optional(),
  captain_name: z.string().trim().min(1).max(200),
  captain_email: z.string().email().max(320),
  // Phone is REQUIRED for event signups (operator follow-up / race-day
  // contact). Trim, require >= 7 digits so an empty or junk value is
  // rejected even if the client check is bypassed.
  captain_phone: z
    .string()
    .trim()
    .min(1, 'Phone number is required')
    .max(50)
    .refine((v) => v.replace(/\D/g, '').length >= 7, 'Enter a valid phone number'),
  members: z.array(z.object({
    name: z.string().trim().min(1).max(200),
    email: z.string().email().max(320).nullable().optional(),
  })).max(50).optional(),
  source: z.string().max(50).optional(),
  // CONSENT.4 — soft opt-in for marketing comms. Defaulted true
  // client-side; missing/undefined here is treated as true to
  // preserve back-compat for older form deployments still in cache.
  marketing_consent: z.boolean().optional(),
  // EVENTS-PROMO.1 — optional discount code applied to the ticket amount.
  promo_code: z.string().trim().max(64).optional(),
  // CHARITYENTRY.1 — the per-person amount the entrant chose, in cents, on an
  // event whose Charity day lets entrants choose. Ignored on a fixed-price event.
  entry_amount_cents: z.number().int().positive().max(100000000).optional(),
  // EVENT-WAITLIST.1 — the claim token from a waitlist offer link.
  waitlist_token: z.string().trim().max(1000).optional(),
  // FINDTEAM.3 — "Find me a team": a solo entrant with no team. Sent WITHOUT
  // team_name / team_size; the route books a team of one flagged
  // looking_for_team and staff place them later.
  find_team: z.boolean().optional(),
  // QUESTIONS.1 — answers to the event's registration questions, keyed by
  // question id: `entry` for the booking, `people[i]` for roster person i
  // (0 = the captain). Validated against the event's questions in the handler.
  // HOSTSTATS.1 — the first-touch attribution the tab remembered (utm_*, the
  // host-campaign `hc`, the referrer, a per-tab session id). Sanitised and
  // the campaign proven server-side; stored on the registration.
  attribution: z.record(z.string(), z.unknown()).nullable().optional(),
  answers: z.object({
    entry: z.record(z.string(), z.unknown()).optional(),
    people: z.array(z.record(z.string(), z.unknown()).nullable()).max(50).optional(),
  }).optional(),
})

// FINDTEAM.8 (C1) — how many suffixed names a solo's team row may try.
const SOLO_TEAM_NAME_TRIES = 20

/**
 * The true, current state of an existing registration before a re-book
 * decides what to do with it. For a pending booking the payment is refreshed
 * from the provider so a DEAD checkout session is never resumed: a Stripe
 * Checkout Session expires (~24h) and a Revolut order can lapse, after which
 * our row still reads 'pending' but the buyer's link no longer works. The
 * refresh flips a lapsed session to abandoned/cancelled (or catches a
 * just-completed one) inline.
 *
 * ENTRYPOLICY.1 — a pending entry older than the event's unpaid_hold_hours
 * is LAPSED (pendingLapsed): the provider is still asked, so a payment that
 * completed meanwhile confirms it, but a checkout that is merely still open
 * is never resumed; the row reads as stale and is cleared like a dead one.
 * @returns {Promise<{ regStatus: string, livePaymentId: string|null }>}
 */
async function resolveRebookState(db, reg, race) {
  let regStatus = reg.status
  let livePaymentId = null
  const lapsed = pendingLapsed(reg, Date.now(), race || null)
  if (lapsed) regStatus = 'lapsed'
  if (reg.status === 'pending_payment' && reg.active_payment_id) {
    const { data: pay } = await db
      .from('race_payments')
      .select('id, status, payment_provider, payment_provider_ref, connected_account_id')
      .eq('id', reg.active_payment_id)
      .maybeSingle()
    if (pay) {
      let refreshed = pay
      if (pay.status === 'pending') {
        try {
          refreshed = (await refreshRacePaymentFromProvider(db, pay)) || pay
        } catch {
          // Provider unreachable — trust the DB view (treat as live).
          refreshed = pay
        }
      }
      if (refreshed.status === 'pending') {
        if (!lapsed) livePaymentId = refreshed.id   // session still live → resume it (never a lapsed one)
      } else if (refreshed.status === 'completed') {
        regStatus = 'confirmed'                // paid in the meantime
      }
      // failed / abandoned / expired → livePaymentId null → re-register
    }
  }
  return { regStatus, livePaymentId }
}

/**
 * EVENTSEQ.1 — clear a stale entry a rebook found, and give back the promo use
 * of one that was never paid for. Order matters: the paid check first (while
 * the entry's payments are still there, and only when the row names a code),
 * then the delete, asking for the row it removed, then the use of THAT row
 * (releasePromoForDeletedEntry). A delete that fails removes nothing and gives
 * nothing back; a use that could not be given back is logged and the rebook
 * goes on.
 * @param {object} row  the stale registration as read (id, status, promo_code_id)
 * @param {(q:object)=>object} [scope]  extra filters on the delete
 * @returns {Promise<{error: object|null}>}
 */
async function clearStaleEntry(db, row, scope = (q) => q) {
  const paid = row.promo_code_id ? await entryEverPaid(db, row.id) : undefined
  const { data: gone, error } = await scope(db.from('race_registrations').delete().eq('id', row.id))
    .select('id, promo_code_id')
  if (error) return { error }
  try {
    const released = await releasePromoForDeletedEntry(db, Array.isArray(gone) ? gone[0] : gone, { statusBefore: row.status, paid })
    if (!released.ok) logWarn('race-register', 'promo use not given back for an unpaid entry cleared by a rebook', { registrationId: row.id, promo_code_id: released.codeId, err: released.error })
  } catch (e) {
    logWarn('race-register', 'promo use not given back for an unpaid entry cleared by a rebook', { registrationId: row.id, err: e })
  }
  return { error: null }
}

/**
 * FINDTEAM.9 — drop a solo's team row once its registration is gone, or was
 * never made. A solo's team row exists for exactly one registration (FINDTEAM.8
 * inserts a fresh one per attempt), so a refused or abandoned attempt would
 * otherwise leave a "<name> (looking for a team) N" row behind and use up the
 * SOLO_TEAM_NAME_TRIES suffixes for that name at the studio. Called on every
 * refusal after the team insert and on the stale-pending clear.
 *
 * race_registrations.team_id CASCADES on a team delete (mig 082), so the row
 * goes only once a count proves no registration points at it: a paid (or
 * placed, or live-checkout) solo's team always has one and is never touched,
 * and a pre-FINDTEAM.8 team row two namesakes shared stays while either's
 * registration does. team_members cascade with the team (mig 081). Best
 * effort: the request's answer is already decided, so a failure here is
 * logged, never thrown, and a row that stays behind costs one suffix.
 */
async function discardSoloTeam(db, teamId) {
  if (!teamId) return
  try {
    const { count, error: countErr } = await db
      .from('race_registrations')
      .select('id', { count: 'exact', head: true })
      .eq('team_id', teamId)
    if (countErr) {
      logWarn('race-register', 'solo team row kept: registration count unreadable', { teamId, err: countErr.message })
      return
    }
    if ((count || 0) > 0) return
    const { error } = await db.from('teams').delete().eq('id', teamId)
    if (error) logWarn('race-register', 'solo team row not discarded', { teamId, err: error.message })
  } catch (e) {
    logWarn('race-register', 'solo team row not discarded', { teamId, err: e })
  }
}

export async function POST(request, props) {
  const params = await props.params;
  const db = createServerClient()

  const ip = getClientIp(request)
  // SAAS-6: tenant-keyed (the event slug; shared prefix with the races
  // register route) — one tenant's registrations can never consume
  // another tenant's window for the same IP.
  const limit = await checkRateLimit(db, `race-register:${params.slug}:${ip}`, { max: 5, windowMs: 15 * 60_000 })
  if (!limit.allowed) {
    return rateLimitResponse(limit, 'Too many registration attempts. Please wait a few minutes and try again.')
  }

  const validation = await validateBody(request, RegisterSchema)
  if (!validation.ok) return validation.response
  // TURNSTILE.1 — bot check before anything is written (src/lib/turnstile.js).
  const notHuman = await refuseUnlessHuman(request, 'event-register')
  if (notHuman) return notHuman
  const body = validation.data

  // Look up the race — must be active. Joins waves so we can validate
  // wave_id belongs to this race and check per-wave capacity in one
  // round-trip. Also pulls the new pricing fields (mig 084).
  const { data: race, error: raceErr } = await db
    .from('race_events')
    .select(`
      id, location_id, name, slug, race_date, kind, capacity_mode, allowed_team_sizes,
      registration_opens_at, registration_closes_at, active, status,
      member_pricing_enabled, member_fee_cents, non_member_fee_cents,
      members_only, payment_currency, create_in_glofox, host_id, find_team, entry_policy, pricing_tiers, registration_questions,
      charity_enabled, charity,
      waves:race_waves ( id, start_time, capacity, label ),
      locations:location_id ( timezone )
    `)
    .eq('slug', params.slug)
    .eq('active', true)
    .eq('status', 'published')
    .single()
  if (raceErr || !race) {
    return NextResponse.json({ success: false, error: 'Race not found' }, { status: 404 })
  }

  // Belt-and-suspenders: never take a booking for a non-public
  // (unapproved host) event, even if the status=published filter above
  // were ever bypassed. Same 404 shape as a missing race.
  if (!race || !eventIsPublic(race)) {
    return NextResponse.json({ success: false, error: 'Race not found' }, { status: 404 })
  }

  // HOST-MASTER.4 — third-party host events place/match contacts at the org
  // MASTER location (Stillorgan), exempt-on-create; internal events unchanged.
  // Teams/registrations/payments stay keyed on the EVENT's location — only
  // where the contact rows live changes.
  let hostRow = null
  if (race.host_id) {
    const { data } = await db
      .from('event_hosts')
      .select('id, organization_id, anchor_location_id')
      .eq('id', race.host_id)
      .maybeSingle()
    hostRow = data || null
  }
  const contactLocationId = hostRow ? (await resolveMasterLocationId(db, hostRow) || race.location_id) : race.location_id
  const contactInsertFields = hostRow ? { automations_exempt: true } : {}

  // CHARITYSIGNUPOFF.1 — a charity day set to donations + raffle only takes no
  // entries, even from a form cached before the switch.
  {
    const charity = resolveCharitySettings(race)
    if (charity.enabled && charity.signup_off === true) {
      return NextResponse.json({
        success: false,
        error: 'Sign-up is not open for this event. You can still donate or buy raffle tickets on the event page.',
        code: 'signup_off',
      }, { status: 409 })
    }
  }

  // Registration-window check.
  const now = Date.now()
  // BOOKWINDOW.1 — one rule with the event page: an event with no closing time
  // shuts when it starts (its last session, on its studio's clock).
  const windowState = bookingWindow(race, { now }).state
  if (windowState === 'not_yet_open') {
    return NextResponse.json({
      success: false,
      error: 'Registration has not opened yet for this race.',
      code: 'not_open',
      opens_at: race.registration_opens_at,
    }, { status: 409 })
  }
  if (windowState === 'closed') {
    return NextResponse.json({
      success: false,
      error: 'Registration has closed for this race.',
      code: 'closed',
    }, { status: 409 })
  }

  // CHARITYENTRY.1 — choose-your-entry-amount. Judged before anything is
  // written. A form still cached from before the switch sends no amount: it
  // pays the suggested amount (the ticket price it was showing).
  const entryAmount = resolveEntryAmountSettings(race)
  let chosenEntryCents = null
  if (entryAmount.enabled) {
    const judged = validateEntryAmount(entryAmount, body.entry_amount_cents ?? entryAmount.suggested_cents)
    if (!judged.ok) {
      return NextResponse.json({
        success: false, error: judged.error, code: 'invalid_entry_amount',
        issues: [{ path: 'entry_amount', message: judged.error }],
      }, { status: 400 })
    }
    chosenEntryCents = judged.cents
  }

  // ─── lead_gen: pure data-capture form ───────────────────────────
  // No team, no wave, no payment. Capture name+email+phone, create a
  // confirmed 1-person registration (so it shows in the event roster +
  // count), drop the contact into the sales funnel with a per-event
  // slug tag + a generic 'lead_gen' tag, and return success.
  if (race.kind === 'lead_gen') {
    const leadName = (body.captain_name || '').trim()
    const leadEmail = body.captain_email.toLowerCase().trim()
    const leadPhone = (body.captain_phone || '').trim()

    const contactId = await findOrCreateRaceContact({
      db, locationId: contactLocationId, email: leadEmail, name: leadName, phone: leadPhone,
      insertFields: contactInsertFields,
    })
    if (!contactId) {
      return NextResponse.json({ success: false, error: 'Could not capture your details. Please try again.' }, { status: 500 })
    }
    // IPLOG.1 — the address this person used, on their contact's IP log. Never throws.
    await recordContactIp(db, { contactId, locationId: contactLocationId, action: 'event_entry', detail: race.name, ...requestAddress(request) })

    // Marketing consent (best-effort, same as the main path).
    try {
      const consent = body.marketing_consent !== false
      const { applyFormMarketingConsent } = await import('@/lib/marketing-consent')
      await applyFormMarketingConsent(db, { contactId, consent, source: 'event_form', ipAddress: ip, locationId: contactLocationId })
    } catch (e) { logWarn('lead-gen', 'marketing consent write error', { err: e }) }

    // Funnel tags — per-event slug tag + generic lead_gen tag. Both
    // idempotent; fire tag_added sequences exactly once.
    try {
      // HOST-MASTER.4b — tags are contact-scoped, so they live where the
      // CONTACT lives (the master location for host events), not where the
      // event runs; otherwise master-scoped segments never see them.
      await writeContactTags(db, { contactId, locationId: contactLocationId, tags: [`leadgen-${race.slug}`, 'lead_gen'] })
    } catch (e) { logWarn('lead-gen', 'tag write failed', { err: e }) }

    // Already captured for this form? Idempotent success (no dup row).
    const { data: dupe } = await db
      .from('race_registrations')
      .select('id, registered_at')
      .eq('race_event_id', race.id)
      .eq('contact_id', contactId)
      .eq('status', 'confirmed')
      .maybeSingle()
    if (dupe) {
      return NextResponse.json({
        success: true,
        data: { registration_id: dupe.id, registered_at: dupe.registered_at, race: { id: race.id, name: race.name, slug: race.slug }, payment: { free: true } },
        message: `You're already on the list for ${race.name}.`,
      })
    }

    // Synthetic 1-person team (team_id is NOT NULL on the registration).
    // Name includes the email so two leads with the same name don't
    // collide on the (race_event_id, name) unique index (mig 870).
    const leadTeamName = `${leadName || 'Lead'} \u2014 ${leadEmail}`
    // EVENTTEAM.1 — same team rule as every other signup.
    const leadTeam = await resolveEventTeam(db, {
      locationId: race.location_id, raceEventId: race.id, name: leadTeamName, size: 1, captainContactId: contactId,
    })
    if (!leadTeam.ok) {
      return NextResponse.json({ success: false, error: 'Could not capture your details. Please try again.' }, { status: 500 })
    }
    const teamId = leadTeam.teamId

    // QUESTIONS.1 — a lead-gen form asks too: the lead is the one person.
    const leadAnswers = validateAnswers(resolveRegistrationQuestions(race), body.answers, { peopleCount: 1 })
    if (!leadAnswers.ok) {
      return NextResponse.json({ success: false, error: 'Please answer the required questions.', code: 'invalid_answers', issues: leadAnswers.issues }, { status: 400 })
    }

    // Roster = just the lead. CHECKEDWRITE.1 — a roster that did not save stops
    // here, before the registration, so the person can simply try again.
    const leadRosterCleared = await checkedWrite('race-register', () => db.from('team_members').delete().eq('team_id', teamId),
      { message: 'lead roster not cleared', meta: { race_id: race.id, team_id: teamId } })
    const leadRosterSaved = leadRosterCleared.ok && await checkedWrite('race-register', () => db.from('team_members').insert({
      team_id: teamId, contact_id: contactId, name: leadName, email: leadEmail,
      role: 'captain', is_member: false, member_validation_status: 'not_applicable',
      answers: leadAnswers.people[0] ?? null,
    }), { message: 'lead roster not saved', meta: { race_id: race.id, team_id: teamId } }).then((r) => r.ok)
    if (!leadRosterSaved) {
      return NextResponse.json({ success: false, error: 'Could not capture your details. Please try again.' }, { status: 500 })
    }

    const { data: reg, error: regErr } = await db.from('race_registrations').insert({
      race_event_id: race.id, team_id: teamId, contact_id: contactId,
      status: 'confirmed', wave_id: null, team_composition: 'all_non_members',
      answers: leadAnswers.entry,
      // HOSTSTATS.1 — where the lead came from.
      attribution: await resolveEventAttribution(db, body.attribution, race, { requestHost: new URL(request.url).host }),
      // HOST-CONSENT.1 — persisted so the attendee sync can grant HOST consent.
      marketing_consent: body.marketing_consent !== false,
    }).select('id, registered_at').single()
    if (regErr) {
      return NextResponse.json({ success: false, error: 'Could not capture your details. Please try again.' }, { status: 500 })
    }

    // Fire race_registered sequences (best-effort).
    try { await triggerSequencesForRaceRegistered(reg.id) } catch (e) { logWarn('lead-gen', 'race_registered trigger failed', { err: e }) }

    return NextResponse.json({
      success: true,
      data: {
        registration_id: reg.id, registered_at: reg.registered_at, team_id: teamId,
        race: { id: race.id, name: race.name, slug: race.slug },
        payment: { free: true },
      },
      message: `Thanks${leadName ? ' ' + leadName : ''} \u2014 you're on the list.`,
    })
  }

  // FINDTEAM.3 — a solo "find me a team" entry. Refused outright on an event
  // that is not a race or has not switched it on; otherwise it is a team of one
  // (named for the captain), whatever team_name / team_size the body carries.
  const findTeam = body.find_team === true
  if (findTeam) {
    if (race.kind !== 'race') {
      return NextResponse.json({ success: false, error: 'This event does not offer team matching.', code: 'find_team_unavailable' }, { status: 400 })
    }
    if (!resolveFindTeamSettings(race).enabled) {
      return NextResponse.json({ success: false, error: 'Team matching is not available for this event.', code: 'find_team_disabled' }, { status: 400 })
    }
    if (Array.isArray(body.members) && body.members.length > 0) {
      return NextResponse.json({ success: false, error: 'A solo entry cannot name other team members.' }, { status: 400 })
    }
  }

  // Non-lead_gen kinds require a team + wave (schema marks them
  // optional only so the lead_gen body validates). A find_team solo needs
  // only the wave: its team of one is derived below.
  if (!body.wave_id || (!findTeam && (!body.team_name || !body.team_size))) {
    return NextResponse.json({ success: false, error: 'Missing registration details.' }, { status: 400 })
  }
  // The effective team: used everywhere below instead of body.team_*.
  const teamSize = findTeam ? 1 : body.team_size
  // FINDTEAM.8 (C1) — a solo's team name is only a starting point: the solo
  // gets its OWN team row, suffixed " 2", " 3", … on a name clash, so this is
  // reassigned to the name actually inserted.
  let teamName = findTeam ? soloTeamName(body.captain_name) : body.team_name.trim()

  // Team size validation. A find_team solo is a team of one regardless of the
  // sizes the event allows for teams.
  if (!findTeam && Array.isArray(race.allowed_team_sizes) && !race.allowed_team_sizes.includes(teamSize)) {
    return NextResponse.json({
      success: false,
      error: `Team size must be one of ${race.allowed_team_sizes.join(', ')} for this race.`,
    }, { status: 400 })
  }
  const expectedMemberCount = teamSize - 1
  const memberCount = Array.isArray(body.members) ? body.members.length : 0
  if (memberCount !== expectedMemberCount) {
    return NextResponse.json({
      success: false,
      error: `Expected ${expectedMemberCount} member(s) for a team of ${teamSize} (captain is the registrant).`,
    }, { status: 400 })
  }

  // Wave validation (mig 083). The submitted wave_id must belong to
  // this race; we then check the wave's capacity rather than a race-
  // wide cap.
  const wave = (race.waves || []).find((w) => w.id === body.wave_id)
  if (!wave) {
    return NextResponse.json({
      success: false,
      error: 'Selected wave does not belong to this race.',
      code: 'invalid_wave',
    }, { status: 400 })
  }
  // FINDTEAMWAVE.1 — this start time takes teams only. Refused before any team
  // row exists, so there is nothing to discard.
  if (findTeam && isSoloClosedForWave(resolveFindTeamSettings(race), wave.id)) {
    return NextResponse.json({ success: false, error: resolveFindTeamSettings(race).closed_note, code: 'find_team_wave_closed' }, { status: 409 })
  }
  if (wave.capacity != null) {
    // EVENTS-CAPACITY-MODE.1 — enforce the wave cap by teams (one per
    // registration, legacy default) or by people (sum of team sizes).
    const mode = race.capacity_mode === 'people' ? 'people' : 'teams'
    const waveLabel = wave.label || wave.start_time.slice(0, 5)
    if (mode === 'people') {
      // eslint-disable-next-line guardrails/no-uncapped-supabase-limit -- wave-capacity gate; a single race wave never holds >1000 registrations
      const { data: waveRegs } = await db
        .from('race_registrations')
        .select('status, registered_at, team:teams ( size )')
        .eq('race_event_id', race.id)
        .eq('wave_id', wave.id)
        // Count reserved-but-unpaid spots too, else concurrent paid signups oversell.
        .in('status', LIVE_REGISTRATION_STATUSES)
        .limit(2000)
      // ENTRYPOLICY.1 — an unpaid entry holds its place for the event's
      // unpaid_hold_hours only (holdsPlace); a lapsed one stops counting.
      if (!wouldFit(wave.capacity, holdingPlaces(waveRegs || [], Date.now(), race), 'people', teamSize, { held: true })) {
        // PUBCAP.1 — never tell the public how many places are left (Richard's
        // rule: capacity is never surfaced to customers). Say it won't fit,
        // not by how much. Full and "too big for what's left" read alike.
        const error = `A group of ${teamSize} won't fit in the ${waveLabel} wave. Pick another wave.`
        return NextResponse.json({ success: false, error, code: 'wave_full' }, { status: 409 })
      }
    } else if (!findTeam) {
      // FINDTEAM.3 — a teams-mode wave counts TEAMS: solos still looking for a
      // team are people, not teams, and a solo itself takes no team slot (so it
      // skips this check entirely, above). ENTRYPOLICY.1 — a team's unpaid
      // entry holds its slot for the event's unpaid_hold_hours (holdsPlace),
      // judged in JS on status + registered_at, as every other gate does.
      // eslint-disable-next-line guardrails/no-uncapped-supabase-limit -- wave-capacity gate; a single race wave never holds >1000 registrations
      const { data: teamRows } = await db
        .from('race_registrations')
        .select('status, registered_at, looking_for_team')
        .eq('race_event_id', race.id)
        .eq('wave_id', wave.id)
        .in('status', LIVE_REGISTRATION_STATUSES)
        .eq('looking_for_team', false)
        .limit(2000)
      if (!wouldFit(wave.capacity, holdingPlaces(teamRows || [], Date.now(), race), 'teams', 1, { held: true })) {
        return NextResponse.json({
          success: false,
          error: `The ${waveLabel} wave is full. Pick another.`,
          code: 'wave_full',
        }, { status: 409 })
      }
    }
  }

  // Find-or-create the captain contact via the shared helper.
  // CLASSIFY.2: lead_status is decommissioned; new contacts are
  // inserted without a stage and pick one up when a deal is later
  // attached (via the mig 155 trigger).
  const captainEmail = body.captain_email.toLowerCase().trim()
  const captainContactId = await findOrCreateRaceContact({
    db,
    locationId: contactLocationId,
    email: captainEmail,
    name: body.captain_name,
    phone: body.captain_phone || null,
    insertFields: contactInsertFields,
  })
  if (!captainContactId) {
    return NextResponse.json({
      success: false,
      error: 'Could not create captain contact.',
    }, { status: 500 })
  }
  // IPLOG.1 — the address the person entering used, on their contact's IP log
  // (the captain: a roster member someone else typed in is never recorded). Never throws.
  await recordContactIp(db, { contactId: captainContactId, locationId: contactLocationId, action: 'event_entry', detail: race.name, ...requestAddress(request) })

  // Re-book handling moved BELOW, after the team is resolved — the real
  // uniqueness is (race_event_id, team_id), so we key the resume/replace
  // logic on the team, not the captain's contact. A person is NOT blocked
  // from booking again (different team name = a new booking).

  // CONSENT.4 — soft opt-in for marketing comms. Applies to the
  // captain (the only contact whose phone we collect and the
  // registrant of record). Helper short-circuits for ClassPass
  // contacts. Best-effort — never blocks the registration response.
  try {
    const consent = body.marketing_consent !== false  // default true
    const { applyFormMarketingConsent } = await import('@/lib/marketing-consent')
    await applyFormMarketingConsent(db, {
      contactId: captainContactId,
      consent,
      source:    'event_form',
      ipAddress: ip,
      // HOST-MASTER.4: contacts for host events live at the org's master
      // location, so the consent relationship belongs there too — matching
      // the writeContactTags call above.
      locationId: contactLocationId,
    })
  } catch (e) {
    logWarn('event-register', 'marketing consent write error', { err: e })
  }

  // FINDTEAM.8 (C1) — a solo is deduped by PERSON, never by team name. Two
  // strangers with the same name would otherwise land on one synthesised team
  // row, and the re-book block below would then resume the first one's
  // checkout or delete their (paid, even placed) registration. So: this
  // contact's own looking_for_team rows at this event decide (confirmed or
  // placed → already registered; a live checkout → resume it; a stale
  // pending row → this person's own, cleared), and the solo then ALWAYS gets
  // a fresh team row of its own.
  let teamId
  if (findTeam) {
    const { data: ownSolos, error: ownErr } = await db
      .from('race_registrations')
      .select('id, status, active_payment_id, registered_at, promo_code_id, team_id, team:teams ( name )')
      .eq('race_event_id', race.id)
      .eq('contact_id', captainContactId)
      .eq('looking_for_team', true)
      .in('status', ['pending_payment', 'confirmed', 'placed'])
    if (ownErr) {
      return NextResponse.json({ success: false, error: 'Could not check your existing entry. Please try again.' }, { status: 500 })
    }
    const states = []
    for (const row of ownSolos || []) {
      states.push({ row, ...(await resolveRebookState(db, row, race)) })
    }
    const done = states.find((s) => s.regStatus === 'confirmed' || s.regStatus === 'placed')
    if (done) {
      return NextResponse.json({
        success: false,
        error: `Team "${teamName}" is already registered for ${race.name}.`,
        code: 'already_registered',
      }, { status: 409 })
    }
    const live = states.find((s) => s.livePaymentId)
    if (live) {
      const liveName = live.row.team?.name || teamName
      return NextResponse.json({
        success: true,
        data: {
          registration_id: live.row.id,
          team_id: live.row.team_id,
          team_name: liveName,
          race: { id: race.id, name: race.name, race_date: race.race_date, slug: race.slug },
          payment: { id: live.livePaymentId, free: false, status: 'pending', resumed: true },
        },
        message: `You've already started booking Team "${liveName}" — complete payment to confirm.`,
      })
    }
    // Every remaining row is this contact's own stale pending entry. Its team
    // row goes with it (FINDTEAM.9), once nothing else points at that team.
    for (const { row } of states) {
      const { error: delErr } = await clearStaleEntry(db, row, (q) => q.eq('contact_id', captainContactId)) // EVENTSEQ.1
      if (delErr) {
        return NextResponse.json({ success: false, error: 'Could not clear your earlier unfinished entry. Please try again.' }, { status: 500 })
      }
      await discardSoloTeam(db, row.team_id)
    }

    const baseName = teamName
    for (let attempt = 1; attempt <= SOLO_TEAM_NAME_TRIES && !teamId; attempt++) {
      const name = attempt === 1 ? baseName : `${baseName} ${attempt}`
      const { data: soloTeam, error: soloTeamErr } = await db
        .from('teams')
        // TEAMNAMES.1 — a team row belongs to its event (mig 870).
        .insert({ location_id: race.location_id, race_event_id: race.id, name, size: 1, captain_contact_id: captainContactId })
        .select('id')
        .single()
      if (soloTeamErr) {
        if (soloTeamErr.code === '23505') continue
        return NextResponse.json({ success: false, error: `Could not create team: ${soloTeamErr.message}` }, { status: 500 })
      }
      teamId = soloTeam.id
      teamName = name
    }
    if (!teamId) {
      return NextResponse.json({ success: false, error: 'Could not create your entry. Please try again.' }, { status: 500 })
    }
  }

  // EVENTTEAM.1 — the team row comes from resolveEventTeam: a typed name only
  // reuses a row that is already this captain's team with no entry at another
  // event; anything else gets a fresh row under the next free suffixed name.
  // Nothing is written to a reused row until the re-book checks below pass.
  let reusedTeam = false
  if (!findTeam) {
    const resolved = await resolveEventTeam(db, {
      locationId: race.location_id,
      raceEventId: race.id,
      name: teamName,
      size: teamSize,
      captainContactId,
    })
    if (!resolved.ok) {
      return NextResponse.json({
        success: false,
        error: resolved.reason === 'read_failed'
          ? 'Could not check the team name. Please try again.'
          : 'Could not create your team. Please try again.',
      }, { status: resolved.reason === 'read_failed' ? 503 : 500 })
    }
    teamId = resolved.teamId
    teamName = resolved.teamName
    reusedTeam = resolved.reused
  }

  // ─── re-book handling (EVENTS-REBOOK) ─────────────────────────────
  // A team holds at most ONE registration per event (UNIQUE
  // (race_event_id, team_id)); a team row belongs to one event and is keyed
  // by name there (TEAMNAMES.1), so re-submitting the same team name lands on
  // the same team. Instead of the old hard
  // "a registration already exists" error we:
  //   • pending_payment + a still-pending payment → RESUME it: return the
  //     existing payment so the buyer is sent back to their OWN
  //     /event-pay link and finishes the booking they started, never
  //     double-charged ("utilise the pending booking link");
  //   • confirmed (already paid) → genuine duplicate for THIS team, block
  //     (they can still book again under a different team name);
  //   • any other stale state (cancelled / no_show / abandoned, or pending
  //     with no usable payment) → discard the row so the fresh
  //     registration can take the (event, team) slot.
  // Different team name ⇒ a different team ⇒ a fresh booking, so the same
  // person can book multiple times. A solo's team row is brand new (above), so
  // it has no registration to find here.
  if (!findTeam) {
    const { data: teamReg } = await db
      .from('race_registrations')
      .select('id, status, active_payment_id, registered_at, promo_code_id')
      .eq('race_event_id', race.id)
      .eq('team_id', teamId)
      .maybeSingle()
    if (teamReg) {
      const { regStatus, livePaymentId } = await resolveRebookState(db, teamReg, race)

      // FINDTEAM.8 (C1) — a placed row is as final as a confirmed one: it
      // carries the solo's payment and its placement record, so no re-book
      // ever deletes it.
      if (regStatus === 'confirmed' || regStatus === 'placed') {
        return NextResponse.json({
          success: false,
          error: `Team "${teamName}" is already registered for ${race.name}.`,
          code: 'already_registered',
        }, { status: 409 })
      }
      if (livePaymentId) {
        return NextResponse.json({
          success: true,
          data: {
            registration_id: teamReg.id,
            team_id: teamId,
            team_name: teamName,
            race: { id: race.id, name: race.name, race_date: race.race_date, slug: race.slug },
            payment: { id: livePaymentId, free: false, status: 'pending', resumed: true },
          },
          message: `You've already started booking Team "${teamName}" — complete payment to confirm.`,
        })
      }
      // FINDTEAM.9 — a team entry that solos were placed into is as final as a
      // confirmed one whatever its own status reads: their rows point at it and
      // their payments ride on it, so it is never stale-deleted. An unreadable
      // count refuses too; a delete on a guess could strand a placement.
      const { count: placedCount, error: placedErr } = await db
        .from('race_registrations')
        .select('id', { count: 'exact', head: true })
        .eq('placed_into_registration_id', teamReg.id)
      if (placedErr) {
        return NextResponse.json({ success: false, error: 'Could not check the existing entry. Please try again.' }, { status: 500 })
      }
      if ((placedCount || 0) > 0) {
        return NextResponse.json({
          success: false,
          error: `Team "${teamName}" is already registered for ${race.name}.`,
          code: 'already_registered',
        }, { status: 409 })
      }
      // Stale/dead row (lapsed session, cancelled, no_show, abandoned, pending
      // with no usable payment, or ENTRYPOLICY.1 lapsed: an unpaid entry past
      // its hold): clear it so the flow below inserts a fresh registration and
      // mints a NEW payment session.
      const { error: staleErr } = await clearStaleEntry(db, teamReg) // EVENTSEQ.1
      if (staleErr) {
        return NextResponse.json({ success: false, error: 'Could not clear the earlier unfinished entry. Please try again.' }, { status: 500 })
      }
    }
    // EVENTTEAM.1 — the captain's own team, going ahead: now take the new size.
    if (reusedTeam) {
      const { error: sizeErr } = await db.from('teams').update({ size: teamSize }).eq('id', teamId)
      if (sizeErr) {
        return NextResponse.json({ success: false, error: 'Could not update your team. Please try again.' }, { status: 500 })
      }
    }
  }

  // ─── member validation (mig 084) ─────────────────────────────────
  // Compose the full roster (captain + others) and check each email
  // against UN1T members. Validation only matters when member pricing
  // is enabled OR the race is members_only — otherwise everyone is a
  // non-member by default and we skip the per-email contacts query.
  const fullRoster = [
    { name: body.captain_name, email: captainEmail },
    ...(body.members || []).map((m) => ({
      name: m.name,
      email: m.email ? m.email.toLowerCase().trim() : null,
    })),
  ]

  let validatedRoster
  // CHARITYENTRY.1 — a chosen amount has no member rate, so only a
  // members_only event still needs the lookup.
  if ((race.member_pricing_enabled && chosenEntryCents == null) || race.members_only) {
    validatedRoster = await validateTeamRoster({
      db,
      members: fullRoster,
      locationId: race.location_id,
    })
  } else {
    validatedRoster = fullRoster.map((m) => ({
      name: m.name,
      email: m.email,
      is_member: false,
      member_contact_id: null,
      status: 'not_applicable',
    }))
  }

  // members_only gate. Reject if any team member couldn't be verified.
  if (race.members_only) {
    const unverified = validatedRoster.filter((m) => !m.is_member)
    if (unverified.length > 0) {
      const names = unverified.map((m) => m.name || '(unnamed)').join(', ')
      // W1.S1b — the event's ORGANISATION brand, the same name the widget
      // prints (the public payload's organization_name, getOrgBrandName), so
      // the two never disagree and a host-anchor location's internal label
      // never shows. Never a literal; a refusal path, so read uncached.
      const brand = await getLocationOrgBrandName(db, race.location_id)
      if (findTeam) await discardSoloTeam(db, teamId) // FINDTEAM.9
      return NextResponse.json({
        success: false,
        error: brand
          ? `This race is open to ${brand} members only. We couldn't verify membership for: ${names}. Each team member must use the email on their ${brand} account.`
          : `This race is open to members only. We couldn't verify membership for: ${names}. Each team member must use the email on their member account.`,
        code: 'members_only_unverified',
        unverified_emails: unverified.map((m) => m.email).filter(Boolean),
      }, { status: 403 })
    }
  }

  // QUESTIONS.1 — the event's questions, answered for the entry and for every
  // person on the roster (captain first). A missing required answer or a bad
  // choice refuses the signup with field-level issues the form shows inline.
  const answered = validateAnswers(resolveRegistrationQuestions(race), body.answers, { peopleCount: validatedRoster.length })
  if (!answered.ok) {
    if (findTeam) await discardSoloTeam(db, teamId) // FINDTEAM.9
    return NextResponse.json({ success: false, error: 'Please answer the required questions.', code: 'invalid_answers', issues: answered.issues }, { status: 400 })
  }

  // TIERS.1 — the tier this entry gets (early bird, capacity tier, group
  // price) replaces the non-member fee before the breakdown. A failed tier
  // read never prices blind: 503, nothing inserted.
  const priced = await applyTierPricing(db, { race, headcount: validatedRoster.length })
  if (!priced.ok) {
    if (findTeam) await discardSoloTeam(db, teamId) // FINDTEAM.9
    return NextResponse.json({ success: false, error: 'Pricing is unavailable right now. Please try again in a moment.', code: 'pricing_unavailable' }, { status: 503 })
  }
  // Pricing breakdown.
  // CHARITYENTRY.1 — a chosen amount replaces the tier/member price outright.
  const pricing = computeTeamPricing({
    validatedRoster,
    race: chosenEntryCents != null ? priceRaceAtChosenAmount(priced.race, chosenEntryCents) : priced.race,
  })
  const appliedTier = chosenEntryCents != null ? null : priced.tier

  // ── Promo code (EVENTS-PROMO.1) ──────────────────────────────────────────
  // Applied to the ticket amount BEFORE the per-ticket booking fee. A bad code
  // is rejected so the customer sees why; a valid one reduces pricing.total_cents
  // (which drives the free-vs-paid branch + the charge). The code's use is
  // CLAIMED just before the registration is created (below): this check is the
  // early refusal, the claim is what holds the limit. Note: a 100%-off /
  // free-total code makes the booking fully free (no booking fee) via the
  // existing amount<=0 path.
  let appliedPromo = null
  let promoDiscountCents = 0
  const rawPromo = normalizeCode(body.promo_code)
  if (rawPromo) {
    // Exact match on the normalized (uppercased) code — never ILIKE with raw
    // customer input (a '%' would wildcard-match any code).
    const { data: code } = await db
      .from('promo_codes')
      .select('id, event_id, discount_type, discount_value, max_redemptions, redeemed_count, member_only, expires_at, active')
      .eq('location_id', race.location_id)
      .eq('code', rawPromo)
      .maybeSingle()
    const err = code
      ? promoCodeError(code, { eventId: race.id, isMemberOrder: (pricing.member_count || 0) > 0 })
      : 'That code isn’t valid.'
    if (err) {
      if (findTeam) await discardSoloTeam(db, teamId) // FINDTEAM.9
      return NextResponse.json({ success: false, error: err, code: 'invalid_promo_code' }, { status: 400 })
    }
    promoDiscountCents = computeDiscountCents(code, pricing.total_cents)
    pricing.total_cents = Math.max(0, pricing.total_cents - promoDiscountCents)
    appliedPromo = code
  }

  // Refresh team_members for THIS registration's roster, stamping
  // member-validation results AND contact_id linkage (mig 086).
  // Every member with an email gets a find-or-create contact lookup
  // — not just the captain — so race results show up on every
  // competitor's profile. Verified UN1T members already have
  // member_contact_id set; we still call findOrCreateRaceContact
  // because the contact_id column on team_members is the canonical
  // "who is this person" pointer.
  // CHECKEDWRITE.1 — a roster that did not save stops here, before the
  // registration and before any payment, so the person can simply try again.
  const rosterFailed = async () => {
    if (findTeam) await discardSoloTeam(db, teamId) // FINDTEAM.9
    return NextResponse.json({ success: false, error: 'Could not save your team. Please try again.' }, { status: 500 })
  }
  const rosterCleared = await checkedWrite('race-register', () => db.from('team_members').delete().eq('team_id', teamId),
    { message: 'roster not cleared', meta: { race_id: race.id, team_id: teamId } })
  if (!rosterCleared.ok) return rosterFailed()
  const memberRows = []
  for (let idx = 0; idx < validatedRoster.length; idx++) {
    const m = validatedRoster[idx]
    let contactId = idx === 0 ? captainContactId : null
    if (!contactId && m.email) {
      contactId = await findOrCreateRaceContact({
        db,
        locationId: contactLocationId,
        email: m.email,
        name: m.name,
        insertFields: contactInsertFields,
      })
    }
    memberRows.push({
      team_id: teamId,
      contact_id: contactId,
      name: m.name,
      email: m.email,
      role: idx === 0 ? 'captain' : 'member',
      is_member: !!m.is_member,
      member_validation_status: m.status,
      member_contact_id: m.member_contact_id || null,
      member_validated_at: m.status === 'verified' ? new Date().toISOString() : null,
      // QUESTIONS.1 — this person's answers (null when none asked or given).
      answers: answered.people[idx] ?? null,
    })
  }
  const rosterSaved = await checkedWrite('race-register', () => db.from('team_members').insert(memberRows),
    { message: 'roster not saved', meta: { race_id: race.id, team_id: teamId, members: memberRows.length } })
  if (!rosterSaved.ok) return rosterFailed()

  // EVENTS-PROMO.1 — take the code's use before the entry that carries the
  // discount exists. One conditional update per use, so a capped code is never
  // honoured past its limit by registrations that arrive together; the use is
  // given back if the entry is then not kept.
  let promoClaimed = false
  if (appliedPromo) {
    const claim = await claimPromoRedemption(db, appliedPromo, { eventId: race.id, isMemberOrder: (pricing.member_count || 0) > 0 })
    if (!claim.ok) {
      if (findTeam) await discardSoloTeam(db, teamId) // FINDTEAM.9
      if (claim.unavailable) {
        return NextResponse.json({ success: false, error: 'That code could not be applied right now. Please try again in a moment.', code: 'promo_unavailable' }, { status: 503 })
      }
      return NextResponse.json({ success: false, error: claim.error, code: 'invalid_promo_code' }, { status: 400 })
    }
    promoClaimed = claim.counted
  }
  const releasePromoClaim = async () => {
    if (!promoClaimed) return
    const released = await releasePromoRedemption(db, appliedPromo.id)
    if (!released.ok) logWarn('race-register', 'promo use not given back after a registration that was not kept', { promo_code_id: appliedPromo.id, err: released.error })
  }

  // Create the race_registration. Paid races start as pending_payment;
  // free races (total_cents=0) jump straight to confirmed via the
  // payment helper below.
  const initialStatus = pricing.total_cents > 0 ? 'pending_payment' : 'confirmed'
  const { data: registration, error: regErr } = await db
    .from('race_registrations')
    .insert({
      race_event_id: race.id,
      team_id: teamId,
      contact_id: captainContactId,
      status: initialStatus,
      wave_id: wave.id,
      team_composition: pricing.team_composition,
      promo_code_id: appliedPromo?.id || null,
      promo_discount_cents: appliedPromo ? promoDiscountCents : null,
      // TIERS.1 — the tier bought; only such entries consume tier seats.
      pricing_tier_id: appliedTier?.id ?? null,
      // QUESTIONS.1 — the entry-level answers.
      answers: answered.entry,
      // HOSTSTATS.1 — where the booking came from (null when the form sent none).
      attribution: await resolveEventAttribution(db, body.attribution, race, { requestHost: new URL(request.url).host }),
      // HOST-CONSENT.1 — persisted so the attendee sync can grant HOST consent
      // when the registration confirms (immediately for free, on payment for paid).
      marketing_consent: body.marketing_consent !== false,
      // FINDTEAM.3 — a solo awaiting placement; staff move them into a team.
      looking_for_team: findTeam,
    })
    .select('id, registered_at, wave_id, contact_id')
    .single()

  if (regErr) {
    await releasePromoClaim()
    // FINDTEAM.9 — the solo's fresh team row (and its member row, by cascade)
    // has nothing to belong to now.
    if (findTeam) await discardSoloTeam(db, teamId)
    if (regErr.code === '23505' || /duplicate key|unique/i.test(regErr.message || '')) {
      return NextResponse.json({
        success: false,
        error: `A registration already exists for this event. If this is you, check your email for the confirmation/payment link.`,
        code: 'already_registered',
      }, { status: 409 })
    }
    return NextResponse.json({ success: false, error: regErr.message }, { status: 500 })
  }

  // ─── kick off the payment (or mark paid for free entry) ──────────
  let paymentResult
  try {
    // W1.L3b — the checkout returns to the EVENT LOCATION's tenant host
    // (resolveCustomerBaseUrl floors to the CRM host, never throws past it).
    const baseUrl = await resolveCustomerBaseUrl(db, race.location_id)
    const returnUrl = `${baseUrl}/event/${race.slug}/confirmed?registration=${registration.id}`
    // Stripe-hosted checkout needs a cancel target (buyer backs out); Revolut
    // ignores it. Send them back to the event page.
    const cancelUrl = `${baseUrl}/event/${race.slug}`
    paymentResult = await createRacePayment({
      db,
      race,
      registration,
      captain: {
        name: body.captain_name,
        email: captainEmail,
        phone: body.captain_phone || null,
      },
      pricing,
      returnUrl,
      cancelUrl,
    })
  } catch (e) {
    // Roll back the registration so the team can retry — leaving a
    // pending_payment row with no payment is operator confusion. A solo's
    // team row goes with it (FINDTEAM.9), once the registration is gone.
    const { error: rollbackErr } = await db.from('race_registrations').delete().eq('id', registration.id)
    if (rollbackErr) {
      logWarn('race-register', 'registration rollback failed after payment init error', { registrationId: registration.id, err: rollbackErr.message })
    } else {
      // The entry is gone, so its use of the code is too.
      await releasePromoClaim()
      if (findTeam) await discardSoloTeam(db, teamId)
    }
    return NextResponse.json({
      success: false,
      error: `Could not start payment: ${e.message || 'unknown error'}`,
      code: 'payment_init_failed',
    }, { status: 502 })
  }

  // Fire the race_registered sequence trigger (Tier 1A) for an entry that is
  // CONFIRMED now: a free one (its payment row is written, so it is kept).
  // EVENTSEQ.1 — a paid entry is still pending_payment here and starts
  // nothing; markRacePaymentStatus starts it when the payment confirms the
  // entry, so someone who never pays is never sent "you're registered".
  // Best-effort — never blocks the registration response. Enrols every team
  // member with a contact_id, not just the captain.
  if (initialStatus === 'confirmed') {
    try {
      await triggerSequencesForRaceRegistered(registration.id)
    } catch (e) {
      logWarn('race-register', `race_registered trigger failed`, { err: e })
    }
  }

  // EVENT-WAITLIST.1 — booked through a waitlist offer: mark that row
  // claimed. Never throws (the helper reports); never changes the answer.
  if (body.waitlist_token) {
    const claim = await claimWaitlistOnRegistration(db, {
      token: body.waitlist_token, registrationId: registration.id, raceEventId: race.id,
    })
    if (!claim.claimed) {
      logWarn('race-register', 'waitlist claim not recorded', { reason: claim.reason, registrationId: registration.id })
    }
  }
  // ...and whether or not they used the link: the lead's own waitlist row for
  // this event (same email) is claimed too, so a booked person is never
  // offered again. No-op when they were not on the list.
  {
    const byEmail = await claimWaitlistByEmail(db, { raceEventId: race.id, email: captainEmail, registrationId: registration.id })
    if (!byEmail.claimed && byEmail.reason !== 'not_on_list') {
      logWarn('race-register', 'waitlist claim by email not recorded', { reason: byEmail.reason, registrationId: registration.id })
    }
  }

  // Free entry — fire confirmations immediately. Best-effort, never
  // fails the response.
  if (paymentResult.checkout.free) {
    try {
      await sendRaceConfirmations({ db, paymentId: paymentResult.payment.id })
    } catch (e) {
      logWarn('race-register', `free-entry confirmations failed`, { err: e })
    }
  }

  // GLOFOX3.3 (mig 145). When the event is opted in AND the
  // registration is already confirmed (free entry), push every team
  // member with a contact to Glofox in create-and-trial mode. For
  // paid registrations we DON'T push here — the Revolut webhook
  // flips status to 'confirmed' after payment lands, and the push
  // fires from there (see /api/webhooks/revolut for the post-pay
  // path). Pushing pre-payment would create Glofox accounts for
  // teams that abandon checkout.
  // Fire-and-forget; failures land in glofox_push_events for the
  // operator's Review tab (mig 143).
  if (race.create_in_glofox && paymentResult.checkout.free) {
    ;(async () => {
      try {
        const { findOrCreateGlofoxMember } = await import('@/lib/glofox-push')
        // Pull every team_member row we just inserted. team_members
        // already point at contact_id (mig 086) — only push members
        // with a contact_id (i.e. those who supplied an email).
        const { data: members } = await db
          .from('team_members')
          .select(`
            name, email, role, contact_id,
            contacts:contact_id ( id, name, email, first_name, last_name, phone, dob, location_id, glofox_member_id )
          `)
          .eq('team_id', teamId)
        for (const m of (members || [])) {
          if (!m.contacts || !m.contacts.id || !m.contacts.email) continue
          const c = m.contacts
          // Split name → first/last if either is missing (Glofox
          // /2.0/register insists on both).
          let { first_name, last_name } = c
          if ((!first_name || !last_name) && (c.name || m.name)) {
            const full = (c.name || m.name).trim().split(/\s+/)
            first_name = first_name || full[0] || ''
            last_name = last_name || (full.slice(1).join(' ') || '—')
          }
          try {
            await findOrCreateGlofoxMember({
              db,
              locationId: c.location_id,
              contact: { ...c, first_name, last_name },
              source: 'event_registration',
              createIfMissing: true,
              attachTrial: true,
            })
          } catch (e) {
            logWarn('race-register.glofox', `push failed for ${c.email}`, { err: e })
          }
        }
      } catch (e) {
        logWarn('race-register.glofox', `team-member fetch failed`, { err: e })
      }
    })()
  }

  return NextResponse.json({
    success: true,
    data: {
      registration_id: registration.id,
      registered_at: registration.registered_at,
      team_id: teamId,
      team_name: teamName,
      race: { id: race.id, name: race.name, race_date: race.race_date, slug: race.slug },
      pricing: {
        total_cents: pricing.total_cents,
        currency: race.payment_currency || 'EUR',
        member_count: pricing.member_count,
        non_member_count: pricing.non_member_count,
        member_fee_cents: pricing.member_fee_cents,
        non_member_fee_cents: pricing.non_member_fee_cents,
        // TIERS.1 — the tier this entry was priced at, or null (base price).
        tier: appliedTier ? { id: appliedTier.id, name: appliedTier.name } : null,
      },
      payment: {
        id: paymentResult.payment.id,
        free: paymentResult.checkout.free,
        token: paymentResult.checkout.token,
        url: paymentResult.checkout.url,
        status: paymentResult.payment.status,
      },
    },
    message: paymentResult.checkout.free
      ? `Team "${teamName}" registered for ${race.name}.`
      : `Team "${teamName}" registered — complete payment to confirm.`,
  })
}

// /api/webhooks/glofox — inbound receiver for Glofox webhooks
// (GLOFOX1 + GLOFOX1.6 refactor to per-location credentials).
//
// Glofox POSTs JSON for booking / membership / member / access
// events. We:
//   1. Parse the raw body to extract the branch_id (the only piece
//      of info we need BEFORE auth so we can look up the right
//      webhook secret per location).
//   2. Look up the location by branch_id (locations.settings.glofox.
//      branch_id matches the payload's branchId).
//   3. Verify the HMAC-SHA256 signature against THAT location's
//      webhook_secret. Wrong/missing → 401.
//   4. Record in glofox_webhook_events. NOTE (WEBHOOKAUDIT.1): event_id is
//      Glofox's ENTITY id (Payload.id), not an emission id, so a booking's
//      later events upsert this same row and it holds only the LATEST
//      event. Each processed delivery also writes one PII-free row to
//      glofox_webhook_attempts (src/lib/glofox-webhook-attempts.js).
//   5. Find the matching CRM contact by email, scoped to the
//      resolved location. MEMBER_CREATED for an unknown member
//      CREATES the contact in real time (single-member fetch +
//      applyMemberSync) and fires contact_created sequences
//      (SEQ-GLOFOX.1) — the nightly bulk sync stays excluded from
//      that trigger (mass-create guard).
//   6. Apply the mapped CRM tags (event type → tag list) and fire
//      any tag_added sequences listening for them.
//
// Auth is per-location: each Glofox branch can have its own
// webhook secret stored on its CRM location row. Lets multi-
// location operators rotate one secret without touching others.
//
// Dark-launch: GLOFOX_DARK_LAUNCH='true' (the only env var we
// keep) skips steps 5 + 6 — verify, audit, return 200. Lets us
// see real payload shapes before wiring action paths.

import { NextResponse } from 'next/server'
import { createServerClient } from '@/lib/supabase'
import { logError, logWarn } from '@/lib/log'
import {
  verifyGlofoxSignature,
  parseGlofoxEvent,
  tagsForGlofoxEvent,
  readGlofoxCredentialsByBranchId,
  glofoxFetch,
} from '@/lib/glofox'
import {
  triggerSequencesForTagsAdded,
  triggerSequencesForContactCreated,
  triggerSequencesForMembershipStateChange,
} from '@/lib/sequences/triggers'
import { applyInvoiceWebhook } from '@/lib/glofox-invoices'
import { alertGlofoxInvoiceSale } from '@/lib/glofox-sale-alert'
import { ringSaleAfterResponse } from '@/lib/sale-alert'
import { applyServiceWebhook } from '@/lib/glofox-services'
import { applyMembershipPauseWindow } from '@/lib/glofox-membership'
import { maybeEnrolDunning, exitDunningForContact, dunningActionFor } from '@/lib/dunning'
import { applyMemberSync } from '@/lib/glofox-sync'
import { markClassBookingCancelled } from '@/lib/class-bookings'
import { findGlofoxCrossoverContact } from '@/lib/glofox-crossover'
import { deadLetterWebhook } from '@/lib/webhook-dead-letter'
import { buildGlofoxWebhookAttempt, recordGlofoxWebhookAttempt } from '@/lib/glofox-webhook-attempts'
import { sendTrialScheduleFollowup, sendTrialSubscribeFollowup } from '@/lib/trial-purchase-meta-followups'
import { planPurchaseFromWebhook, recordPlanPurchasesSafely } from '@/lib/glofox-plan-purchases'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
// PAYLINK — this route awaits a Glofox pay-link fetch (8s abortable budget) inline; the platform default would cut a slow PAST_DUE event off mid-enrolment.
export const maxDuration = 30

const SIGNATURE_HEADER_CANDIDATES = [
  'signature',
  'x-glofox-signature',
  'x-signature',
]

function getSignatureHeader(request) {
  for (const name of SIGNATURE_HEADER_CANDIDATES) {
    const v = request.headers.get(name)
    if (v) return v
  }
  return null
}

export async function POST(request) {
  // WEBHOOKAUDIT.1 — when this delivery reached us (the event row's
  // received_at is when its ENTITY was first seen, not this delivery).
  const deliveredAt = new Date().toISOString()
  // Read raw body BEFORE parsing — HMAC must compute over the
  // bytes Glofox sent, not a re-stringified copy.
  const rawBody = await request.text()
  const signature = getSignatureHeader(request)
  const db = createServerClient()

  // GLOFOX-ROBUST — strip NUL bytes before parsing/storing. Postgres
  // jsonb rejects the NUL character, which silently fails the audit
  // payload types that contain them (observed: SERVICE_* deliveries
  // 200'd with no recorded row — a silently-dropped webhook). The HMAC
  // is still verified against the ORIGINAL bytes below.
  const bodyForParse = typeof rawBody === 'string' ? rawBody.replace(/\u0000/g, '') : rawBody

  // Parse once for branch_id lookup. On failure we do NOT silently drop
  // the delivery — dead-letter the raw body so it's visible + replayable.
  let payload
  try {
    payload = bodyForParse ? JSON.parse(bodyForParse) : {}
  } catch (e) {
    logWarn('glofox-webhook', 'invalid JSON body', { err: e?.message })
    await deadLetterWebhook(db, {
      provider: 'glofox',
      eventType: null,
      payload: {
        _unparsed_raw_body: (bodyForParse || '').slice(0, 8000),
        _content_type: request.headers.get('content-type') || null,
      },
      error: e,
    })
    return NextResponse.json({ success: true, status: 'invalid_json' })
  }
  const parsed = parseGlofoxEvent(payload)

  // 1. Look up the location's credentials by branch_id. No
  // branch_id in the payload OR no matching location → 401 (we
  // don't acknowledge events for unknown branches).
  if (!parsed.branchId) {
    logWarn('glofox-webhook', 'no branch_id in payload')
    return NextResponse.json({ success: false, error: 'Missing branch_id' }, { status: 400 })
  }
  const { creds, error: credsErr } = await readGlofoxCredentialsByBranchId(db, parsed.branchId)
  if (credsErr) {
    // REGISTRYREAD.1a: the lookup could not be made (a DB blip) — that is
    // not "unknown branch". 503 lets a sender that retries 5xx redeliver
    // (event_id UNIQUE dedupes below). Not dead-lettered: the body is
    // unverified until we can read the secret.
    logError('glofox-webhook', 'branch lookup failed; answering 503', { branch_id: parsed.branchId, err: credsErr })
    return NextResponse.json({ success: false, error: 'Temporarily unavailable' }, { status: 503 })
  }
  if (!creds) {
    logWarn('glofox-webhook', 'unknown branch_id', { branch_id: parsed.branchId })
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
  }

  // 2. Verify signature against THIS location's webhook secret.
  // Failing closed when the secret isn't set — operator must
  // paste it in Settings → Locations → Glofox Integration before
  // events are accepted.
  if (!creds.webhookSecret) {
    logWarn('glofox-webhook', 'webhook_secret not configured for branch', {
      branch_id: parsed.branchId, location_id: creds.locationId,
    })
    return NextResponse.json({ success: false, error: 'Webhook secret not configured' }, { status: 500 })
  }
  if (!verifyGlofoxSignature({ rawBody, signatureHeader: signature, secret: creds.webhookSecret })) {
    logWarn('glofox-webhook', 'signature verification failed', {
      branch_id: parsed.branchId, location_id: creds.locationId,
      hasSignature: !!signature, bodyLength: rawBody?.length || 0,
    })
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
  }

  // 3. Insert / upsert the event row. When event_id is null Glofox didn't
  // include one — we still record for debug.
  //
  // WEBHOOKAUDIT.1 — this is NOT a working dedup boundary, and must not be
  // "fixed" in passing. event_id is the ENTITY id (Payload.id), so 57% of
  // deliveries are a LATER event about a booking we already have a row for;
  // the upsert rewrites status to 'received' and returns it, so the
  // 'deduped' branch below never fires and each of those events is
  // processed, as it must be. Switching to ignoreDuplicates: true would
  // silently drop every one of them. A genuine retry of the same emission
  // (same Metadata.trace_id; 2 in 30 days) is processed again today. See
  // follow-up C46 GLOFOXDEDUP.1 before touching this.
  let eventRow
  if (parsed.eventId) {
    const { data, error } = await db
      .from('glofox_webhook_events')
      .upsert({
        event_id: parsed.eventId,
        event_type: parsed.eventType,
        branch_id: parsed.branchId,
        entity_id: parsed.entityId,
        contact_email: parsed.contactEmail,
        payload,
        signature,
        status: 'received',
      }, { onConflict: 'event_id', ignoreDuplicates: false })
      .select()
      .single()
    if (error) {
      logWarn('glofox-webhook', 'event row upsert failed', { err: error.message, event_id: parsed.eventId })
      await deadLetterWebhook(db, { provider: 'glofox', eventType: parsed.eventType, payload, error, locationId: creds.locationId })
      return NextResponse.json({ success: true, status: 'audit_failed' })
    }
    eventRow = data
    if (eventRow.status && eventRow.status !== 'received') {
      return NextResponse.json({ success: true, status: 'deduped', existing_status: eventRow.status })
    }
  } else {
    const { data, error } = await db
      .from('glofox_webhook_events')
      .insert({
        event_id: null,
        event_type: parsed.eventType,
        branch_id: parsed.branchId,
        entity_id: parsed.entityId,
        contact_email: parsed.contactEmail,
        payload,
        signature,
        status: 'received',
      })
      .select()
      .single()
    if (error) {
      logWarn('glofox-webhook', 'event row insert failed', { err: error.message })
      await deadLetterWebhook(db, { provider: 'glofox', eventType: parsed.eventType, payload, error, locationId: creds.locationId })
      return NextResponse.json({ success: true, status: 'audit_failed' })
    }
    eventRow = data
  }

  // 4. Dark-launch short-circuit. Verify + record, no action.
  if (process.env.GLOFOX_DARK_LAUNCH === 'true') {
    return NextResponse.json({ success: true, status: 'dark_launch', event_row_id: eventRow.id })
  }

  // WEBHOOKAUDIT.1 — everything markEvent needs to write this delivery's
  // attempt row beside the event row.
  const attemptCtx = { eventRowId: eventRow.id, locationId: creds.locationId, parsed, payload, deliveredAt }

  // 5–9. Action block — everything AFTER auth + dedup + dark-launch is the
  // "processing" boundary. If anything here throws unexpectedly (a bug, a
  // transient lib error, etc.) we capture a dead-letter row and still 200 the
  // provider. The inner try/catch blocks below (invoice, tag, sequences,
  // member-sync) are best-effort guards for known failure modes; this outer
  // catch is the safety net for anything else.
  // SALEALERT.1 — every INVOICE_UPDATED delivery reaches the sale alert exactly
  // once, whichever way processing exits below (a repeat delivery is absorbed
  // by the sale:glofox:<invoice id> dedup key). Scheduled once, up front; the
  // thunk waits for `saleContactSettled`, which the `finally` below resolves
  // with the contact the processing found (null when it found none or exited
  // early), so it rings with the contact whenever there is one.
  let saleContact = null
  let settleSaleContact = () => {}
  if (String(parsed.eventType || '').toUpperCase() === 'INVOICE_UPDATED') {
    const saleContactSettled = new Promise((resolve) => { settleSaleContact = resolve })
    ringSaleAfterResponse(async () => {
      await saleContactSettled
      return alertGlofoxInvoiceSale(db, { locationId: creds.locationId, payload, contact: saleContact })
    })
  }
  try {
    // 5. Map event type → tag list. Unknown events get marked but
    // not failed — Glofox might send domains we haven't mapped yet.
    const tags = tagsForGlofoxEvent(parsed.eventType)
    if (tags.length === 0) {
      await markEvent(db, attemptCtx, 'unknown_event_type', null, null)
      return NextResponse.json({ success: true, status: 'unknown_event_type', event_type: parsed.eventType })
    }

    // 6. Find the contact, scoped to the resolved location.
    // Lookup priority:
    //   a) email — preferred (MEMBER_UPDATED, INVOICE_UPDATED)
    //   b) glofox_member_id — fallback for BOOKING_* / MEMBERSHIP_*
    //      events which Glofox's payloads ship without an email
    //      (GLOFOX5.1).
    if (!parsed.contactEmail && !parsed.userId) {
      await markEvent(db, attemptCtx, 'failed', null, 'No contact_email or user_id in payload')
      return NextResponse.json({ success: true, status: 'no_email' })
    }

    let contact = null
    if (parsed.contactEmail) {
      const { data: contactRows, error: contactErr } = await db
        .from('contacts')
        .select('id, last_booked_at')
        .eq('location_id', creds.locationId)
        .eq('email', parsed.contactEmail)
        .limit(1)
      if (contactErr) {
        await markEvent(db, attemptCtx, 'failed', null, `Contact lookup by email: ${contactErr.message}`)
        return NextResponse.json({ success: true, status: 'lookup_error' })
      }
      contact = contactRows?.[0] || null
    }
    if (!contact && parsed.userId) {
      const { data: contactRows, error: contactErr } = await db
        .from('contacts')
        .select('id, last_booked_at')
        .eq('location_id', creds.locationId)
        .eq('glofox_member_id', parsed.userId)
        .limit(1)
      if (contactErr) {
        await markEvent(db, attemptCtx, 'failed', null, `Contact lookup by glofox_member_id: ${contactErr.message}`)
        return NextResponse.json({ success: true, status: 'lookup_error' })
      }
      contact = contactRows?.[0] || null
    }
    // 6a. GLOFOXSIBLING.1 — nothing at this studio: the member's one contact
    // may live at a sibling studio of the same organisation (one contact per
    // email per org, mig 712). Found that way, it is the same person; the
    // member-sync step below links it here (its contact_studios row with source glofox, mig 768).
    let crossoverHow = null
    if (!contact) {
      const x = await findGlofoxCrossoverContact(db, creds.locationId, {
        glofoxMemberId: parsed.userId || null, email: parsed.contactEmail || null, select: 'id, last_booked_at',
      })
      if (x.error) {
        await markEvent(db, attemptCtx, 'failed', null, `Contact lookup across the organisation: ${x.error}`)
        return NextResponse.json({ success: true, status: 'lookup_error' })
      }
      if (x.conflict) {
        logWarn('glofox-webhook', 'Glofox member matches more than one organisation contact', {
          locationId: creds.locationId, reason: x.conflict.reason, contact_ids: x.conflict.contact_ids,
        })
        await markEvent(db, attemptCtx, 'contact_ambiguous', null, x.conflict.reason)
        return NextResponse.json({ success: true, status: 'contact_ambiguous' })
      }
      if (x.contact) {
        contact = { id: x.contact.id, last_booked_at: x.contact.last_booked_at ?? null }
        crossoverHow = x.how
      }
    }
    // 6b. SEQ-GLOFOX.1 — real-time contact creation for brand-new Glofox
    // leads/members. MEMBER_CREATED for a contact we don't know used to
    // dead-end as contact_not_found: the webhook never creates, and the
    // nightly 3am bulk sync (which would eventually create the row)
    // deliberately does NOT fire contact_created sequences (mass-create
    // guard). Net effect: "new lead created in Glofox" automations never
    // fired. This path is per-event (one member per webhook), so the
    // mass-create concern doesn't apply: fetch the canonical member,
    // create through the shared sync write-path, and fire contact_created
    // ONLY on a genuine insert — applyMemberSync returning 'update' means
    // it matched an existing contact (e.g. same email), not a new person.
    let memberSyncResult = null
    const evUpper = String(parsed.eventType || '').toUpperCase().replace(/[.\-]/g, '_')
    if (!contact && parsed.userId && evUpper === 'MEMBER_CREATED') {
      try {
        const r = await glofoxFetch(creds, `/2.0/members/${encodeURIComponent(parsed.userId)}`)
        if (r.ok) {
          const body = await r.json()
          const fullMember = body?.data || body?.member || body
          memberSyncResult = await applyMemberSync(db, creds.locationId, fullMember, { creds })
          if (memberSyncResult?.contact_id) {
            contact = { id: memberSyncResult.contact_id }
            if (memberSyncResult.action === 'create') {
              try {
                await triggerSequencesForContactCreated(memberSyncResult.contact_id)
              } catch (e) {
                logWarn('glofox-webhook', 'contact_created trigger threw', { err: e?.message, contact_id: memberSyncResult.contact_id })
              }
            } else if (memberSyncResult.crossover && memberSyncResult.crossover_link?.linked) {
              // GLOFOXSIBLING.1 — a new Glofox signup whose contact lives at a
              // sibling studio has joined THIS studio: its contact_created
              // sequences fire here ('joined_studio'), as the un1t sync does.
              try {
                await triggerSequencesForContactCreated(memberSyncResult.contact_id, { locationId: creds.locationId })
              } catch (e) {
                logWarn('glofox-webhook', 'contact_created (joined studio) trigger threw', { err: e?.message, contact_id: memberSyncResult.contact_id })
              }
            }
          } else if (memberSyncResult?.error || memberSyncResult?.action === 'ambiguous') {
            // GLOFOXSIBLING.1 — the sync refused or failed (a refused insert, a
            // failed lookup, two candidate contacts). Recorded as what it is,
            // never as contact_not_found, which read as "nobody to match".
            const why = memberSyncResult.error || memberSyncResult.reason || 'ambiguous'
            logError('glofox-webhook', 'MEMBER_CREATED member sync did not produce a contact', {
              locationId: creds.locationId, action: memberSyncResult.action ?? null, error: why,
            })
            await markEvent(db, attemptCtx, memberSyncResult.action === 'ambiguous' ? 'contact_ambiguous' : 'failed', null, `Member sync: ${why}`)
            return NextResponse.json({ success: true, status: memberSyncResult.action === 'ambiguous' ? 'contact_ambiguous' : 'member_sync_failed' })
          }
        } else {
          memberSyncResult = { ok: false, status: r.status, reason: 'glofox_fetch_failed' }
        }
      } catch (e) {
        logWarn('glofox-webhook', 'lead-create member sync threw', { err: e?.message, user_id: parsed.userId })
        memberSyncResult = { ok: false, reason: 'threw', error: e?.message }
      }
    }

    // TRIALPRODUCTS.1 — a MEMBERSHIP_* delivery names the plan instance and its
    // catalogue membership: record it (glofox_plan_purchases, mig 892), also
    // for a member the CRM has not matched yet (contact_id null; a later sync
    // fills it). See recordWebhookPlanPurchase below for the failure rule.
    const isMembershipEvent = evUpper === 'MEMBERSHIP_CREATED' || evUpper === 'MEMBERSHIP_UPDATED' || evUpper === 'MEMBERSHIP_DELETED'

    if (!contact) {
      const unmatchedPlanPurchase = isMembershipEvent
        ? await recordWebhookPlanPurchase(db, payload, { locationId: creds.locationId, contactId: null })
        : null
      await markEvent(db, attemptCtx, 'contact_not_found', unmatchedPlanPurchase ? { plan_purchase: unmatchedPlanPurchase } : null, null)
      return NextResponse.json({
        success: true,
        status: 'contact_not_found',
        email: parsed.contactEmail,
        user_id: parsed.userId,
      })
    }

    saleContact = contact

    // 7a. GLOFOX2.1.20 — INVOICE_UPDATED side-effect. Mirror the
    // Glofox invoice into glofox_invoices + recompute the contact's
    // LTV aggregates. Best-effort: failures here log but don't abort
    // the rest of the webhook flow (tags + sequences still fire).
    let ltvResult = null
    const isInvoiceEvent = String(parsed.eventType || '').toUpperCase() === 'INVOICE_UPDATED'
    if (isInvoiceEvent) {
      try {
        ltvResult = await applyInvoiceWebhook(db, creds.locationId, contact.id, payload)
      } catch (e) {
        logWarn('glofox-webhook', 'invoice ltv update threw', {
          err: e?.message, contact_id: contact.id, event_id: parsed.eventId,
        })
        ltvResult = { ok: false, reason: 'threw', error: e?.message }
      }
    }

    // 7b. GLOFOX-REACTIVE / DUNNING.1 — event-driven dunning off the invoice
    // status, MEMBERSHIP invoices only (the churn radar's Overdue category).
    // PAST_DUE → enrol into the location's dunning sequence (opt-in via
    // locations.dunning_auto_enroll; paused members skipped; idempotent so a
    // retry storm collapses to one enrolment). PAID / FORGIVEN → stop any
    // in-flight dunning. A fee / class pack / custom charge never starts OR
    // stops a run — dunningActionFor returns null for those.
    // Best-effort: the helpers never throw, but guard anyway.
    let dunningResult = null
    if (isInvoiceEvent && ltvResult?.ok) {
      const invStatus = String(ltvResult.invoice_status || '').toUpperCase()
      const action = dunningActionFor(invStatus, ltvResult.is_membership)
      try {
        if (action === 'enrol') {
          dunningResult = await maybeEnrolDunning(db, creds.locationId, contact.id, {
            invoiceId: ltvResult.invoice_id, isMembership: true,
            // PAYLINK.4 — the invoice's own user id when the parser carried it;
            // capturePaymentForRun falls back to the contact's linked id.
            glofoxUserId: ltvResult.glofox_user_id || null,
          })
        } else if (action === 'exit') {
          // PAYLINK.4b — scope the exit to THIS invoice: a run refreshed onto
          // a newer failed invoice must not be cancelled by an older one settling.
          dunningResult = await exitDunningForContact(db, creds.locationId, contact.id, `invoice_${invStatus.toLowerCase()}`, { invoiceId: ltvResult.invoice_id })
        }
      } catch (e) {
        logWarn('glofox-webhook', 'reactive dunning threw', { err: e?.message, contact_id: contact.id })
      }
    }

    // 7c. GLOFOX-REACTIVE — SERVICE_* pause capture. Persist the pause
    // window (start / duration / resume_date — the only Glofox surface
    // that carries it) + denormalise onto the contact. On a real state
    // flip, fire membership_state_change sequences; when it flips to
    // paused, suppress any in-flight dunning (never dun a paused member).
    let serviceResult = null
    const isServiceEvent = evUpper === 'SERVICE_CREATED' || evUpper === 'SERVICE_UPDATED' || evUpper === 'SERVICE_DELETED'
    if (isServiceEvent) {
      try {
        serviceResult = await applyServiceWebhook(db, creds.locationId, contact.id, payload)
        const flip = serviceResult?.state_change
        if (flip) {
          try {
            await triggerSequencesForMembershipStateChange(contact.id, flip.from, flip.to)
          } catch (e) {
            logWarn('glofox-webhook', 'membership_state_change trigger threw', { err: e?.message, contact_id: contact.id })
          }
          if (flip.to === 'paused') {
            try {
              await exitDunningForContact(db, creds.locationId, contact.id, 'membership_paused')
            } catch (e) {
              logWarn('glofox-webhook', 'pause dunning-suppress threw', { err: e?.message, contact_id: contact.id })
            }
          }
        }
      } catch (e) {
        logWarn('glofox-webhook', 'service webhook threw', {
          err: e?.message, contact_id: contact.id, event_id: parsed.eventId,
        })
        serviceResult = { ok: false, reason: 'threw', error: e?.message }
      }
    }

    // 6c. SEQ-GLOFOX.2 — stamp glofox_first_booking once-ever on the first
    // booking we see for a contact. The flow builder's "has booked their
    // first class?" branch keys on this tag. Two guards keep it honest:
    //   - once-ever: if a contact_tags row has EVER existed (even removed
    //     by an operator), a first booking can't happen twice — we skip;
    //   - last_booked_at must be empty: long-standing members predate this
    //     tag (no backfill BY DESIGN — a backfill would mass-fire
    //     tag_added sequences), so without this guard a veteran's next
    //     booking would wrongly stamp "first". At this point in the
    //     request last_booked_at still holds the value from BEFORE this
    //     booking (step 9's member sync updates it afterwards).
    // Adding to `tags` here rides the step-7 apply loop + step-8
    // tag_added triggers, so "first booking" automations work too.
    if ((evUpper === 'BOOKING_CREATED' || evUpper === 'COURSE_BOOKING_CREATED') && !contact.last_booked_at) {
      try {
        const { data: fbRows } = await db
          .from('contact_tags')
          .select('id')
          .eq('contact_id', contact.id)
          .eq('tag', 'glofox_first_booking')
          .limit(1)
        if (!fbRows?.length) tags.push('glofox_first_booking')
      } catch (e) {
        logWarn('glofox-webhook', 'first-booking tag check threw', { err: e?.message, contact_id: contact.id })
      }
    }

    // 6d. TRIALFOLLOWUP.1 — a paid-trial buyer's first class booking is a
    // Schedule to Meta, and a membership after the trial is a Subscribe with
    // its price. Both once per purchase, both best-effort, both only when the
    // contact has a granted paid trial in the window (no-op for everyone else).
    let trialFollowup = null
    if (evUpper === 'BOOKING_CREATED' || evUpper === 'COURSE_BOOKING_CREATED') {
      try {
        trialFollowup = await sendTrialScheduleFollowup(db, { contactId: contact.id, locationId: creds.locationId, booking: payload?.Payload })
      } catch (e) {
        logWarn('glofox-webhook', 'trial schedule follow-up threw', { err: e?.message, contact_id: contact.id })
      }
    } else if (evUpper === 'MEMBERSHIP_CREATED') {
      try {
        trialFollowup = await sendTrialSubscribeFollowup(db, { contactId: contact.id, locationId: creds.locationId, membership: payload?.Payload })
      } catch (e) {
        logWarn('glofox-webhook', 'trial subscribe follow-up threw', { err: e?.message, contact_id: contact.id })
      }
    }

    // 7. Apply each tag using the same re-activate-or-insert pattern
    // as the apply_tag step in steps.js.
    const appliedTags = []
    for (const tag of tags) {
      try {
        const { data: existing } = await db
          .from('contact_tags')
          .select('id, removed_at')
          .eq('contact_id', contact.id)
          .eq('tag', tag)
          .order('added_at', { ascending: false })
          .limit(1)
        const row = existing?.[0]
        if (row && row.removed_at) {
          await db.from('contact_tags')
            .update({ removed_at: null, added_at: new Date().toISOString() })
            .eq('id', row.id)
        } else if (!row) {
          await db.from('contact_tags').insert({
            contact_id: contact.id,
            location_id: creds.locationId,
            tag,
          })
        }
        appliedTags.push(tag)
      } catch (e) {
        logWarn('glofox-webhook', `failed to apply tag ${tag}`, { err: e?.message, contact_id: contact.id })
      }
    }

    // 8. Fire tag_added sequences. Best-effort.
    if (appliedTags.length > 0) {
      try {
        await triggerSequencesForTagsAdded(contact.id, appliedTags)
      } catch (e) {
        logWarn('glofox-webhook', 'tag_added trigger threw', { err: e?.message })
      }
    }

    // 8b. TRIALPRODUCTS.1 — the plan purchase this delivery names, BEFORE the
    // member re-fetch below. Two writes of the instance in one delivery, and
    // no more: this one carries what only the payload knows (when the
    // instance was created; that it was deleted), and the re-fetch's
    // applyMemberSync records what only the member record knows (the plan
    // name, the expiry), exactly as it does for any sync. One row either way
    // (the unique key is the instance). Never add a third. Each is one round
    // trip for an instance already recorded; only a NEW instance costs a
    // catalogue read for its plan code (recordPlanPurchasesSafely).
    const planPurchaseResult = isMembershipEvent
      ? await recordWebhookPlanPurchase(db, payload, { locationId: creds.locationId, contactId: contact.id })
      : null

    // 9. GLOFOX5.1 — real-time member sync for state-changing events.
    // applyMemberSync detects trial-lifecycle transitions and writes
    // glofox_trial_engaged / _credits_low / _ended / _converted tags
    // (GLOFOX4.2). Without this, those tags only fired from the daily
    // 3am cron — a 24-hour delay between an actual class booking and
    // the operator-built sequences reacting to it.
    //
    // We re-fetch from /2.0/members/{id} rather than trust the webhook
    // payload because:
    //   - BOOKING events don't include the member's lead_status
    //   - MEMBERSHIP events don't include the booking aggregates
    //   - applyMemberSync needs the canonical member shape to compute
    //     credits + booking counts correctly
    // Best-effort: failures here log but don't fail the webhook.
    const MEMBER_SYNC_EVENTS = new Set([
      'MEMBER_UPDATED', 'MEMBER_CREATED',
      'BOOKING_CREATED', 'BOOKING_UPDATED', 'BOOKING_DELETED',
      'MEMBERSHIP_CREATED', 'MEMBERSHIP_UPDATED', 'MEMBERSHIP_DELETED',
      'COURSE_BOOKING_CREATED', 'COURSE_BOOKING_DELETED',
    ])
    // `!memberSyncResult` — 6b already fetched + synced this exact member
    // when it created the contact; don't do it twice in one delivery.
    if (!memberSyncResult && parsed.userId && MEMBER_SYNC_EVENTS.has(evUpper)) {
      try {
        const r = await glofoxFetch(creds, `/2.0/members/${encodeURIComponent(parsed.userId)}`)
        if (r.ok) {
          const body = await r.json()
          const fullMember = body?.data || body?.member || body
          memberSyncResult = await applyMemberSync(db, creds.locationId, fullMember, { creds })
        } else {
          memberSyncResult = { ok: false, status: r.status, reason: 'glofox_fetch_failed' }
        }
      } catch (e) {
        logWarn('glofox-webhook', 'real-time member sync threw', {
          err: e?.message, user_id: parsed.userId, event_type: parsed.eventType,
        })
        memberSyncResult = { ok: false, reason: 'threw', error: e?.message }
      }
    }

    // 9b. GLOFOXCANCEL.1 — a cancelled booking. The member sync above cannot
    // record it (Glofox stops listing a booking once it is cancelled), so the
    // roster, the booked counts and the pre-class reminder kept it as BOOKED.
    // The webhook names the booking (its entity id): mark that one row.
    // Best-effort, like the roster upsert: never fails the webhook.
    if (evUpper === 'BOOKING_DELETED' && parsed.entityId) {
      try {
        await markClassBookingCancelled(db, { locationId: creds.locationId, bookingId: parsed.entityId })
      } catch (e) {
        logWarn('glofox-webhook', 'class booking cancel mark threw', { err: e?.message })
      }
    }

    // 10. GLOFOX-REACTIVE — membership pause WINDOW. Glofox delivers a
    // pause as MEMBERSHIP_UPDATED (status=PAUSED, cycle.start_date =
    // resume date), NOT a service event. Runs AFTER the member sync so
    // glofox_membership_state is current for the multi-membership guard
    // (an active membership's event must not wipe another's live pause).
    let membershipPauseResult = null
    if (evUpper === 'MEMBERSHIP_CREATED' || evUpper === 'MEMBERSHIP_UPDATED' || evUpper === 'MEMBERSHIP_DELETED') {
      try {
        membershipPauseResult = await applyMembershipPauseWindow(db, contact.id, payload)
      } catch (e) {
        logWarn('glofox-webhook', 'membership pause window threw', { err: e?.message, contact_id: contact.id })
      }
    }

    await markEvent(db, attemptCtx, 'applied', {
      contact_id: contact.id, tags: appliedTags, ltv: ltvResult,
      service: serviceResult, membership_pause: membershipPauseResult,
      dunning: dunningResult, member_sync: memberSyncResult,
      // GLOFOXSIBLING.1 — how a sibling studio's contact was matched, if it was.
      crossover: crossoverHow,
      // TRIALFOLLOWUP.1 — the Schedule / Subscribe outcome, when one applied.
      trial_followup: trialFollowup,
      // TRIALPRODUCTS.1 — whether the plan purchase was recorded (MEMBERSHIP_* only).
      ...(planPurchaseResult ? { plan_purchase: planPurchaseResult } : {}),
    }, null)
    return NextResponse.json({
      success: true,
      status: 'applied',
      location_id: creds.locationId,
      contact_id: contact.id,
      tags: appliedTags,
      ltv: ltvResult,
      service: serviceResult,
      membership_pause: membershipPauseResult,
      dunning: dunningResult,
      member_sync: memberSyncResult ? { applied: memberSyncResult.action || memberSyncResult.ok || false } : null,
    })
  } catch (e) {
    logWarn('glofox-webhook', 'processing threw unexpectedly', {
      err: e?.message, event_type: parsed.eventType, event_id: parsed.eventId,
    })
    // WEBHOOKAUDIT.1 — the dead letter keeps the payload; the attempt row
    // keeps this delivery in the entity's history. In parallel; neither throws.
    await Promise.all([
      deadLetterWebhook(db, {
        provider: 'glofox',
        eventType: parsed.eventType || null,
        payload,
        error: e,
        locationId: creds.locationId,
      }),
      // A builder, not a row: recordGlofoxWebhookAttempt runs it inside its
      // own try, so nothing about the attempt can throw out of this catch.
      recordGlofoxWebhookAttempt(db, () => buildGlofoxWebhookAttempt({
        ...attemptCtx, status: 'processing_failed', result: null, errorMessage: e?.message || 'threw',
      })),
    ])
    // Always 200 Glofox — we have the raw payload in dead_letter for replay.
    return NextResponse.json({ success: true, status: 'processing_failed_dead_lettered' })
  } finally {
    settleSaleContact()
  }
}

// TRIALPRODUCTS.1 — record the plan purchase a MEMBERSHIP_* delivery names.
// Best-effort, like every other side effect of this route: it never throws and
// never changes the event's status or the 200. This route is inline, not a
// queue: nothing re-reads a 'failed' event, so marking the delivery failed
// would only misreport the tags, the member sync and the rest that DID apply.
// A failure is logged at error level (recordPlanPurchasesSafely) and kept on
// the event row's result (plan_purchase.ok false); the row is recovered by the
// member re-fetch in this same delivery and by every later member sync, both
// of which record the instance from the member record.
async function recordWebhookPlanPurchase(db, payload, { locationId, contactId }) {
  try {
    const row = planPurchaseFromWebhook(payload, { locationId, contactId })
    if (!row) return { ok: true, written: 0, reason: 'no_purchase_in_payload' }
    return await recordPlanPurchasesSafely(db, [row], { scope: 'glofox-webhook', locationId })
  } catch (e) {
    logError('glofox-webhook', 'plan purchase record threw', { locationId, error: e?.message || 'threw' })
    return { ok: false, written: 0, error: e?.message || 'threw' }
  }
}

// Marks the event row AND writes this delivery's attempt row
// (WEBHOOKAUDIT.1). The two writes are independent, so they go in parallel:
// no round trip is added to the delivery. Neither can throw or change the
// response; a failure of either is one logWarn.
async function markEvent(db, ctx, status, result, errorMessage) {
  const processedAt = new Date().toISOString()
  const markRow = (async () => {
    try {
      const { error } = await db
        .from('glofox_webhook_events')
        .update({
          status,
          result,
          error_message: errorMessage,
          processed_at: processedAt,
        })
        .eq('id', ctx.eventRowId)
      // This { error } used to be discarded (only a throw was caught), so a
      // refused audit update left the row at 'received' in silence.
      if (error) logWarn('glofox-webhook', 'event row update failed', { status, code: error.code || null, err: error.message })
    } catch (e) {
      // Audit-update failure must not 500 the webhook.
      logWarn('glofox-webhook', 'event row update threw', { status, err: e?.message })
    }
  })()
  // A builder, not a row: it runs inside recordGlofoxWebhookAttempt's try.
  const recordAttempt = recordGlofoxWebhookAttempt(db, () => buildGlofoxWebhookAttempt({
    ...ctx, status, result, errorMessage, processedAt,
  }))
  await Promise.all([markRow, recordAttempt])
}

import { createServerClient } from '@/lib/supabase'
import { NextResponse } from 'next/server'
import { refreshWindow, parseConsentKeyword, pickInboundContact, markUndeliverableIfPermanent } from '@/lib/whatsapp'
import { consentTextOf } from '@/lib/whatsapp-consent-keywords'
import { recountBroadcastSendCounters } from '@/lib/whatsapp-broadcast-counters'
import { applyWhatsappConsentKeyword, applyMetaUserPreference } from '@/lib/whatsapp-consent'
import { handleFlowCompletion, publishFlowClassBooking } from '@/lib/whatsapp-flow/completion.js'
import { FLOW_SUBMISSION_BODY, FLOW_UNPROCESSED_BODY, sendFlowSubmissionReply } from '@/lib/whatsapp-flow/booking-notice'
import { resolveWhatsAppNumberByPhoneNumberId, classifyInboundOwner, studiosUsingNumbers } from '@/lib/whatsapp-config'
import { routeInboundThread } from '@/lib/whatsapp-inbound-route'
import { touchContactStudio, studiosOfContacts } from '@/lib/contact-studios'
import { verifyMetaSignature, safeEqual } from '@/lib/webhook-auth'
import { sendPush, sendPushToRolesAtLocation } from '@/lib/push'
import { MANAGER_ROLES } from '@/lib/schemas'
import { recordWebhookEvent, WEBHOOK_PROVIDERS } from '@/lib/webhook-events'
import { maybeAutoReply, markVoiceNoteForStaff, markLateMessageForStaff } from '@/lib/agent/auto-reply'
import { keepUnsavedInbound, tooLateForAgent, inboundEventId } from '@/lib/whatsapp-inbound-keep'
import { transcribeInboundVoiceNote, voiceNoteLostItsTurn } from '@/lib/wa-voice/transcribe'
import { resendVoiceReplyAsText } from '@/lib/wa-voice/reply-fallback'
import { resolveNewSenderStudio } from '@/lib/wa-studio-pick/resolve'
import { applyTemplateEvent } from '@/lib/whatsapp-template-events'
import { NUMBER_EVENT_FIELDS, applyNumberEvent, studiosForNumbers } from '@/lib/whatsapp-number-events'
import { FLOW_EVENT_FIELDS, applyFlowEvent } from '@/lib/whatsapp-flow-events'
import { recordCtwaTouch } from '@/lib/meta-capi'
import { pricingColumnsFromStatus } from '@/lib/whatsapp-pricing'
import { ensureMediaRehosted } from '@/lib/whatsapp-media-server'
import { captureInboundBsuid } from '@/lib/whatsapp-bsuid'
import { inboundSender } from '@/lib/whatsapp-address'
import { parseEchoMessages, parseSyncContacts, parseHistoryMessages, nextHistorySyncState, parseAccountUpdateEvent, nextCoexistenceLinkState, COEX_LINK_EVENTS } from '@/lib/whatsapp-coexistence'
import { syncContactMatchOnly, ingestCoexistenceMessage } from '@/lib/whatsapp-coexistence-ingest'
import { orgLocationIdsFor, scopeFor } from '@/lib/inbound-contact-match'
import { buttonTapBody, interactiveReplyBody } from '@/lib/whatsapp-inbound-tap'
import { logError } from '@/lib/log'
import { inboundPatch } from '@/lib/inbox-state'

// Force Node.js runtime — we use node:crypto for HMAC verification.
export const runtime = 'nodejs'
// MIAKEEP.1 — a set limit. The route had none, so a slow turn (Mia's model
// calls, each with retries) ran until whatever the platform default was and
// was then cut off with nothing recorded.
export const maxDuration = 300

// GET — Meta webhook verification (required for setup)
export async function GET(request) {
  const { searchParams } = new URL(request.url)
  const mode = searchParams.get('hub.mode')
  const token = searchParams.get('hub.verify_token')
  const challenge = searchParams.get('hub.challenge')

  const verifyToken = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN
  if (!verifyToken) {
    console.error('WHATSAPP_WEBHOOK_VERIFY_TOKEN is not set — refusing verification')
    return NextResponse.json({ success: false, error: 'Server misconfigured' }, { status: 500 })
  }

  if (mode === 'subscribe' && safeEqual(token || '', verifyToken)) {
    return new Response(challenge, { status: 200 })
  }

  return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 })
}

// POST — Incoming messages and status updates from Meta
export async function POST(request) {
  // Read the raw body FIRST — HMAC must be computed over the exact bytes
  // Meta sent. Reading it via request.json() would consume the body and
  // re-serialising would not byte-match.
  const rawBody = await request.text()
  const signature = request.headers.get('x-hub-signature-256')
  const appSecret = process.env.WHATSAPP_APP_SECRET

  // Fail CLOSED: refuse if the App Secret isn't configured rather than
  // accept spoofable inbound (the agent now acts on these messages). 500
  // (not 403) so Meta retries for ~24h and recovery is just setting the
  // env var — mirrors the Postmark webhook posture.
  if (!appSecret) {
    console.error('[security] WHATSAPP_APP_SECRET is not set — refusing WhatsApp webhook (fail closed).')
    return NextResponse.json({ success: false, error: 'Server misconfigured' }, { status: 500 })
  }
  const result = verifyMetaSignature(rawBody, signature, appSecret)
  if (!result.ok) {
    console.warn(`WhatsApp webhook rejected: ${result.reason}`)
    return NextResponse.json({ success: false, error: 'Invalid signature' }, { status: 403 })
  }

  let body
  try {
    body = JSON.parse(rawBody)
  } catch {
    return NextResponse.json({ success: false, error: 'Invalid JSON' }, { status: 400 })
  }

  const db = createServerClient()
  // MIAKEEP.1 — set when a message could be neither saved nor parked: the one
  // case this route answers Meta non-2xx, so Meta sends the delivery again.
  let askMetaToResend = false

  try {
    const entries = body.entry || []
    if (process.env.NODE_ENV !== 'production') {
      console.log('WhatsApp webhook received:', rawBody.substring(0, 500))
    }

    for (const entry of entries) {
      const changes = entry.changes || []

      const TEMPLATE_FIELDS = new Set([
        'message_template_status_update',
        'message_template_quality_update',
        'template_category_update',
      ])
      const COEXISTENCE_EVENT_FIELDS = new Set(['smb_message_echoes', 'smb_app_state_sync', 'history'])

      for (const change of changes) {
        if (TEMPLATE_FIELDS.has(change.field)) {
          await handleTemplateEvent(db, change.field, change.value)
          continue
        }
        if (NUMBER_EVENT_FIELDS.has(change.field)) {
          // entry.id is the WABA — account-level events carry no phone number
          // and are scoped to that WABA's locations (W0.13).
          // handleNumberEvent never throws (its own try/catch), so a failure
          // in it cannot stop the coexistence dispatch below.
          await handleNumberEvent(db, change.field, change.value, entry.id)
          if (change.field === 'account_update') {
            // WA-COEX.7 — account_update is a SHARED field, so it is dispatched
            // to BOTH handlers, number-event first: the WA-HEALTH path above
            // (bans / restrictions / verification → manager push) AND the
            // WA-COEX.6 coexistence link lifecycle (ACCOUNT_OFFBOARDED /
            // ACCOUNT_RECONNECTED → signup_meta.coex_link + manager push).
            // Routed by WABA id (entry.id): account_update carries NO
            // metadata.phone_number_id, so the phone-number routing every
            // other branch uses cannot resolve it. From WA-COEX.6 to WA-COEX.7
            // this call lived in its own `if` AFTER this branch's `continue`,
            // so it never ran from a real webhook.
            try { await handleAccountUpdateEvent(db, entry.id, change.value) }
            catch (e) { console.error('[wa-webhook] account_update failed:', e?.message) }
          }
          continue
        }
        if (FLOW_EVENT_FIELDS.has(change.field)) {
          await handleFlowEvent(db, change.value)
          continue
        }
        if (change.field === 'user_preferences') {
          // Meta's in-app "stop marketing messages" control — a consent signal
          // separate from STOP keywords. Best-effort per entry; never throws out.
          // WAORGNUMBER.3 (R6) — the preference arrives on ONE number; the contact
          // lookup is scoped to that number's organisation. An unroutable number
          // resolves to no studio: an opt-out then applies to every contact with
          // the number, an opt-in applies nothing (logged below).
          let prefStudio = null
          try {
            const owner = classifyInboundOwner(await resolveWhatsAppNumberByPhoneNumberId(change.value?.metadata?.phone_number_id))
            if (owner.action === 'location') prefStudio = owner.locationId
          } catch (e) { console.error('[wa-webhook] user_preferences number lookup failed:', e?.message) }
          for (const pref of change.value?.user_preferences || []) {
            try {
              const r = await applyMetaUserPreference(db, pref, prefStudio)
              if (r?.reason === 'no_receiving_studio') {
                // Only an opt-IN reaches here: an opt-OUT with no studio is applied
                // to every contact with the number (and logged by the helper).
                console.error(`[wa-webhook] user_preferences ${pref?.value} NOT applied — phone_number_id ${change.value?.metadata?.phone_number_id || '(missing)'} resolves to no studio`)
              }
              // BAREWRITE.4 — `applied: false` is the ordinary answer for an
              // unknown category / unknown value / no matching contact, so
              // gate the log on `failures` (a write actually went wrong)
              // rather than on `applied`. Otherwise the real signal drowns.
              if (r?.failures?.length) {
                console.error(`[wa-webhook] user_preferences ${pref?.value} for contact ${r.contactId || 'unknown'} — ${r.applied ? 'applied only PARTIALLY' : 'NOT applied'}: ${r.failures.join('; ')}`)
              }
            }
            catch (e) { console.error('[wa-webhook] user_preferences failed:', e?.message) }
          }
          continue
        }
        if (COEXISTENCE_EVENT_FIELDS.has(change.field)) {
          try { await handleCoexistenceEvent(db, change.field, change.value) }
          catch (e) { console.error(`[wa-webhook] coexistence ${change.field} failed:`, e?.message) }
          continue
        }
        // account_update is dispatched inside the NUMBER_EVENT_FIELDS branch
        // above (WA-COEX.7) — do not add a second `if` for it here: that set
        // claims the field first and `continue`s, so a later branch is dead.
        if (change.field !== 'messages') continue

        const value = change.value
        const phoneNumberId = value.metadata?.phone_number_id

        // SAAS-2 — strict tenant routing: only an active whatsapp_numbers
        // row may own inbound traffic (messages AND statuses). A missing or
        // unknown phone_number_id, any config without a location, or a
        // failed lookup DROPS the whole change with a structured log — the
        // old first-locations-row fallback routed a foreign number's
        // messages (and the contact + Mia reply they spawned) into an
        // arbitrary tenant. Still 200s below: Meta auto-disables webhooks
        // on non-2xx.
        let routing = { action: 'drop' }
        if (phoneNumberId) {
          try {
            const owner = await resolveWhatsAppNumberByPhoneNumberId(phoneNumberId)
            routing = classifyInboundOwner(owner)
          } catch (e) {
            console.error(`[wa-webhook] DROP messages change: phone_number_id ${phoneNumberId} lookup failed: ${e.message}`)
            continue
          }
        }
        if (routing.action !== 'location') {
          console.error(`[wa-webhook] DROP messages change: unroutable phone_number_id ${phoneNumberId || '(missing)'} — no active whatsapp_numbers row`)
          continue
        }

        // Handle incoming messages. Per-message idempotency
        // (mig 107) — Meta retries the entire envelope on non-2xx,
        // so each message.id is the natural dedup key. A retry
        // short-circuits the whole handleIncomingMessage call
        // before we double-insert into whatsapp_messages.
        if (value.messages) {
          for (const message of value.messages) {
            if (message?.id) {
              const dedup = await recordWebhookEvent({
                db, provider: WEBHOOK_PROVIDERS.WHATSAPP,
                eventId: inboundEventId(message.id),
              })
              if (dedup.seen) continue
            }
            // WA-BSUID.2 — one message's failure must not take the rest of this
            // POST with it. The whole loop used to sit in ONE try/catch, so a
            // throw here (a sender with a hidden phone number crashed on
            // `message.from.startsWith`) silently skipped every later message
            // and every delivery status in the same delivery.
            // MIAKEEP.1 — and the message that failed is no longer lost. Its
            // dedupe key is claimed above and Meta gets its 200, so nothing
            // would resend it: it is released and parked for replay instead.
            let unsaved = null
            try {
              const outcome = await handleIncomingMessage(db, message, value.contacts, routing.locationId, routing.numberId)
              if (outcome?.stored === false) unsaved = outcome.reason
            } catch (err) {
              unsaved = `handler_threw: ${err?.message || String(err)}`
              logError('wa-webhook', 'inbound message handler threw; the message is parked for replay', {
                waMessageId: message?.id || null,
                messageType: message?.type || null,
                hasPhone: !!message?.from,
                hasUserId: !!message?.from_user_id,
                locationId: routing.locationId,
                err,
              })
            }
            if (unsaved) {
              let kept = false
              try {
                kept = await keepUnsavedInbound(db, {
                  message, contacts: value.contacts, locationId: routing.locationId, numberId: routing.numberId, reason: unsaved,
                })
              } catch (err) {
                logError('wa-webhook', 'parking an unsaved inbound message threw', { waMessageId: message?.id || null, locationId: routing.locationId, err })
              }
              if (!kept) askMetaToResend = true
            }
          }
        }

        // Handle status updates (sent, delivered, read, failed).
        // Per (status.id, status.status) — same message id can
        // legitimately produce multiple status events, but each
        // (id, status) pair is unique from Meta.
        if (value.statuses) {
          for (const status of value.statuses) {
            if (status?.id && status?.status) {
              const dedup = await recordWebhookEvent({
                db, provider: WEBHOOK_PROVIDERS.WHATSAPP,
                eventId: `status:${status.id}:${status.status}`,
              })
              if (dedup.seen) continue
            }
            try {
              await handleStatusUpdate(db, status)
            } catch (err) {
              logError('wa-webhook', 'status handler threw; this status is NOT recorded and Meta will not resend it', {
                waMessageId: status?.id || null,
                status: status?.status || null,
                err,
              })
            }
          }
        }
      }
    }
  } catch (err) {
    console.error('WhatsApp webhook error:', err.message, err.stack)
  }

  // MIAKEEP.1 — the one non-2xx after the signature check: a message that is
  // held nowhere. Its dedupe key was released, so Meta's resend is processed;
  // everything else in the delivery was handled and is skipped on the resend.
  if (askMetaToResend) {
    return NextResponse.json({ success: false, error: 'An inbound message could not be stored' }, { status: 500 })
  }

  // Otherwise always return 200 to Meta (they retry on non-200)
  return NextResponse.json({ success: true })
}

/**
 * MIAKEEP.1 — re-drive one parked inbound message (the 'whatsapp_inbound'
 * re-driver of webhook-replay.js, reached by a dynamic import there). The
 * payload is what keepUnsavedInbound parked: the message, Meta's contacts
 * array and the routing the webhook had already resolved.
 *
 * Saved once: a message whose row exists is resolved without running the
 * handler again. Throws when it still cannot be saved, so the attempt is
 * counted and, at the limit, managers are told.
 */
export async function replayWhatsappInbound(db, payload) {
  const { message, contacts = null, locationId, numberId = null } = payload || {}
  if (!message || !locationId) throw new Error('whatsapp inbound replay: the payload names no message or no studio')
  if (message.id) {
    const { data: saved, error } = await db.from('whatsapp_messages')
      .select('id')
      .eq('wa_message_id', message.id)
      .eq('direction', 'inbound')
      .limit(1)
    if (error) throw new Error(`whatsapp inbound replay: could not check for the saved message: ${error.message}`)
    if (saved?.length) return { recorded: true, result: 'already_saved' }
  }
  const outcome = await handleIncomingMessage(db, message, contacts, locationId, numberId, { replay: true })
  if (outcome?.stored === false) throw new Error(`whatsapp inbound replay: ${outcome.reason}`)
  return { recorded: true }
}

// `defaultLocationId` is the HOME studio of the recipient phone_number_id —
// already resolved (and unroutable traffic dropped) by the POST loop.
// `receivingNumberId` is that whatsapp_numbers row (WAREPLYNUMBER.1).
// WAORGNUMBER.3b — the contact an inbound message acts for: the routed thread's
// own contact when it has one, else the phone match. The thread's contact is
// taken from the phone matches when it is among them, else read by id within
// the receiving number's organisation (never another tenant's row). A failed or
// empty read falls back to the phone match, logged: the message, Mia's turn and
// a STOP still go ahead (and a STOP at a studio also closes that studio's row
// for every same-phone contact in the organisation, whatsapp-consent.js).
async function threadContactFor(db, { existingConv, phoneContact, matches, orgLocIds }) {
  const threadContactId = existingConv?.contact_id
  if (!threadContactId || threadContactId === phoneContact?.id) return phoneContact
  const known = (matches || []).find((m) => m?.id === threadContactId)
  if (known) return known
  const { data, error } = await db.from('contacts')
    .select('id, location_id')
    .eq('id', threadContactId)
    .in('location_id', scopeFor(orgLocIds))
    .maybeSingle()
  if (error || !data) {
    logError('wa-webhook', 'thread contact unreadable; acting for the phone-matched contact', {
      conversationId: existingConv.id,
      threadContactId,
      phoneContactId: phoneContact?.id || null,
      err: error?.message || 'not found in the organisation',
    })
    return phoneContact
  }
  return data
}

// Answers nothing when the message was dealt with, and { stored: false, reason }
// when it could not be saved (MIAKEEP.1): the caller parks it for replay.
// `replay` marks a parked message being tried again.
async function handleIncomingMessage(db, message, contacts, defaultLocationId, receivingNumberId = null, { replay = false } = {}) {
  // WA-BSUID.2 — a sender who hides their number arrives with NO `from` and no
  // `contacts[].wa_id`, only a business-scoped user id (`from_user_id`). The
  // phone is therefore optional from here down: `senderPhone` is null for such
  // a person, their thread and contact are found by BSUID, and everything that
  // replies is handed `replyTo` (the phone when there is one, else the BSUID,
  // which the send functions address with Meta's `recipient` field).
  const sender = inboundSender(message, contacts)
  const senderPhone = sender.phone  // E.164 without '+', or null
  const senderBsuid = sender.bsuid
  const replyTo = sender.address
  const messageId = message.id
  const timestamp = message.timestamp ? new Date(parseInt(message.timestamp) * 1000) : new Date()

  if (!replyTo) {
    // Neither a phone nor a user id: nothing to thread it on or answer.
    logError('wa-webhook', 'inbound message names no sender (no from, no from_user_id); not recorded', {
      waMessageId: messageId || null, messageType: message.type || null, locationId: defaultLocationId,
    })
    return
  }

  // Sender name from Meta's contacts array
  const senderName = sender.name

  // Try to find existing contact by phone number
  // Meta sends phone without '+' (e.g. 353871234567), but contacts may store it
  // with '+' (e.g. +353871234567). Check both formats.
  const phoneWithPlus = senderPhone ? (senderPhone.startsWith('+') ? senderPhone : `+${senderPhone}`) : null
  const phoneWithout = senderPhone ? (senderPhone.startsWith('+') ? senderPhone.slice(1) : senderPhone) : null

  // COMMS-AUDIT 2026-07-10 — the phone can match contacts at SEVERAL
  // locations (multi-gym members, shared numbers), ordered oldest first so
  // the last fallback is deterministic instead of Postgres row order.
  //
  // W0.2 — ORG-scoped: a match may come from the receiving number's
  // organisation only. Never another tenant's row.
  //
  // ORGCONTACTS.3 — the matches' contact_studios rows are read ONCE here:
  // pickInboundContact prefers the person with an active relationship at a
  // candidate studio (the studios this number is switched on at, plus its
  // home), then the one whose primary studio is a candidate, then the oldest;
  // the chosen contact's rows then feed the router's step 4. A failed rows
  // read passes null to both (today's rules), never a refusal: Meta must get
  // its 200.
  const orgLocIds = await orgLocationIdsFor(db, defaultLocationId)
  let contact = null
  // WA-BSUID.2 — with no phone the match is the BSUID an earlier message of
  // theirs stamped on the contact (captureInboundBsuid below). No match means
  // an unknown sender, exactly as for a phone nobody holds.
  const contactScope = db.from('contacts')
    .select('id, location_id')
    .in('location_id', scopeFor(orgLocIds))
  const { data: existingContacts } = await (senderPhone
    ? contactScope.or(`wa_phone.eq.${phoneWithout},wa_phone.eq.${phoneWithPlus},phone.eq.${phoneWithout},phone.eq.${phoneWithPlus}`)
    : contactScope.eq('wa_bsuid', senderBsuid))
    .order('created_at', { ascending: true })
    .order('id', { ascending: true })
    .limit(20)

  let studiosByContact = null
  let candidateLocationIds = [defaultLocationId].filter(Boolean)
  if (existingContacts?.length) {
    try {
      const linked = receivingNumberId ? await studiosUsingNumbers(db, [receivingNumberId]) : []
      candidateLocationIds = [...new Set([...linked, defaultLocationId].filter(Boolean))]
    } catch (err) {
      logError('wa-webhook', 'studios using the number unreadable; picking the contact by its home studio', { receivingNumberId, err: err?.message || String(err) })
    }
    const rows = await studiosOfContacts(db, existingContacts.map((c) => c.id))
    if (rows.ok) studiosByContact = rows.byContact
    else logError('wa-webhook', 'contact_studios unreadable; picking and routing without relationship rows', { error: rows.error })
  }
  contact = pickInboundContact(existingContacts, { candidateLocationIds, studiosByContact })
  if (contact) {
    // BAREWRITE.4 — every write in this handler is LOGGED, not surfaced and not
    // failed on. That is the correct handling for this file specifically: Meta
    // disables a subscription that stops returning 2xx, so nothing here may
    // refuse, and every one of these writes is bookkeeping whose loss costs a
    // record rather than a message. The rule is armed on this path anyway,
    // because "log it" is what makes a systematic failure visible at all — the
    // consent bug two functions down survived two audits precisely because its
    // writes looked handled and reported nothing.
    //
    // Ensure wa_phone is set on the contact (store without + to match Meta's format).
    // Skipped for a sender with a hidden number: there is no phone to store.
    if (phoneWithout) {
      const { error: phoneErr } = await db.from('contacts')
        .update({ wa_phone: phoneWithout })
        .eq('id', contact.id)
        .is('wa_phone', null)
      if (phoneErr) console.error(`[wa-webhook] wa_phone backfill failed for contact ${contact.id}:`, phoneErr.message)
    }

    // Reactivate a number previously flagged undeliverable — an inbound message
    // proves they're on WhatsApp. Only flips 'undeliverable' (never opted_out/blocked).
    const { error: reactivateErr } = await db.from('contacts')
      .update({ wa_status: 'active' })
      .eq('id', contact.id)
      .eq('wa_status', 'undeliverable')
    if (reactivateErr) console.error(`[wa-webhook] undeliverable→active reactivation failed for contact ${contact.id} (future audiences will keep skipping them):`, reactivateErr.message)
  }

  // WAORGNUMBER.5 (R4) — which studio's thread this message lands at. The
  // number may be switched on at several studios of its organisation, so the
  // reply goes with whoever spoke last: the quoted message's thread, a
  // click-to-WhatsApp ad's studio, the thread with the latest outbound in 7
  // days, the studio where the person has an active relationship by last
  // activity (ORGCONTACTS.3, the rows read above), the contact's home studio,
  // else the number's home studio (spec R4; src/lib/whatsapp-inbound-route.js). It only ever picks a studio the
  // number is switched on at, or the number's home (WAORGNUMBER.6 removed the
  // number-less home studio). Never throws; a failed read falls through to the
  // next rule. Everything below (consent keywords, Mia, the greeting, the push,
  // the CTWA Lead, Flow completions) acts at this studio.
  const route = await routeInboundThread(db, {
    numberId: receivingNumberId,
    numberHomeLocationId: defaultLocationId,
    waPhone: senderPhone,
    bsuid: senderBsuid,
    contact,
    contactStudios: contact && studiosByContact ? (studiosByContact.get(contact.id) || []) : null,
    contextMessageId: message.context?.id || null,
    referral: message.referral || null,
  })
  let locationId = route.locationId
  const existingConv = route.conversation

  // Stamp the receiving number when it is switched on at the winning studio
  // (getConversationNumberConfig replies through it).
  const stampReceivingNumber = route.switchedOn

  // WAORGNUMBER.3b — the contact this message is FROM, as far as everything
  // below is concerned. Several contacts can share one phone (7 shared Richard's
  // on 18 Oct 2026), and the phone match above picks one by studio preference,
  // not by thread: it picked a Stillorgan "Richard Ivers" while the message
  // routed into "Richard Doe"'s Hatch thread, so the Hatch STOP was written to
  // Ivers and Doe stayed opted in, under an ack saying Hatch had stopped. A
  // thread that already names its contact speaks for that contact (consent
  // keyword, Mia, greeting, CTWA, Flow, the message row); the phone match still
  // decides routing above and is used for a thread with no contact.
  const actingContact = await threadContactFor(db, { existingConv, phoneContact: contact, matches: existingContacts, orgLocIds })

  let conversationId
  if (existingConv) {
    conversationId = existingConv.id
    // WA-BSUID.2 — a thread opened while the sender's number was hidden has no
    // wa_phone. Once Meta sends the number (it does after we have exchanged
    // messages), store it, so the inbox shows it and phone-keyed lookups find
    // the thread. Only on a thread found by THIS sender's BSUID (never a
    // redacted row), and only into an empty column. A refusal means the person
    // already has a phone-keyed thread at this studio: logged, threads stay
    // separate, the message is still filed.
    if (senderPhone && senderBsuid && !existingConv.wa_phone && existingConv.wa_bsuid === senderBsuid) {
      const { error: threadPhoneErr } = await db.from('whatsapp_conversations')
        .update({ wa_phone: senderPhone })
        .eq('id', conversationId)
        .is('wa_phone', null)
      if (threadPhoneErr) console.error(`[wa-webhook] could not store the sender's number on conversation ${conversationId} (it stays keyed on their user id):`, threadPhoneErr.message)
    }
    // If contact was found but conversation wasn't linked yet, link it now
    if (contact && !existingConv.contact_id) {
      const { error: linkErr } = await db.from('whatsapp_conversations')
        .update({ contact_id: contact.id })
        .eq('id', conversationId)
      if (linkErr) console.error(`[wa-webhook] linking conversation ${conversationId} to contact ${contact.id} failed (the thread stays unattributed in the inbox):`, linkErr.message)
      // CTWA backfill: the click id landed while the sender was unknown —
      // move it onto the newly linked contact (fires the Lead event once).
      if (existingConv.ctwa_clid) {
        await recordCtwaTouch(db, { ctwaClid: existingConv.ctwa_clid, conversationId: null, contact, locationId })
      }
    }
  } else {
    const { data: newConv, error: convErr } = await db.from('whatsapp_conversations').insert({
      location_id: locationId,
      contact_id: actingContact?.id || null,  // null if unknown sender
      wa_phone: senderPhone,
      // WA-BSUID.2 — a phone-less thread is keyed on the BSUID from its first
      // row (the partial unique (location_id, wa_bsuid) then guards the race
      // the phone index guards for everyone else). With a phone the BSUID is
      // stamped afterwards by captureInboundBsuid, which never lets a clash
      // fail the insert.
      ...(senderPhone ? {} : { wa_bsuid: senderBsuid }),
      wa_profile_name: senderName,
      status: 'active',
      // CTWA: a click-to-WhatsApp ad's first message carries referral.ctwa_clid
      ctwa_clid: message.referral?.ctwa_clid || null,
    }).select('id').single()
    // SINGLEERR.1 — the guard below already caught the failure, but the REASON
    // was discarded, so an operator saw "could not create" with nothing to act
    // on. The error lives in the result object, not in a throw.
    if (convErr) {
      console.error('[whatsapp webhook] conversation insert failed:', convErr.message)
      // WAORGNUMBER.5 — the router answers "no thread" when its read failed
      // too, so a thread may already hold (location_id, wa_phone): re-read it
      // rather than lose the message.
      const { data: raced, error: racedErr } = await db.from('whatsapp_conversations')
        .select('id')
        .eq('location_id', locationId)
        .eq(senderPhone ? 'wa_phone' : 'wa_bsuid', senderPhone || senderBsuid)
        .limit(1)
        .maybeSingle()
      if (racedErr) console.error('[whatsapp webhook] conversation re-read after a failed insert failed:', racedErr.message)
      conversationId = raced?.id
    } else {
      conversationId = newConv?.id
    }
  }

  if (!conversationId) {
    logError('wa-webhook', 'could not find or create a conversation; the message is parked for replay', {
      waMessageId: messageId || null, locationId,
    })
    return { stored: false, reason: 'no_conversation' }
  }

  // WAREPLYNUMBER.1 (C86) — record the number the customer wrote to, so a
  // reply into this thread (staff send, Flow, carousel, reaction, Mia, her
  // confirmations) goes from it rather than the studio's default
  // (getConversationReplyConfig). When that number is switched on at the
  // thread's studio (WAORGNUMBER.5); a thread at a studio that has only other
  // numbers switched on replies from its own. Its OWN update, logged: a
  // lost stamp (the column missing before mig 696 is applied included) costs
  // only the stamp, never the message, the thread or Mia's turn.
  if (receivingNumberId && stampReceivingNumber) {
    const { error: numberStampErr } = await db.from('whatsapp_conversations')
      .update({ whatsapp_number_id: receivingNumberId })
      .eq('id', conversationId)
    if (numberStampErr) console.error(`[wa-webhook] receiving-number stamp failed for conversation ${conversationId} (replies go from the studio default):`, numberStampErr.message)
  }

  // CTWA attribution — stamp the click id (conversation + contact) and fire
  // the Lead conversion once. Swallows its own errors; never blocks the webhook.
  await recordCtwaTouch(db, { ctwaClid: message.referral?.ctwa_clid, conversationId, contact: actingContact, locationId })

  // WA-BSUID.1 — capture Meta's Business-Scoped User ID (arrives as
  // contacts[].user_id once usernames roll out) onto the matched
  // conversation + contact. Capture ONLY — identity resolution above stays
  // phone-keyed. Best-effort: never overwrites a differing stored value
  // (warns — that's a collision signal) and never throws out of the webhook.
  await captureInboundBsuid(db, { contacts, senderPhone, bsuid: senderBsuid, conversationId, contactId: actingContact?.id || null })

  // Update profile name if we have one (it can change)
  if (senderName) {
    const { error: nameErr } = await db.from('whatsapp_conversations')
      .update({ wa_profile_name: senderName })
      .eq('id', conversationId)
    if (nameErr) console.error(`[wa-webhook] profile-name refresh failed for conversation ${conversationId}:`, nameErr.message)
  }

  // Refresh 24h window (inbound message opens the window)
  await refreshWindow(db, conversationId)

  // Extract message content
  let body = ''
  let messageType = message.type || 'text'
  // WA-MEDIA.1 — inbound media arrives as a Meta media ID (not a URL).
  // Store it in media_external_id; the bytes are re-hosted into the
  // whatsapp-media bucket (eagerly below, lazily by /api/whatsapp/media).
  let mediaExternalId = null
  let mediaMime = null
  // FLOWACK.1 — a completed booking Flow, booked below once its marker is stored.
  let flowInteractive = null

  switch (messageType) {
    case 'text':
      body = message.text?.body || ''
      break
    case 'image':
      body = message.image?.caption || ''
      mediaExternalId = message.image?.id
      mediaMime = message.image?.mime_type
      break
    case 'video':
      body = message.video?.caption || ''
      mediaExternalId = message.video?.id
      mediaMime = message.video?.mime_type
      break
    case 'document':
      body = message.document?.caption || message.document?.filename || ''
      mediaExternalId = message.document?.id
      mediaMime = message.document?.mime_type
      break
    case 'audio':
      mediaExternalId = message.audio?.id
      mediaMime = message.audio?.mime_type
      break
    case 'location':
      body = `Location: ${message.location?.latitude}, ${message.location?.longitude}`
      break
    case 'contacts':
      body = `Shared contact: ${message.contacts?.[0]?.name?.formatted_name || 'Unknown'}`
      break
    case 'interactive':
      if (message.interactive?.type === 'nfm_reply') {
        // A completed WhatsApp Flow ("Book your first visit"). Booked below,
        // before the inbound row is written, which then carries this marker
        // (or FLOW_UNPROCESSED_BODY when nothing was booked or queued).
        flowInteractive = message.interactive
        body = FLOW_SUBMISSION_BODY
      } else {
        body = interactiveReplyBody(message.interactive)
      }
      break
    case 'button':
      // WABUTTONTAP.1 — a quick-reply tap on a TEMPLATE (the Meta-ad welcome's
      // "consultation vs first class"). It fell to default as "[button
      // message]", so Mia saw an unreadable type and sent the holding message
      // instead of booking them. Store what they tapped; Mia answers it like
      // text (core.js REPLYABLE_MESSAGE_TYPES).
      body = buttonTapBody(message.button)
      break
    case 'reaction':
      body = `Reacted: ${message.reaction?.emoji || ''}`
      break
    case 'request_welcome':
      // C2 — the user opened a fresh chat (e.g. from a click-to-WhatsApp ad)
      // without typing. No content; the instant greeting is sent below.
      body = '[Opened the chat]'
      break
    default:
      body = `[${messageType} message]`
  }

  // WA-DEDUP.2 — second idempotency layer behind recordWebhookEvent, which
  // fails OPEN on any non-23505 DB error. idx_wa_messages_wa_id is a plain
  // (non-unique) index, so during a webhook_events blip a Meta retry would
  // re-insert this message and run a SECOND agent turn on it — Mia answering
  // the same inbound twice. Instagram gets this free from its unique
  // idx_ig_msg_mid. One indexed lookup per inbound.
  if (messageId) {
    const { data: alreadyStored } = await db.from('whatsapp_messages')
      .select('id')
      .eq('wa_message_id', messageId)
      .eq('direction', 'inbound')
      .limit(1)
      .maybeSingle()
    if (alreadyStored) return
  }

  // FLOWACK.1 — book the completed Flow, and keep the RESULT. It runs before
  // the inbound row is written so that row can say what happened: the queued
  // marker (FLOW_SUBMISSION_BODY, which the class processor uses to find the
  // customer's thread for the outcome) only when it was booked or queued, else
  // FLOW_UNPROCESSED_BODY, which Mia is told is NOT queued (prompt.js). The
  // processor is not woken until the marker is stored and the customer has
  // been acknowledged (below). The booking runs whether or not the row is
  // stored. Mia used to read the marker as a booking and told the customer
  // they were "all set" while it was failing.
  let flowCompletion = null
  if (flowInteractive) {
    try {
      flowCompletion = await handleFlowCompletion(db, { interactive: flowInteractive, contact: actingContact, locationId })
    } catch (e) {
      logError('wa-webhook', 'flow completion threw', { conversationId, locationId, err: e })
    }
    if (flowCompletion?.handled !== true) {
      // Not booked and not queued (unparseable, unknown sender, a failed
      // enqueue or consult insert): stored as such, and it falls through to Mia
      // and the staff push like any message, so a person picks it up.
      body = FLOW_UNPROCESSED_BODY
      logError('wa-webhook', 'flow submission not booked or queued; Mia and staff see it', { conversationId, locationId, contactId: actingContact?.id || null })
    }
  }

  // Save message (contact_id is null for unknown senders)
  const { data: insertedMessage, error: inboundInsertError } = await db.from('whatsapp_messages').insert({
    conversation_id: conversationId,
    contact_id: actingContact?.id || null,
    location_id: locationId,
    wa_message_id: messageId,
    direction: 'inbound',
    message_type: messageType,
    body,
    media_external_id: mediaExternalId,
    media_mime_type: mediaMime,
    status: 'delivered',
    sent_at: timestamp.toISOString(),
    // VOICENOTE.1 — a voice note is `pending` from the moment it is stored, so
    // a concurrent turn reads "being transcribed", never old unanswerable audio.
    ...(messageType === 'audio' ? { transcript_status: 'pending' } : {}),
  }).select('id').single()
  // Mirror recordAgentMessage's loud-failure posture: supabase-js returns
  // { error } without throwing, so an unchecked rejected insert (the
  // 2026-06-12 amnesia class) left the agent answering history that was
  // MISSING the message it was answering. Log it and skip the turn below;
  // the webhook still returns 200 (Meta disables hooks on non-2xx) and the
  // staff push still fires, so a human picks the thread up.
  if (inboundInsertError) {
    console.error('[wa-webhook] inbound message insert failed (agent turn skipped):', inboundInsertError.message, messageId)
  }

  // ORGCONTACTS.1 — a message from a known contact is activity at the studio
  // it was filed at: contact_studios.last_seen_at moves forward there (mig
  // 764; the routing of a later reply reads it). Fire-and-forget: its own
  // try/catch, logged, never the 200.
  if (actingContact?.id && !inboundInsertError) {
    try {
      const touched = await touchContactStudio(db, { contactId: actingContact.id, locationId, at: timestamp.toISOString() })
      if (!touched.ok) console.error('[wa-webhook] contact_studios activity stamp failed:', touched.error)
    } catch (e) {
      console.error('[wa-webhook] contact_studios activity stamp threw:', e?.message || String(e))
    }
  }

  // FLOWACK.1 — a handled Flow submission gets ONE reply instead of a Mia
  // turn: a class request is acknowledged ("we're booking your spot"), a
  // duplicate told it already asked (or that it is booked), a consultation
  // (booked on submit) confirmed. Sent NOW, with the marker stored and BEFORE
  // the processor is woken (publishFlowClassBooking right after; the cron
  // sweeper leaves a row alone for its first 30s), so a fast outcome ("the
  // team is confirming") can never reach the customer ahead of it. A failed
  // reply never touches the booking: it is logged, the processor is still
  // woken, and the staff push below still fires so a person sees the thread.
  const flowSubmitted = flowCompletion?.handled === true
  let flowReplied = false
  if (flowSubmitted) {
    if (inboundInsertError && flowCompletion.requestId) {
      // The outcome notices find the customer's thread by the marker row.
      logError('wa-webhook', 'flow marker not stored; this booking\'s outcome will not reach the WhatsApp thread', { conversationId, locationId, requestId: flowCompletion.requestId })
    }
    try {
      const reply = await sendFlowSubmissionReply(db, { conversationId, locationId, completion: flowCompletion })
      flowReplied = reply?.sent === true
    } catch (e) {
      logError('wa-webhook', 'flow submission acknowledgement threw', { conversationId, locationId, err: e })
    }
    if (flowCompletion.requestId) await publishFlowClassBooking(flowCompletion.requestId)
  }

  // WASTUDIOPICK.1 — an unknown sender on a studio-picker number: decide their
  // studio (ad → reply → classifier → tap picker) and move the thread before
  // anything else acts on it. While the picker waits for an answer, Mia and the
  // greeting stay quiet (spec R7). Never throws; a failure carries on as before.
  // The picker lists the studios the receiving number is switched on at
  // (WAORGNUMBER.5, readPickerConfig).
  let studioPick = { action: 'skip' }
  if (!inboundInsertError) {
    try {
      studioPick = await resolveNewSenderStudio(db, {
        conversationId,
        threadLocationId: locationId,
        receivingLocationId: defaultLocationId,
        receivingNumberId,
        contactId: actingContact?.id || null,
        resolution: existingConv?.studio_resolution ?? null,
        message,
        messageType,
        body,
        // The address the picker's question is sent to (WA-BSUID.2).
        senderPhone: replyTo,
      })
    } catch (e) {
      console.error('[wa-webhook] studio picker failed (carrying on):', e?.message || String(e))
    }
    if (studioPick?.locationId) locationId = studioPick.locationId
    if (studioPick?.conversationId) conversationId = studioPick.conversationId
  }
  const awaitingStudio = studioPick?.action === 'asked'

  // INBOXFOLLOW.1 — the thread's current customer_waiting_since, so the first
  // unanswered message keeps its place. Read by the id the stamp below writes
  // (the studio picker may have moved the thread). A failed read never costs
  // the message: log loudly and treat the value as unknown (now).
  let existingWaiting = null
  try {
    const { data: waitRow, error: waitErr } = await db.from('whatsapp_conversations')
      .select('customer_waiting_since')
      .eq('id', conversationId)
      .maybeSingle()
    if (waitErr) console.error(`[wa-webhook] customer_waiting_since read failed for ${conversationId} (falling back to the message's own time):`, waitErr.message)
    else existingWaiting = waitRow
  } catch (e) {
    console.error(`[wa-webhook] customer_waiting_since read threw for ${conversationId} (falling back to the message's own time):`, e?.message || String(e))
  }

  // Update conversation
  const { error: convStampErr } = await db.from('whatsapp_conversations').update({
    last_message_at: timestamp.toISOString(),
    last_message_direction: 'inbound',
    last_message_preview: body?.substring(0, 100) || `[${messageType}]`,
    resolved_at: null,
    // the message's own time, so a delayed webhook does not shorten the wait
    ...inboundPatch(existingWaiting, timestamp.toISOString()),
    // AGENT-FOLLOWUP.1 — a reply ends the quiet-cycle: the ladder
    // starts fresh from this message.
    agent_followup_stage: 0,
  }).eq('id', conversationId)
  // A lost stamp leaves the thread looking answered and un-bumped in the
  // inbox's ordering — the message itself is already recorded above.
  if (convStampErr) console.error(`[wa-webhook] inbound conversation stamp failed for ${conversationId} (the thread will not rise in the inbox):`, convStampErr.message)
  // Atomic unread bump (best-effort) — replaces the read-modify-write above.
  // The try/catch is NOT the error handler: an rpc resolves with { error }
  // rather than throwing, so the destructure is what actually sees a failure.
  try {
    const { error: unreadErr } = await db.rpc('increment_whatsapp_conversation_unread', { p_conversation_id: conversationId })
    if (unreadErr) console.error(`[wa-webhook] unread bump failed for conversation ${conversationId}:`, unreadErr.message)
  } catch {}

  // WA-MEDIA.1 — re-host inbound media into the whatsapp-media bucket now,
  // so the inbox shows it without a first-view round-trip and it survives
  // Meta's ~30-day media expiry. Best-effort and bounded: never block or
  // fail the webhook — /api/whatsapp/media re-hosts lazily if this misses.
  let rehostedPath = null
  if (mediaExternalId && insertedMessage?.id) {
    try {
      rehostedPath = await ensureMediaRehosted(db, {
        id: insertedMessage.id,
        location_id: locationId,
        conversation_id: conversationId,
        message_type: messageType,
        media_mime_type: mediaMime,
        media_external_id: mediaExternalId,
        media_storage_path: null,
      })
    } catch (e) {
      console.error('[wa-webhook] inbound media rehost failed (will lazy-load):', e?.message)
    }
  }

  // VOICENOTE.1 — transcribe a voice note now, from the bytes just rehosted,
  // before Mia's turn and whether or not Mia is on (staff always see it).
  // The step never throws and always leaves a final status on the row; the
  // catch is belt and braces, and Mia then takes the voice hand-off.
  let voiceNote = null
  if (messageType === 'audio' && insertedMessage?.id) {
    try {
      voiceNote = await transcribeInboundVoiceNote(db, {
        messageId: insertedMessage.id,
        locationId,
        storagePath: rehostedPath || null,
        mime: mediaMime || null,
      })
    } catch (err) {
      logError('wa-webhook', 'voice transcription threw', { conversationId, err: err?.message || String(err) })
      voiceNote = { status: 'failed', transcript: null, language: null }
    }
    if (voiceNote?.transcript) {
      const { error: previewErr } = await db.from('whatsapp_conversations')
        .update({ last_message_preview: `Voice note: ${voiceNote.transcript.slice(0, 80)}` })
        .eq('id', conversationId)
      if (previewErr) logError('wa-webhook', 'voice note preview update failed', { conversationId, error: previewErr.message })
    }
  }

  // Consent keywords — the broadcast footer promises "Reply STOP to
  // Unsubscribe", so honour an exact UNSUBSCRIBE/STOP or START text reply
  // (the list lives in parseConsentKeyword; CANCEL/END/QUIT are NOT opt-outs
  // since STOPWORDS.1 and fall through to the agent below). WAORGNUMBER.3: the
  // keyword acts at the thread's STUDIO only — that studio's
  // contact_location_preferences.whatsapp_marketing plus a consent_log row
  // naming it (a START also lifts a historic wa_status 'opted_out'). Only with
  // no studio does it flip contact_preferences.whatsapp_marketing +
  // contacts.wa_status contact-wide (and a contact-wide STOP also closes every
  // studio row). Either way it acknowledges in-thread. The helper never throws,
  // and the webhook still 200s either way (Meta disables a subscription on
  // non-2xx) — but a REFUSED keyword is not a non-event: the customer asked to
  // stop (or resume) and nothing changed, with no acknowledgement sent. Say so
  // at error level rather than discarding the result, which is what let the
  // never-firing catch inside the helper hide for so long.
  // Unknown senders (no contact row) are skipped. WAORGNUMBER.3b: the keyword is
  // the THREAD's contact's (actingContact), and the phone is passed so a STOP
  // also closes the studio's row for every same-phone contact in the org.
  // WASTOP.1: a tapped "Stop" button (template quick reply or session
  // button) counts as well as typed text; consentTextOf reads the tap's own
  // text, never the stored body, which can carry a payload suffix.
  const consentText = consentTextOf(message)
  if (consentText != null && actingContact?.id) {
    const keyword = parseConsentKeyword(consentText)
    if (keyword) {
      const consent = await applyWhatsappConsentKeyword({
        db,
        contact: actingContact,
        // The contact lookup above is a minimal select (no wa_phone) —
        // pass the sender's number from the webhook payload so the ack
        // can actually send.
        waPhone: phoneWithout,
        // WA-BSUID.2 — with a hidden number there is no phone to close
        // same-number contacts by (waPhone stays null), but the
        // acknowledgement still has somewhere to go.
        ...(senderPhone ? {} : { replyTo }),
        locationId,
        conversationId,
        keyword,
      })
      if (!consent?.applied) {
        console.error(`[wa-webhook] ${keyword.toUpperCase()} from contact ${actingContact.id} was NOT applied (${consent?.reason || 'unknown'}) — their WhatsApp marketing consent is unchanged (a STOP has not taken effect) and they got no acknowledgement: ${(consent?.failures || []).join('; ') || 'no detail'}`)
      } else if (consent.partial) {
        // BAREWRITE.4 — a PARTIAL opt-out is applied (at least one suppression
        // gate landed, which is why the customer was acknowledged) but it is
        // still a defect: say so at error level rather than letting a `true`
        // swallow it.
        console.error(`[wa-webhook] ${keyword.toUpperCase()} from contact ${actingContact.id} applied only PARTIALLY — one or more consent writes were lost: ${(consent.failures || []).join('; ')}`)
      }
    }
  }

  // RADAR-AGENT.0 — run the customer agent FIRST so we know whether it engaged
  // this message, then decide the inbound push. Gated OFF by default
  // (locations.settings.customer_agent) + test-mode allow-list; runs only on
  // text messages and never throws out of the webhook.
  // C2 — request_welcome (a chat opened without typing) must NOT reach the
  // agent: shouldAgentReply would treat it as an unsupported type and send the
  // soft-handoff acknowledgement to someone who hasn't said anything. The
  // open-event gets the instant greeting below instead.
  // MIAKEEP.1 — a parked message saved too long after it was sent goes to a
  // person, not to Mia: her answer would arrive in a conversation the customer
  // has already left. Only a replay is ever "late"; a message Meta delivers
  // late in the ordinary way is answered as before.
  const wantsMia = messageType !== 'request_welcome' && !inboundInsertError && !awaitingStudio && !flowSubmitted
  const lateForMia = replay && tooLateForAgent(timestamp)
  let agentResult = null
  if (wantsMia && lateForMia) {
    await markLateMessageForStaff(db, { conversationId, locationId })
  }
  if (wantsMia && !lateForMia) {
    try {
      agentResult = await maybeAutoReply(db, {
        conversationId,
        locationId,
        // Where Mia's reply goes: the phone, or the BSUID of a sender who
        // hides their number (WA-BSUID.2).
        senderPhone: replyTo,
        contactId: actingContact?.id || null,
        messageType,
        body,
        waMessageId: message.id || null,
        ...(voiceNote ? { voiceTranscript: { status: voiceNote.status, text: voiceNote.transcript || null } } : {}),
      })
    } catch (err) {
      console.error('[whatsapp webhook] agent auto-reply failed', err?.message)
    }
  }

  // VOICENOTE.1 — a voice note whose own turn sent nothing because a
  // concurrent message won the turn: a clear one the missed-inbound rerun
  // cannot catch (it is older than that text), or one Mia could not answer
  // whose hand-off would have cut off the other turn's reply. Staff get it in
  // the Agent hand-off queue with no customer message and Mia left on.
  if (voiceNote) {
    try {
      if (voiceNoteLostItsTurn(voiceNote.status, agentResult)) await markVoiceNoteForStaff(db, { conversationId, locationId })
    } catch (err) {
      logError('wa-webhook', 'voice note staff hand-off threw', { conversationId, err: err?.message || String(err) })
    }
  }

  // Push notification fan-out for inbound WhatsApp.
  //   - If the conversation is assigned to a specific user, push to them.
  //   - Otherwise push to owners + managers + head coaches at the location.
  // Per-user opt-in is gated by permissions.mobile.notify_whatsapp inside
  // sendPush(). Best-effort — never throw out of the webhook handler.
  // AGENT-ACTIVITY.1 — when the agent engaged (replied or handed off) it emits
  // its own debounced "chatting with Mia" ping to inbox staff, so SKIP this
  // generic per-message manager push to avoid double-notifying.
  const agentEngaged = agentResult?.handled === true &&
    ['reply', 'handoff', 'soft_handoff'].includes(agentResult.action)

  // MIAKEEP.1 — a late replayed message already raised the hand-off alert.
  const lateAlerted = wantsMia && lateForMia
  if (!agentEngaged && !flowReplied && !lateAlerted) {
    try {
      const { data: conv } = await db.from('whatsapp_conversations')
        // SELECTCOLS.1 — wa_profile_name is a column on whatsapp_conversations,
        // NOT on contacts; naming it inside the contacts embed 400'd the whole
        // select, so `conv` was always null and every manager push fell back to
        // the webhook's own senderName.
        .select('assigned_to, location_id, wa_profile_name, contacts!contact_id(name, first_name)')
        .eq('id', conversationId)
        .single()
      const senderLabel = conv?.contacts?.name
        || conv?.contacts?.first_name
        || conv?.wa_profile_name
        || senderName
        || 'a contact'
      const preview = voiceNote?.transcript
        ? `Voice note: ${voiceNote.transcript}`.substring(0, 140)
        : (body?.substring(0, 140) || `[${messageType}]`)
      const payload = {
        title: `WhatsApp · ${senderLabel}`,
        body: preview,
        category: 'whatsapp',
        data: {
          type: 'whatsapp_inbound',
          conversation_id: conversationId,
        },
      }
      if (conv?.assigned_to) {
        await sendPush([conv.assigned_to], payload, { locationId: conv.location_id })
      } else if (conv?.location_id) {
        await sendPushToRolesAtLocation(
          conv.location_id,
          MANAGER_ROLES,
          payload
        )
      }
    } catch (err) {
      console.error('[whatsapp webhook] push failed', err)
    }
  }

  // C2 — first-touch chat open (no typed message): greet instantly instead of
  // letting the agent treat it as an unsupported type.
  if (messageType === 'request_welcome' && !awaitingStudio && !lateForMia) {
    try {
      const { maybeSendWelcomeGreeting } = await import('@/lib/agent/welcome-greeting')
      await maybeSendWelcomeGreeting(db, { conversationId, locationId, senderPhone: replyTo, contactId: actingContact?.id || null })
    } catch (err) {
      console.error('[whatsapp webhook] welcome greeting failed', err?.message)
    }
  }

  // MIAKEEP.1 — the row was not written. Everything above still ran, as it
  // always has (a STOP is honoured, a Flow is booked, staff are pushed); the
  // caller now parks the message so the replay can save it.
  if (inboundInsertError) {
    return { stored: false, reason: `insert_failed: ${inboundInsertError.message || 'unknown error'}` }
  }
}

async function handleStatusUpdate(db, status) {
  const messageId = status.id
  const statusValue = status.status  // sent, delivered, read, played, failed
  const timestamp = status.timestamp ? new Date(parseInt(status.timestamp) * 1000) : new Date()

  const updates = { status: statusValue }

  switch (statusValue) {
    case 'sent':
      updates.sent_at = timestamp.toISOString()
      break
    case 'delivered':
      updates.delivered_at = timestamp.toISOString()
      break
    case 'read':
      updates.read_at = timestamp.toISOString()
      break
    case 'played':
      // Voice-note listened-to receipt — the strongest read signal there is.
      // Stored as read_at; status keeps the distinct 'played' value.
      updates.read_at = timestamp.toISOString()
      break
    case 'failed':
      updates.error_code = status.errors?.[0]?.code?.toString()
      updates.error_message = status.errors?.[0]?.title || 'Delivery failed'
      break
  }

  // WA-COST — the sent-status carries Meta's PMP pricing object; persist
  // category/type/billable (mig 341) so spend is attributable locally.
  const pricingPatch = pricingColumnsFromStatus(status)
  if (pricingPatch) Object.assign(updates, pricingPatch)

  // Update message record
  const { error: msgStatusErr } = await db.from('whatsapp_messages')
    .update(updates)
    .eq('wa_message_id', messageId)
  // A lost status write freezes the message at its previous state in the
  // inbox (a delivered message still reading 'sent'). Meta does not re-send a
  // status it has already delivered, so this is the only chance to record it.
  if (msgStatusErr) console.error(`[wa-webhook] message status write failed for ${messageId} (status ${statusValue} is lost — Meta will not resend it):`, msgStatusErr.message)

  // Update broadcast recipient if this was a broadcast message.
  // K8 — `.maybeSingle()`, not `.single()`: Meta sends status callbacks for
  // messages this system never recorded (anything sent on the number outside
  // the broadcast path), so "no row" is the ordinary case and must not be an
  // error we then discard. `wa_message_id` has no unique index — it is unique
  // in the live data but nothing enforces it — so a >1-row result stays an
  // anomaly worth logging rather than a silent null.
  const { data: msg, error: msgErr } = await db.from('whatsapp_messages')
    .select('id, broadcast_id, contact_id, body, message_type, voice_kind, voice_fallback_sent_at, conversation_id, location_id')
    .eq('wa_message_id', messageId)
    .maybeSingle()
  if (msgErr) console.error('[wa-webhook] status message lookup failed:', msgErr.message)

  // VOICEREPLY.1 — a voice reply Meta accepted and then failed to deliver
  // (an unfetchable or undecodable file) is resent once as text, so the
  // customer still gets the answer. Never throws out of the webhook.
  if (statusValue === 'failed' && msg?.voice_kind && msg.message_type === 'audio') {
    try {
      await resendVoiceReplyAsText(db, msg)
    } catch (err) {
      logError('wa-webhook', 'voice reply fallback threw', { messageId: msg.id, err: err?.message || String(err) })
    }
  }

  if (msg?.broadcast_id) {
    // Prior recipient status — so counter adjustments fire once per real
    // transition (Meta may redeliver a status webhook).
    const { data: prevRecip } = await db.from('whatsapp_broadcast_recipients')
      .select('status')
      .eq('broadcast_id', msg.broadcast_id)
      .eq('contact_id', msg.contact_id)
      .maybeSingle()
    const prevStatus = prevRecip?.status

    const recipUpdates = { status: statusValue }
    if (statusValue === 'delivered') recipUpdates.delivered_at = timestamp.toISOString()
    if (statusValue === 'read') recipUpdates.read_at = timestamp.toISOString()
    if (statusValue === 'failed') {
      recipUpdates.failed_at = timestamp.toISOString()
      recipUpdates.error_message = status.errors?.[0]?.title
    }

    const { error: recipErr } = await db.from('whatsapp_broadcast_recipients')
      .update(recipUpdates)
      .eq('broadcast_id', msg.broadcast_id)
      .eq('contact_id', msg.contact_id)
    // Reporting only — the recipient row's terminal state. Never re-sends.
    if (recipErr) console.error(`[wa-webhook] broadcast recipient status write failed (broadcast ${msg.broadcast_id}, contact ${msg.contact_id}) — the broadcast report will under-count:`, recipErr.message)

    // An async failure that means "not a WhatsApp number" → flag the contact so
    // future audiences skip it (reversible on inbound). Best-effort, never throws.
    if (statusValue === 'failed' && msg.contact_id) {
      await markUndeliverableIfPermanent(db, msg.contact_id, {
        code: status.errors?.[0]?.code,
        message: status.errors?.[0]?.title,
      })
    }

    // Update broadcast metrics — only on a genuine transition (guards
    // against Meta redelivering the same status and double-counting).
    if (prevStatus !== statusValue && ['delivered', 'read'].includes(statusValue)) {
      const metricField = statusValue === 'delivered' ? 'total_delivered' : 'total_read'

      // Atomic; best-effort — a counter must never break the status webhook.
      // (The try/catch is not the error handler: an rpc resolves with
      // { error } rather than throwing. The destructure is.)
      try {
        const { error: metricErr } = await db.rpc('increment_whatsapp_broadcast_metric', { p_broadcast_id: msg.broadcast_id, p_metric: metricField })
        if (metricErr) console.error(`[wa-webhook] broadcast metric ${metricField} bump failed (broadcast ${msg.broadcast_id}):`, metricErr.message)
      } catch {}
    }

    // WABLASTCOUNTERS.1 — a send Meta accepted and then FAILED (131042
    // "Business eligibility payment issue" on 2026-10-31; a dead number; a
    // policy refusal) must leave total_sent and come into total_failed. This
    // used to be two deltas, +1 / -1, against counters the blast pass writes
    // only at its END from row counts — so during the pass the deltas drove a
    // zero to -31, and the pass's final write then replaced them. The two
    // counters are COUNTS of the recipient rows everywhere now: recount them
    // from the rows this transition just changed, never bump them. An
    // unreadable count writes nothing (the stored figures stand; the next
    // recount, here or at the end of a pass, sets them right) and is logged.
    // Best-effort: a counter must never break the status webhook.
    if (prevStatus !== statusValue && statusValue === 'failed') {
      try {
        const recount = await recountBroadcastSendCounters(db, msg.broadcast_id)
        if (!recount.written) console.error(`[wa-webhook] broadcast counter recount failed (broadcast ${msg.broadcast_id}) — total_sent/total_failed left as stored:`, recount.error?.message || recount.error)
      } catch (e) {
        console.error(`[wa-webhook] broadcast counter recount threw (broadcast ${msg.broadcast_id}):`, e?.message || e)
      }
    }
  }
}

// WA-COEX.2 — coexistence webhook fields. Echoes = owner's phone-side sends
// (outbound, deduped). state_sync = contacts (match existing only). history =
// backfill (deduped). The number's owning location comes from phone_number_id;
// unknown ids are dropped, mirroring the messages path.
async function handleCoexistenceEvent(db, field, value) {
  const phoneNumberId = value?.metadata?.phone_number_id
  // SAAS-2 — same strict routing as the messages path: only an active
  // whatsapp_numbers row may own coexistence traffic. A missing/unknown
  // phone_number_id or a failed lookup DROPS the event with a structured
  // log (still 200) — the first-location fallback that used to catch
  // these landed a foreign number's echoes in an arbitrary tenant.
  let owner = null
  let routing = { action: 'drop' }
  if (phoneNumberId) {
    try {
      owner = await resolveWhatsAppNumberByPhoneNumberId(phoneNumberId)
      routing = classifyInboundOwner(owner)
    } catch (e) {
      console.error(`[wa-webhook] DROP coexistence ${field}: phone_number_id ${phoneNumberId} lookup failed: ${e?.message}`)
      return
    }
  }
  if (routing.action !== 'location') {
    console.error(`[wa-webhook] DROP coexistence ${field}: unroutable phone_number_id ${phoneNumberId || '(missing)'} — no active whatsapp_numbers row`)
    return
  }
  const locationId = routing.locationId

  if (field === 'smb_app_state_sync') {
    for (const c of parseSyncContacts(value)) {
      try { await syncContactMatchOnly(db, { ...c, locationId }) } catch (e) { console.error('[wa-webhook] sync contact failed:', e?.message) }
    }
    return
  }

  // echoes + history are both message descriptors; each deduped per wa_message_id.
  const ownPhone = owner?.displayPhone || null
  const descriptors = field === 'smb_message_echoes'
    ? parseEchoMessages(value)
    : parseHistoryMessages(value, ownPhone)
  for (const d of descriptors) {
    if (!d.waMessageId) continue
    const dedup = await recordWebhookEvent({ db, provider: WEBHOOK_PROVIDERS.WHATSAPP, eventId: `coex:${d.waMessageId}` })
    if (dedup.seen) continue
    try { await ingestCoexistenceMessage(db, { locationId, numberId: routing.numberId, descriptor: d }) }
    catch (e) { console.error('[wa-webhook] coexistence ingest failed:', e?.message) }
  }

  if (field === 'history' && owner?.id) {
    try {
      const { data: row } = await db.from('whatsapp_numbers').select('signup_meta').eq('id', owner.id).maybeSingle()
      const meta = row?.signup_meta || {}
      const nextSync = nextHistorySyncState(meta.history_sync, value, new Date().toISOString())
      const { error: syncErr } = await db.from('whatsapp_numbers').update({ signup_meta: { ...meta, history_sync: nextSync } }).eq('id', owner.id)
      if (syncErr) console.error(`[wa-webhook] history-sync status update failed for number ${owner.id}:`, syncErr.message)
    } catch (e) { console.error('[wa-webhook] history-sync status update failed:', e?.message) }
  }
}

// WA-COEX.6 — coexistence link lifecycle (account_update).
//
// Dispatched from the NUMBER_EVENT_FIELDS branch of the change loop, after
// the number-event handler for the same change (WA-COEX.7 — it was unreachable
// before that, see the loop). route.account-update.test.js pins the dispatch.
//
// A client changing phone, reinstalling, or re-registering the WhatsApp
// Business app AUTO-OFFBOARDS our Cloud API companion. Sends for that number
// fail until Meta's automatic re-link lands (usually minutes, via a
// pre-checked opt-in the client sees while registering). Recording it — and
// telling the managers — is the difference between "WhatsApp is broken" and
// "the phone is re-registering, it'll be back shortly".
//
// Routed by WABA id: account_update carries NO metadata.phone_number_id, so
// the phone-number routing every other branch uses cannot resolve it. Scoped
// to source='coexistence' rows — a pure Cloud API number sharing the WABA is
// never offboarded this way and must not have its state flipped.
//
// NOTE: state only. We deliberately do NOT auto-block sends off the back of
// this: a state that got stuck 'offboarded' (a missed RECONNECTED) would mute
// a location's WhatsApp entirely, which is far worse than the handful of
// sends that fail during a minutes-long re-link. Revisit once we've seen the
// real event pair land — see docs/whatsapp-setup.md §5.
async function handleAccountUpdateEvent(db, wabaId, value) {
  const event = parseAccountUpdateEvent(value)
  if (event !== COEX_LINK_EVENTS.OFFBOARDED && event !== COEX_LINK_EVENTS.RECONNECTED) {
    // account_update is a SHARED field — it also carries account review,
    // violation, restriction and partner events. Not ours to act on, but
    // leave a breadcrumb rather than swallowing it silently.
    if (event) console.warn(`[wa-webhook] account_update ${event} ignored (waba ${wabaId || '(missing)'})`)
    return
  }
  if (!wabaId) {
    console.error(`[wa-webhook] DROP account_update ${event}: no WABA id on entry`)
    return
  }

  const { data: rows, error } = await db
    .from('whatsapp_numbers')
    .select('id, location_id, label, display_phone, signup_meta')
    .eq('business_account_id', String(wabaId))
    .eq('source', 'coexistence')
    .eq('is_active', true)
  if (error) {
    // supabase-js never throws — an unchecked error here would read as "no
    // numbers for this WABA" and the offboard would go unrecorded forever
    // (we 200, so Meta never retries).
    console.error(`[wa-webhook] account_update ${event}: whatsapp_numbers lookup failed: ${error.message}`)
    return
  }
  if (!rows?.length) {
    console.error(`[wa-webhook] DROP account_update ${event}: no active coexistence number for WABA ${wabaId}`)
    return
  }

  const nowIso = new Date().toISOString()
  for (const row of rows) {
    const meta = row.signup_meta || {}
    const prevStatus = meta.coex_link?.status || null
    const nextLink = nextCoexistenceLinkState(meta.coex_link, event, nowIso)

    const { error: writeErr } = await db
      .from('whatsapp_numbers')
      .update({ signup_meta: { ...meta, coex_link: nextLink } })
      .eq('id', row.id)
    if (writeErr) {
      console.error(`[wa-webhook] account_update ${event}: state write failed for ${row.id}: ${writeErr.message}`)
      continue
    }

    // Notify on TRANSITION only. Meta resends webhooks, and an unconditional
    // push would spam managers with "WhatsApp is offline" for an outage they
    // already know about.
    if (prevStatus === nextLink.status) continue
    const name = row.display_phone || row.label || 'WhatsApp number'
    const notify = event === COEX_LINK_EVENTS.OFFBOARDED
      ? {
          title: 'WhatsApp disconnected',
          body: `${name} was unlinked from the platform, usually because the WhatsApp Business app was reinstalled or re-registered on a new phone. Messages can't send until it finishes registering.`,
        }
      : {
          title: 'WhatsApp reconnected',
          body: `${name} is back online. Messaging has resumed.`,
        }
    // WAORGNUMBER.1 — every studio the number is switched on at (the link
    // rows), not only its home studio; falls back to home if that read fails.
    let studios = [row.location_id].filter(Boolean)
    try {
      studios = await studiosForNumbers(db, [row])
    } catch (e) {
      console.error('[wa-webhook] account_update studio lookup failed:', e?.message)
    }
    for (const locationId of studios) {
      try {
        await sendPushToRolesAtLocation(locationId, MANAGER_ROLES, {
          ...notify,
          category: 'whatsapp',
          data: { type: 'coex_link', event, number_id: String(row.id) },
        })
      } catch (e) {
        console.error('[wa-webhook] account_update push failed:', e?.message)
      }
    }
  }
}

// WA-FLOW-HEALTH — a Flow status change (THROTTLED/BLOCKED = booking-funnel
// outage) pages managers at the owning location. Best-effort; never throws.
async function handleFlowEvent(db, value) {
  try {
    const { locations, notify } = await applyFlowEvent(db, value)
    if (!notify) return
    for (const locationId of locations) {
      await sendPushToRolesAtLocation(locationId, MANAGER_ROLES, {
        title: notify.title,
        body: notify.body,
        category: 'whatsapp',
        data: { type: 'flow_health', flow_id: String(value?.flow_id || '') },
      })
    }
  } catch (err) {
    console.error('[wa-webhook] flow event failed:', err?.message)
  }
}

// WA-HEALTH — number/account health webhooks (quality flags, limit tiers,
// display-name decisions, account restrictions) → whatsapp_numbers columns +
// manager push per affected location. An unmatched event yields no locations
// (logged inside applyNumberEvent, W0.13). Best-effort; never throws.
async function handleNumberEvent(db, field, value, wabaId) {
  try {
    const { locations, notify } = await applyNumberEvent(db, field, value, { wabaId })
    if (!notify) return
    for (const locationId of locations) {
      await sendPushToRolesAtLocation(locationId, MANAGER_ROLES, {
        title: notify.title,
        body: notify.body,
        category: 'whatsapp', // rides the existing notify_whatsapp opt-in
        data: { type: 'number_health', field },
      })
    }
  } catch (err) {
    console.error('[wa-webhook] number event failed:', err?.message)
  }
}

// WA-TMPL — apply a template status/quality/category webhook to the row + audit
// trail, and push managers on meaningful transitions. Best-effort; never throws.
async function handleTemplateEvent(db, field, value) {
  try {
    const { template, notify } = await applyTemplateEvent(db, field, value)
    if (template && notify) {
      await sendPushToRolesAtLocation(template.location_id, MANAGER_ROLES, {
        title: notify.title,
        body: notify.body,
        category: 'whatsapp', // rides the existing notify_whatsapp opt-in
        data: { type: 'template_status', template_id: template.id },
      })
    }
  } catch (err) {
    console.error('[wa-webhook] template event failed:', err?.message)
  }
}

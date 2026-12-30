// POST /api/churn-radar/action
//
// CHURN-RADAR.1 — per-member radar actions. Body:
//   { contact_id, action, note?, message?, snooze_days? }
//
// action ∈ contacted | task_assigned | winback_sent | outreach_sent |
//          payment_reminder | snoozed
//   contacted     — log only ("I've reached out").
//   task_assigned — create a follow-up Task (activities, kind='task')
//                   assigned to the caller, due in 2 days.
//   winback_sent  — send a free-text WhatsApp to the member, then log it.
//   outreach_sent — RADAR-OUTREACH.1: send an operator-selected
//                   WhatsApp UTILITY template, then log it (with the
//                   template name). Unlike winback_sent's free text, a
//                   template delivers outside the 24h window — which is
//                   the whole point, since the radar's population has
//                   gone quiet.
//   payment_reminder — RADAR-PAY.1: enrol a payment-slipping (early) or
//                   locked (Overdue) member into the location's
//                   designated dunning sequence. Re-derives that the
//                   member is actually behind before enrolling;
//                   idempotent (a member already mid-sequence is a
//                   no-op). The dunning sequence is set in churn-radar
//                   settings (locations.dunning_sequence_id).
//                   UN1TDUN.1: at a un1t.online studio the debt comes from
//                   the un1t.online mirror and the run carries our short
//                   pay link (src/lib/un1t-dunning.js); Glofox is not read.
//   snoozed       — hide the member from the radar for snooze_days
//                   (default 14).
//   dismissed     — CHURN-CLEAN.1: permanently reclassify this contact
//                   as "not a member" and remove them from EVERY radar
//                   surface + the active-base count. Log-only + durable
//                   (no expiry, unlike snooze) — the data layer
//                   (fetchDismissed) honours it everywhere. The
//                   operator backstop for any trial / one-off the
//                   upstream classifier didn't already exclude.
//
// Every action also writes a churn_radar_actions audit row.
//
// Win-back caveat: WhatsApp free-text (winback_sent) only delivers
// inside an open 24h customer-service window. Members who haven't
// messaged recently won't have one — prefer outreach_sent (template).
//
// Access: churn_radar permission (owner + manager + head_coach by default).

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getCurrentUser } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { createServerClient } from '@/lib/supabase'
import { sendTextMessage } from '@/lib/whatsapp'
import { sendRadarOutreach } from '@/lib/radar-outreach'
import { isWhatsAppNumberMissing, noNumberSwitchedOnMessage } from '@/lib/whatsapp-number-missing'
import { enrolContacts } from '@/lib/sequences'
import { capturePaymentForRun, refreshActiveRunPayment } from '@/lib/dunning-payment'
import { maybeEnrolUn1tDunning } from '@/lib/un1t-dunning'
import { isMembershipInvoice } from '@/lib/glofox-arrears'
import { paymentTroubleKind } from '@/lib/churn-radar'
import { invalidateRadar } from '@/lib/radar-cache'
import { logWarn, logInfo } from '@/lib/log'
import { getLocationBranding } from '@/lib/location-branding'
import { defaultWinbackMessage } from '@/lib/churn-winback'
import { validateBody } from '@/lib/validate'
import { isCrossoverAt } from '@/lib/contact-crossovers'
import { radarReadsFor } from '@/lib/membership/reads/index'
import { SOURCE_UNREADABLE } from '@/lib/radar-copy'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
// PAYLINK — this route awaits a Glofox pay-link fetch (8s abortable budget) inline; the platform default would cut a slow PAST_DUE event off mid-enrolment.
export const maxDuration = 30

const RADAR_ACTIONS = ['contacted', 'task_assigned', 'winback_sent', 'outreach_sent', 'payment_reminder', 'snoozed', 'dismissed']

const ChurnRadarActionSchema = z.object({
  contact_id: z.string().min(1),
  action: z.string().min(1),
  note: z.string().max(500).optional(),
  message: z.string().max(1000).optional(),
  snooze_days: z.number().optional(),
  template_name: z.string().optional(),
})

// Membership columns paymentTroubleKind() needs to re-derive that a
// member is genuinely behind before any dunning enrol.
const TROUBLE_COLUMNS =
  'glofox_membership_status, glofox_membership_type, glofox_membership_state, ' +
  'glofox_billing_interval, last_payment_at, last_attended_at, last_booked_at, ' +
  'trial_credits_remaining, glofox_membership_expiry'
const SNOOZE_DEFAULT_DAYS = 14
const TASK_DUE_DAYS = 2

function isoDatePlus(days) {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
}

// UN1TRADAR.3 — the payment_reminder refusal for a crossover.
const PAYMENT_REMINDER_NOT_HOME = "Payment reminders go from the member's home studio."
// The refusal copy both branches share.
const NO_DUNNING_SEQUENCE = 'No dunning sequence is set up yet — pick one in the churn-radar settings first.'
const SEQUENCE_UNAVAILABLE = 'The configured dunning sequence is no longer available — re-pick it in settings.'
const NOT_BEHIND = "This member isn't behind on payment, so no reminder was sent."
const sequencePaused = (name) => `Your dunning sequence "${name}" is paused — activate it before sending reminders.`

// UN1TDUN.1 — maybeEnrolUn1tDunning's refusals → the same responses the
// Glofox branch gives. `already` reasons answer 200 already_enrolled.
const UN1T_ALREADY = new Set(['already_enrolled', 'active_run_other_invoice', 'not_reenrolled'])
function un1tReminderRefusal(res) {
  const r = res?.reason
  if (r === 'no_dunning_sequence') return [400, NO_DUNNING_SEQUENCE]
  if (r === 'sequence_unavailable' || r === 'not_un1t_studio') return [400, SEQUENCE_UNAVAILABLE]
  if (r === 'sequence_paused') return [400, sequencePaused(res.sequence_name || '')]
  if (r === 'past_due_unreadable' || r === 'enrolment_unreadable' || r === 'location_unreadable') {
    return [502, "Could not read the member's invoices. Try again shortly."]
  }
  if (r === 'threw') return [502, 'Could not start the dunning sequence.']
  // not_behind, not_membership_invoice, no_open_invoice, cancelling, member_paused
  return [409, NOT_BEHIND]
}

// WAORGNUMBER.4 (R8) — the 409 for a radar studio with no WhatsApp number
// switched on, naming it: "No WhatsApp number is switched on at {studio}." A
// failed name read still refuses, without the name.

async function noNumberRefusal(db, locationId) {
  // UN1TRADAR.3 — one structured line per refusal (no Meta call was made, no row written)
  logInfo('churn-radar', 'outreach refused: studio has no WhatsApp number', { locationId })
  const { data: loc, error } = await db.from('locations').select('name').eq('id', locationId).maybeSingle()
  if (error) logWarn('churn-radar', 'studio name read failed for the no-number refusal', { locationId, code: error.code || null })
  return NextResponse.json({ success: false, error: noNumberSwitchedOnMessage(error ? null : loc?.name) }, { status: 409 })
}

export async function POST(request) {
  const user = await getCurrentUser()
  if (!user) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
  }
  if (!hasPermission(user, 'churn_radar')) {
    return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 })
  }
  const locationId = user.activeLocation?.id
  if (!locationId) {
    return NextResponse.json({ success: false, error: 'No active location' }, { status: 400 })
  }

  const validation = await validateBody(request, ChurnRadarActionSchema)
  if (!validation.ok) return validation.response
  const body = validation.data
  const contactId = String(body.contact_id).trim()
  const action = String(body.action).trim()
  const note = body.note ? String(body.note).slice(0, 500) : null
  if (!contactId || !RADAR_ACTIONS.includes(action)) {
    return NextResponse.json({
      success: false,
      error: `contact_id and a valid action (${RADAR_ACTIONS.join(', ')}) are required`,
    }, { status: 400 })
  }

  const db = createServerClient()

  // Scope the contact to the caller's active location.
  const { data: contact } = await db
    .from('contacts')
    .select('id, name, first_name, location_id, wa_phone, phone')
    .eq('id', contactId)
    .maybeSingle()
  // UN1TRADAR.3 — or a crossover AT the active studio (an active membership
  // or a un1t client there); never the caller's other studios. Fails closed.
  if (!contact || (contact.location_id !== locationId && !(await isCrossoverAt(db, contact.id, locationId)))) {
    return NextResponse.json({ success: false, error: 'Contact not in your active location' }, { status: 404 })
  }

  const logRow = { contact_id: contactId, location_id: locationId, action, note, actor_id: user.id }

  // ── task_assigned — create a follow-up Task ─────────────────────
  if (action === 'task_assigned') {
    const { error: taskErr } = await db.from('activities').insert({
      contact_id: contactId,
      location_id: locationId,
      kind: 'task',
      subject: `Win-back follow-up: ${contact.name || 'member'}`,
      note: note || 'Flagged by the churn radar — check in with this member.',
      due_date: isoDatePlus(TASK_DUE_DAYS),
      assignee_id: user.id,
    })
    if (taskErr) {
      logWarn('churn-radar', 'task create failed', { err: taskErr, contactId })
      return NextResponse.json({ success: false, error: taskErr.message }, { status: 500 })
    }
  }

  // ── winback_sent — send a WhatsApp, only log on success ─────────
  if (action === 'winback_sent') {
    const to = contact.wa_phone || contact.phone
    if (!to) {
      return NextResponse.json({ success: false, error: 'This member has no phone number on file.' }, { status: 400 })
    }
    const firstName = contact.first_name || (contact.name || '').split(' ')[0] || 'there'
    const branding = await getLocationBranding(db, locationId)
    const message = body?.message
      ? String(body.message).slice(0, 1000)
      : defaultWinbackMessage(firstName, branding.companyName)
    try {
      await sendTextMessage(to, message, { locationId })
    } catch (e) {
      logWarn('churn-radar', 'winback whatsapp failed', { err: e, contactId })
      // WACONFIGFALLBACK.1 — no WhatsApp number at this location: say so (409).
      // The copy below would blame the member's message window, and the send
      // used to go out on the env number. WAORGNUMBER.4 — naming the studio.
      if (isWhatsAppNumberMissing(e)) return noNumberRefusal(db, locationId)
      return NextResponse.json({
        success: false,
        error: 'Couldn\'t send the WhatsApp — the member has no open message window. Reach out manually.',
      }, { status: 502 })
    }
  }

  // ── outreach_sent — send a selected WhatsApp utility template ───
  if (action === 'outreach_sent') {
    const templateName = body?.template_name ? String(body.template_name).trim() : ''
    if (!templateName) {
      return NextResponse.json({ success: false, error: 'Pick a template to send.' }, { status: 400 })
    }
    try {
      await sendRadarOutreach({ db, contact, templateName, locationId, sentBy: user.id })
    } catch (e) {
      logWarn('churn-radar', 'outreach send failed', { err: e, contactId })
      // WACONFIGFALLBACK.1 — no WhatsApp number at this location → 409
      // (WAORGNUMBER.4: naming the studio).
      if (isWhatsAppNumberMissing(e)) return noNumberRefusal(db, locationId)
      return NextResponse.json({
        success: false,
        error: e.message || 'Could not send the WhatsApp template.',
      }, { status: 502 })
    }
    logRow.template_name = templateName
  }

  // ── payment_reminder — enrol into the dunning sequence ──────────
  // RADAR-PAY.1: one-click dunning for both payment-slipping (early,
  // still active) and locked (Overdue) members. Resolves the location's
  // designated dunning sequence, re-derives that the member is actually
  // behind (a reminder must never reach a paying member), then enrols
  // them. enrolContacts is idempotent — a re-click on a member already
  // mid-sequence is a no-op, not a double-send.
  // UN1TDUN.1 — true once the un1t.online branch below has handled the click;
  // the Glofox branch after it then does not run.
  let un1tReminderDone = false
  if (action === 'payment_reminder') {
    // UN1TRADAR.3 — the Glofox branch reads glofox_invoices and mints a Glofox
    // pay link, so the studio's membership source decides the branch.
    let source
    try {
      ({ source } = await radarReadsFor(db, locationId))
    } catch (err) {
      logWarn('churn-radar', 'membership source unreadable', { locationId, code: err?.code ?? null })
      return NextResponse.json({ success: false, error: SOURCE_UNREADABLE }, { status: 503 })
    }
    // UN1TDUN.1 — at a un1t.online studio the debt is re-derived from the
    // un1t.online mirror (never the client, never Glofox) and the run carries
    // our short pay link: maybeEnrolUn1tDunning does both. Manual, so it runs
    // with automatic starts off, as the Glofox branch below does. The debt is
    // this studio's own un1t.online invoice, so a member whose contact lives
    // at another studio is chased here too (the crossover refusal below is
    // about Glofox billing columns, which are the home studio's).
    if (source === 'un1t_online') {
      const res = await maybeEnrolUn1tDunning(db, locationId, contactId, { manual: true })
      if (UN1T_ALREADY.has(res?.reason)) {
        // Already mid-run on this debt: idempotent no-op, no new audit row.
        invalidateRadar('churn', locationId)
        return NextResponse.json({ success: true, data: { action, already_enrolled: true } })
      }
      if (!(res?.enrolled > 0)) {
        const [status, error] = un1tReminderRefusal(res)
        return NextResponse.json({ success: false, error }, { status })
      }
      logRow.note = note || `Dunning (overdue) → ${res.sequence_name || 'dunning sequence'}`
      un1tReminderDone = true
    }
  }
  if (action === 'payment_reminder' && !un1tReminderDone) {
    // A crossover's billing columns and invoices are its home studio's: never
    // drive this studio's dunning from them.
    if (contact.location_id !== locationId) {
      return NextResponse.json({ success: false, error: PAYMENT_REMINDER_NOT_HOME }, { status: 409 })
    }
    const { data: loc } = await db
      .from('locations')
      .select('dunning_sequence_id')
      .eq('id', locationId)
      .maybeSingle()
    const seqId = loc?.dunning_sequence_id
    if (!seqId) {
      return NextResponse.json({
        success: false,
        error: NO_DUNNING_SEQUENCE,
      }, { status: 400 })
    }

    // Re-derive the trouble state server-side; never trust the client
    // that this member is behind. RADAR-OVERDUE.1: "overdue" is an open
    // PAST_DUE invoice (the authoritative signal), so check that too —
    // not just the early-warning payment-slipping heuristic.
    const { data: full } = await db
      .from('contacts')
      .select(TROUBLE_COLUMNS)
      .eq('id', contactId)
      .maybeSingle()
    // DUNNING.1 — "overdue" for a card-update reminder means a PAST_DUE
    // MEMBERSHIP invoice (the radar's Overdue category), not any past-due
    // row: a failed €5 fee is an unpaid charge, and the reminder copy says
    // "membership payment". Same classifier as fetchPastDue.
    const { data: pastDueInv, error: invErr } = await db
      .from('glofox_invoices')
      .select('id, line_item_subtypes, invoice_date, glofox_user_id, glofox_event:raw_payload->candidate->>glofoxEvent')
      .eq('contact_id', contactId)
      .eq('status', 'PAST_DUE')
      .order('invoice_date', { ascending: false, nullsFirst: false })
      .limit(50)
    if (invErr) {
      return NextResponse.json({
        success: false,
        error: `Could not read the member's invoices: ${invErr.message}`,
      }, { status: 502 })
    }
    const membershipDebts = (pastDueInv || []).filter(isMembershipInvoice)
    const hasMembershipDebt = membershipDebts.length > 0
    // PAYLINK.5 — the newest PAST_DUE membership invoice is the one the pay
    // link is minted for; source_ref stays payment_<kind> (DUNNING.2 re-run
    // semantics), the invoice id rides on metadata.payment.
    const newestDebt = membershipDebts[0] || null
    const pastDueIds = hasMembershipDebt ? new Set([contactId]) : new Set()
    const kind = paymentTroubleKind({ ...(full || {}), id: contactId }, Date.now(), { pastDueIds })
    if (!kind) {
      return NextResponse.json({
        success: false,
        error: NOT_BEHIND,
      }, { status: 409 })
    }

    // The configured sequence must still be a live manual sequence at
    // this location — a paused or deleted one can't actually send.
    const { data: seq } = await db
      .from('email_sequences')
      .select('id, name, status, location_id, trigger_type')
      .eq('id', seqId)
      .maybeSingle()
    if (!seq || seq.location_id !== locationId) {
      return NextResponse.json({
        success: false,
        error: SEQUENCE_UNAVAILABLE,
      }, { status: 400 })
    }
    if (seq.status !== 'active') {
      return NextResponse.json({
        success: false,
        error: sequencePaused(seq.name),
      }, { status: 400 })
    }

    const { payment } = await capturePaymentForRun(db, {
      locationId, contactId, invoiceId: newestDebt?.id || null, glofoxUserId: newestDebt?.glofox_user_id || null,
    })

    let enrolled
    try {
      const res = await enrolContacts({
        sequenceId: seqId,
        contactIds: [contactId],
        sourceType: 'churn_radar',
        sourceRef: `payment_${kind}`,
        // DUNNING.2 — an operator re-sending to a member who completed an
        // earlier run (outside the cooldown) re-activates it.
        allowReenrol: true,
        metadata: { payment },
      })
      enrolled = res?.enrolled || 0
    } catch (e) {
      logWarn('churn-radar', 'dunning enrol failed', { err: e, contactId })
      return NextResponse.json({
        success: false,
        error: e.message || 'Could not start the dunning sequence.',
      }, { status: 502 })
    }

    // Already mid-sequence — idempotent no-op, no new audit row.
    if (enrolled === 0) {
      // PAYLINK.5 — the member is already mid-run (or the same source was
      // refused a re-run): point that run at the newest invoice's link rather
      // than letting it chase a stale one.
      // PAYLINK.5b — a slipping click with no PAST_DUE membership invoice
      // (newestDebt null) has nothing to point the run at, so skip the
      // library call entirely rather than pushing a no-invoice payment at
      // it (refreshActiveRunPayment's own downgrade guard covers the same
      // case for every other caller, but there is simply no refresh to do
      // here).
      const { refreshed, reason } = newestDebt
        ? await refreshActiveRunPayment(db, { sequenceId: seqId, contactId, payment })
        : { refreshed: 0 }
      invalidateRadar('churn', locationId)
      return NextResponse.json({
        success: true,
        data: { action, already_enrolled: true, refreshed, ...(reason ? { reason } : {}) },
      })
    }
    logRow.note = note || `Dunning (${kind}) → ${seq.name}`
  }

  // ── snoozed — record the until-date ─────────────────────────────
  if (action === 'snoozed') {
    const days = Number.isFinite(Number(body?.snooze_days)) && Number(body.snooze_days) > 0
      ? Math.min(Math.round(Number(body.snooze_days)), 90)
      : SNOOZE_DEFAULT_DAYS
    logRow.snooze_until = new Date(Date.now() + days * 86_400_000).toISOString()
  }

  const { error: logErr } = await db.from('churn_radar_actions').insert(logRow)
  if (logErr) {
    logWarn('churn-radar', 'action log insert failed', { err: logErr, contactId, action })
    return NextResponse.json({ success: false, error: logErr.message }, { status: 500 })
  }

  // The action (contacted / task / winback / snooze) changes the
  // radar — drop the cached surfaces so the next read + badge poll
  // reflect it immediately rather than after the TTL.
  invalidateRadar('churn', locationId)

  logInfo('churn-radar', 'radar action', { contactId, action, actor: user.id })
  return NextResponse.json({ success: true, data: { action } })
}

// AGENT-FOLLOWUP.1 — Mia's proactive follow-ups (spec:
// docs/AGENT_FOLLOWUPS_SPEC.md, approved by Richard 2026-06-12).
//
// The ladder, per intent cycle (a cycle = the customer goes quiet on
// an open agent offer; any inbound reply resets it via the webhook):
//   stage 1 — IN-WINDOW nudge, 3–20h after their last message: Mia
//             composes ONE short contextual free-form follow-up
//             (allowed — we're inside WhatsApp's 24h window; the 20h
//             ceiling leaves margin before it shuts).
//   stage 2 — OUTSIDE the window, 24–48h: ONE approved marketing
//             template (consent-gated) whose only job is earning a
//             reply — any reply re-opens the 24h window and the
//             normal agent takes over automatically.
//   stage 3 — closed: nothing open to chase (model said so), or the
//             cycle expired. Long-cycle nurture belongs to the
//             existing sequences/radars, not here.
//
// Safety: per-cycle one send per stage, per-location daily cap,
// daytime on each studio's own clock only (TZ.5), skip handed-off/resolved/human-active threads
// and pause/cancel cycles, default OFF
// (settings.customer_agent.followups.enabled). Every skip logs a
// structured reason — silence must always be explainable (#478).

import { buildCachedSystem, SKIP_PREFIX } from './prompt'
import { providerFor } from '@/lib/membership/source'
import { noneSource } from '@/lib/membership/sources/none'
import { providerTakesBookings } from './tool-capability'
import { isWhatsAppNumberMissing } from '@/lib/whatsapp-number-missing'
import { locationsWithWhatsApp } from '@/lib/whatsapp-config'
import { formatHistoryForClaude, parseAgentResponse, phoneMatchesAllowlist, isSkipResponse, isWithinQuietHours } from './core'
import { getLocationBranding } from '@/lib/location-branding'
import { anthropicMessages } from '@/lib/anthropic'
import { instantToZonedParts, todayStrIn, getLocationZones, LocationZoneReadError, DEFAULT_TZ, PLATFORM_TZ } from '@/lib/location-time'
import { logError, logWarn } from '@/lib/log'
import { countCheckinSends, readCheckinSendsToday, checkinDayStartIso } from './checkin-counts'
import { isWhatsAppStaffOutbound } from '@/lib/whatsapp-staff-sources'
import { resolveAgentSettingsForLocation } from './settings-resolve'
import { selectAll, selectAllByKeys } from '@/lib/select-all'
import { agentReplyPatch } from '@/lib/inbox-state'
import { MODEL_FOR } from '@/lib/ai-models'

// MIA-SONNET5 — kept in step with the inbound reply path so a nudge sounds
// like the same person who answers the thread.
const AGENT_MODEL = MODEL_FOR.followups
const H_MS = 3600_000

export const FOLLOWUP_DEFAULTS = {
  enabled: false,
  nudge_after_hours: 3,
  template_name: null,
  daily_cap: 50,
}

export const CHECKIN_DEFAULTS = {
  enabled: false,
  delay_hours: 2,
  template_name: null,
  daily_cap: 20,
}

// Funnel stages that count as "new" — established members never get a
// first-class check-in (their first class was long ago; the stage
// gate is what tells a true first-timer from a returning regular).
// FUNNEL.1 — the four lead columns of the derived funnel.
const CHECKIN_STAGES = new Set(['new_lead', 'first_class', 'second_class', 'trial_done'])
const CHECKIN_MAX_AGE_H = 24

/**
 * CHECKINRISKS.1 (C106 a) — how long a check-in CLAIM holds before a later
 * tick may re-open it. The runner stamps first_class_checkin_at BEFORE the
 * send (the claim) and records the outcome after it (an agent_checkin
 * activity, plus the thread row). A claim older than this with neither record
 * is a send that died between claim and outcome, so it is re-opened and the
 * contact becomes a candidate again. The claim-to-outcome gap is seconds; the
 * cron runs every 15 min; the check-in window is 24 h.
 */
export const CHECKIN_CLAIM_LEASE_MS = 30 * 60_000

/**
 * AGENT-CHECKIN.1 — is this contact due their (once-ever) post-first-
 * class check-in? Pure.
 */
export function classifyCheckinCandidate({
  stage,
  lastAttendedAtMs,
  checkinSentAt,
  nowMs,
  delayHours = CHECKIN_DEFAULTS.delay_hours,
} = {}) {
  if (checkinSentAt) return { action: null, reason: 'already_sent' }
  if (!stage || !CHECKIN_STAGES.has(stage)) return { action: null, reason: 'not_new' }
  if (!lastAttendedAtMs) return { action: null, reason: 'no_attendance' }
  const ageH = (nowMs - lastAttendedAtMs) / H_MS
  if (ageH < delayHours) return { action: null, reason: 'too_soon' }
  if (ageH > CHECKIN_MAX_AGE_H) return { action: null, reason: 'expired' }
  return { action: 'checkin' }
}

/**
 * The class they actually attended — the attended booking nearest the
 * attendance stamp, from contacts.recent_bookings. Pure.
 */
export function attendedClassName(recentBookings, lastAttendedAtMs) {
  const targetSec = Math.floor((lastAttendedAtMs || 0) / 1000)
  let best = null
  let bestDelta = Infinity
  for (const b of Array.isArray(recentBookings) ? recentBookings : []) {
    if (!b || b.attended !== true) continue
    const delta = Math.abs((Number(b.time_start) || 0) - targetSec)
    if (delta < bestDelta) { bestDelta = delta; best = b }
  }
  return best?.event_name || best?.model_name || null
}

// Window bands (hours since the customer's last message).
const NUDGE_MAX_H = 20      // margin before the 24h window shuts
const TEMPLATE_MIN_H = 24
const TEMPLATE_MAX_H = 48

// ── pure decisions ──────────────────────────────────────────────────

/**
 * Decide what (if anything) to send for one quiet conversation.
 * Returns { action: 'nudge' | 'template' | null, reason? }. Pure.
 */
export function classifyFollowupCandidate({
  stage = 0,
  lastInboundAtMs,
  agentSpokeAfterInbound,
  humanSpokeAfterInbound,
  sensitiveIntent,
  intentClosed,
  nowMs,
  nudgeAfterHours = FOLLOWUP_DEFAULTS.nudge_after_hours,
} = {}) {
  if (!lastInboundAtMs) return { action: null, reason: 'no_inbound' }
  if (humanSpokeAfterInbound) return { action: null, reason: 'human_active' }
  if (sensitiveIntent) return { action: null, reason: 'sensitive_intent' }
  if (intentClosed) return { action: null, reason: 'concluded' }
  if (!agentSpokeAfterInbound) return { action: null, reason: 'no_open_offer' }

  const ageH = (nowMs - lastInboundAtMs) / H_MS
  if (ageH < nudgeAfterHours) return { action: null, reason: 'too_soon' }
  if (ageH <= NUDGE_MAX_H) {
    return stage === 0 ? { action: 'nudge' } : { action: null, reason: 'already_nudged' }
  }
  if (ageH < TEMPLATE_MIN_H) return { action: null, reason: 'window_margin' }
  if (ageH <= TEMPLATE_MAX_H) {
    return stage <= 1 ? { action: 'template' } : { action: null, reason: 'already_templated' }
  }
  return { action: null, reason: 'expired' }
}

/**
 * Proactive sends only between 09:00 and 19:59 on the studio's own clock
 * (TZ.5; was Dublin for every studio). Pure.
 * @param {number} nowMs
 * @param {string} [zone] the location's IANA zone (getLocationZones)
 */
export function withinLocalDaytime(nowMs, zone = DEFAULT_TZ) {
  const { h } = instantToZonedParts(nowMs, zone)
  return h >= 9 && h < 20
}

/**
 * MIA-REVIEW.3 — may this LOCATION receive a Mia-initiated message right now?
 * Pure. Two gates, both must be open:
 *   1. the hard 09:00-19:59 daytime band on the studio's clock (TZ.5), and
 *   2. the operator's own settings.customer_agent.quiet_hours — the live REPLY
 *      path has always honoured it (core.isWithinQuietHours), and a message Mia
 *      starts herself must respect it at least as strictly. A studio that goes
 *      quiet at 18:00 was still getting nudges until 20:00.
 * A closed window is never a lost send: the runner rides a 15-minute cron and
 * the same candidate qualifies on the next tick inside the window.
 * TZ.5 — `zone` is the location's; quiet_hours with no stored tz read it too.
 * @returns {{ open: boolean, reason?: string }}
 */
export function proactiveWindowOpen(nowMs, settings, zone = DEFAULT_TZ) {
  if (!withinLocalDaytime(nowMs, zone)) return { open: false, reason: 'outside_daytime' }
  if (isWithinQuietHours(new Date(nowMs), settings?.quiet_hours, zone)) {
    return { open: false, reason: 'operator_quiet_hours' }
  }
  return { open: true }
}

/**
 * A short human topic for the template's {{2}} — derived from what
 * the agent was last talking about. Deliberately coarse. Pure.
 */
export function deriveFollowupTopic(agentMessages) {
  const text = (agentMessages || []).join(' ').toLowerCase()
  if (/consult|intro session|taster/.test(text)) return 'booking a consultation'
  if (/class|session|timetable|book you in/.test(text)) return 'booking a class'
  if (/membership|price|cost|join/.test(text)) return 'membership options'
  return 'your question'
}

/** Positional body params for sendTemplateMessage. Pads short lists. Pure. */
export function buildFollowupComponents(varCount, values) {
  const n = Number(varCount) || 0
  if (n < 1) return []
  const vals = (values || []).filter((v) => v != null && String(v).trim() !== '')
  const last = vals[vals.length - 1] || 'there'
  const parameters = Array.from({ length: n }, (_, i) => ({
    type: 'text',
    text: String(vals[i] ?? last),
  }))
  return [{ type: 'body', parameters }]
}

/** The template body as the customer reads it — for thread recording. Pure. */
export function renderFollowupBody(template, values) {
  const body = (template?.components || []).find(
    (c) => String(c?.type || '').toUpperCase() === 'BODY',
  )?.text
  if (!body) return null
  const last = values?.[values.length - 1] || 'there'
  return body.replace(/\{\{(\d+)\}\}/g, (_, i) => String(values?.[Number(i) - 1] ?? last))
}

// The "[STUDIO SYSTEM]" marker is the studio's own channel into the model on
// the proactive paths. A customer cannot forge it: core.js sanitizeInboundText
// neutralises the marker (and the control sentinels) in inbound text before it
// reaches history (HARDEN.2).
const NUDGE_INSTRUCTION =
  '[STUDIO SYSTEM - not the customer] The customer has gone quiet since your last message. ' +
  'Write ONE short, warm follow-up (1-2 sentences) that gently moves their open request ' +
  "forward, referencing what they were asking about. No new topics, no pressure, don't " +
  'introduce yourself again. If there is genuinely nothing open to follow up on, reply with ' +
  `exactly ${SKIP_PREFIX} and nothing else.`

// ── the runner (IO) ─────────────────────────────────────────────────

// CHECKINSTALL.1 — who a person is, in a WhatsApp thread. Operator send
// routes stamp sent_by (the session's profile id); the studio phone's
// WhatsApp Business app arrives as app_echo (written since C106 d). Automations
// — booking confirmations, sequence steps, broadcasts, end-of-trial, consent
// prompts — insert the column default source='api' with NO sent_by, so they
// are not a person owning the thread. The rule lives in whatsapp-staff-sources
// .js (C106 d), shared with the live reply path (auto-reply.js whatsappAdapter
// .isHumanOutbound) and the handoff SLA. Pure.
// Used by the check-in runner since CHECKINSTALL.2 (Richard's call D1); the
// follow-up ladder still reads humanSpokeAfterInbound.
export const isStaffOutbound = isWhatsAppStaffOutbound

/**
 * Oldest-first rows → what happened since the customer's last message. Pure.
 * humanSpokeAfterInbound — ANY non-agent outbound (the follow-up ladder's
 *   rule, unchanged). staffSpokeAfterInbound — a PERSON (isStaffOutbound), the
 *   check-in runner's rule since CHECKINSTALL.2.
 */
export function summariseThread(rows) {
  let lastInboundAtMs = null
  let agentSpokeAfterInbound = false
  let humanSpokeAfterInbound = false
  let staffSpokeAfterInbound = false
  const agentTexts = []
  for (const m of rows || []) {
    if (m.direction === 'inbound') {
      lastInboundAtMs = new Date(m.created_at).getTime()
      agentSpokeAfterInbound = false
      humanSpokeAfterInbound = false
      staffSpokeAfterInbound = false
    } else if (m.source === 'agent') {
      agentSpokeAfterInbound = true
      if (m.body) agentTexts.push(m.body)
    } else {
      // operator / api sends after the inbound = a human owns the thread
      humanSpokeAfterInbound = true
      if (isStaffOutbound(m)) staffSpokeAfterInbound = true
    }
  }
  return { lastInboundAtMs, agentSpokeAfterInbound, humanSpokeAfterInbound, staffSpokeAfterInbound, agentTexts }
}

// CHECKINSTALL.1 — a failed read is never "nobody spoke": callers skip on
// readFailed and the next tick retries (both runners ride a 15-minute cron).
export async function lastInboundFacts(db, conversationId) {
  const { data, error } = await db.from('whatsapp_messages')
    .select('direction, source, sent_by, broadcast_id, body, created_at, message_type, transcript, transcript_status')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: false })
    .limit(15)
  if (error) {
    logError('agent-followups', 'thread read failed; skipped this tick', { conversationId, err: error })
    return { readFailed: true, rows: [], ...summariseThread([]) }
  }
  const rows = (data || []).slice().reverse()
  return { readFailed: false, rows, ...summariseThread(rows) }
}

export async function intentFlags(db, conversationId, lastInboundAtMs) {
  if (!lastInboundAtMs) return { sensitiveIntent: false, intentClosed: false }
  const sinceIso = new Date(lastInboundAtMs).toISOString()
  const { data, error } = await db.from('agent_membership_requests')
    .select('kind, status')
    .eq('conversation_id', conversationId)
    .gte('created_at', sinceIso)
    .limit(10)
  // INBOXFOLLOW.3 — a failed read is never "not sensitive": callers skip or wait
  // on readFailed (a pause/cancel request must never be chased by a blind read).
  if (error) {
    logError('agent-followups', 'intent read failed; thread skipped this tick', { conversationId, err: error })
    return { sensitiveIntent: false, intentClosed: false, readFailed: true }
  }
  const rows = data || []
  return {
    // never chase someone who asked to pause or cancel
    sensitiveIntent: rows.some((r) => r.kind === 'pause' || r.kind === 'cancellation'),
    // a booking/cancellation that actually executed closed the cycle
    intentClosed: rows.some((r) => r.status === 'actioned'),
  }
}

export async function sentTodayCount(db, locationId, nowMs) {
  const d = new Date(nowMs)
  const dayStart = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())).toISOString()
  const { count, error } = await db.from('whatsapp_conversations')
    .select('id', { count: 'exact', head: true })
    .eq('location_id', locationId)
    .gte('agent_followup_sent_at', dayStart)
  // INBOXFOLLOW.3 — an unreadable ladder count fails closed like the staff one:
  // Infinity, so neither runner sends for this location this tick.
  if (error || typeof count !== 'number') {
    logError('agent-followups', 'ladder send count unreadable; location sends nothing this tick', { locationId, err: error })
    return Infinity
  }
  // INBOXFOLLOW.3 — ONE daily cap for everything Mia starts: the ladder's own
  // sends plus today's staff-thread nudges. Infinity when the staff count is
  // unreadable, so the location sends nothing this tick (fail closed).
  const staff = await staffNudgesSentToday(db, locationId, dayStart)
  return count + staff
}

// Staff-thread nudges sent (or in flight) today. KNOWN UNDER-COUNT: it reads
// staff_nudged_at/outcome on the conversation, and a customer reply or a coach
// reply clears both, so a nudge that was answered drops out of today's count.
// No existing column on the recorded whatsapp_messages row can mark a nudge
// reliably (a free-text nudge is source 'agent', message_type 'text', like any
// Mia message), and this task adds no column.
async function staffNudgesSentToday(db, locationId, dayStart) {
  const { count, error } = await db.from('whatsapp_conversations')
    .select('id', { count: 'exact', head: true })
    .eq('location_id', locationId)
    .gte('staff_nudged_at', dayStart)
    .in('staff_nudge_outcome', ['sent', 'sending'])
  if (error || typeof count !== 'number') {
    logError('agent-followups', 'staff nudge count unreadable; location sends nothing this tick', { locationId, err: error })
    return Infinity
  }
  return count
}

export function skipLog(conversationId, reason) {
  console.warn('[radar-agent] followup-skip', JSON.stringify({ conversationId, reason }))
}

export async function recordProactiveMessage(db, conv, { body, waMessageId, messageType, templateName }) {
  const { error } = await db.from('whatsapp_messages').insert({
    conversation_id: conv.id,
    contact_id: conv.contact_id,
    location_id: conv.location_id,
    wa_message_id: waMessageId || null,
    direction: 'outbound',
    message_type: messageType,
    template_name: templateName || null,
    body,
    source: 'agent',
    status: 'sent',
    sent_at: new Date().toISOString(),
  })
  if (error) console.error('[radar-agent] followup record failed (history will be incomplete):', error.message)
  // INBOXFOLLOW.1 — a proactive Mia message is Mia speaking: the customer is not
  // waiting on a person. agentReplyPatch touches customer_waiting_since only.
  const { error: waitErr } = await db.from('whatsapp_conversations')
    .update(agentReplyPatch())
    .eq('id', conv.id)
  if (waitErr) console.error('[radar-agent] followup customer_waiting_since clear failed:', waitErr.message)
}

async function stampStage(db, conversationId, stage, sent) {
  await db.from('whatsapp_conversations')
    .update({
      agent_followup_stage: stage,
      ...(sent ? { agent_followup_sent_at: new Date().toISOString() } : {}),
    })
    .eq('id', conversationId)
}

/**
 * The location's enabled knowledge, same query the live reply path runs
 * (auto-reply.js). Best-effort: a failure just yields an empty list.
 * Exported for the trial-done nudge (TRIALDONE.5), which composes the same way.
 */
export async function loadAgentKnowledge(db, locationId) {
  const { data } = await db.from('agent_knowledge')
    .select('category, title, content, enabled, sort_order')
    .eq('location_id', locationId)
    .eq('enabled', true)
    .order('sort_order', { ascending: true })
  return data || []
}

// W1.M3b — what the prompt needs of a membership provider.
const promptSourceFor = (provider) => ({ key: provider.key, label: provider.label })

// MIAORG.1 Task 6 (T6-D) — what Mia's prompt may offer at this studio, from
// the location row the tick already read, the same way the reply path does
// (auto-reply.js): the provider of locations.membership_source through the
// sanctioned mapper, whether it takes bookings, and the studio's booking link.
// No separate source read: one could fail on its own and answer `none`. A
// Glofox studio renders exactly the prompt it did before (bookings true; the
// link is ignored).
export function promptCapabilityFor(location, settings) {
  const provider = location?.membership_source ? providerFor(location.membership_source) : noneSource
  const bookings = providerTakesBookings(provider)
  return {
    membershipSource: promptSourceFor(provider),
    bookings,
    bookingUrl: bookings ? null : (settings?.booking_url || null),
  }
}

// MIAORG.1 Task 6 (T6-A) — does this studio have an active WhatsApp number
// switched on (WAORGNUMBER.1: a location_whatsapp_numbers row, whatever the
// number's home studio)? Read once per studio per tick. A studio that does
// sends as it always has ({ locationId }, its own templates). One that does
// not is skipped for the tick, before any candidate read or model call
// (WAORGNUMBER.6: it no longer sends through a sibling's stamped number). A
// failed read is "owns a number", logged: the send is then refused before any
// Meta call and counted as a skip, so the doubt can never be louder.
export async function studioOwnsWhatsAppNumber(db, locationId) {
  try {
    return (await locationsWithWhatsApp(db, [locationId])).has(locationId)
  } catch (err) {
    logError('agent-followups', 'studio WhatsApp number unreadable; sending as a studio with its own number this tick', {
      locationId, err,
    })
    return true
  }
}

// One short proactive message in Mia's voice, given the thread + an
// instruction. Returns the text or null (callers log the reason).
//
// The prompt must match the live reply path: omitting `knowledge` rendered the
// "No knowledge has been added yet. You cannot answer factual questions" notice
// into every nudge and check-in, which is false whenever the location HAS
// knowledge and biases the model straight to [[SKIP]]/handoff (the first-class
// check-in's intro-offer framing depends on those facts). `today` is the
// studio's business day (its own zone, TZ.5) for the same reason.
// Exported for tests (repo convention) — compose-effort.test.js asserts the
// request body, which is how MIA-HYGIENE.2 caught this path running at the
// API-default effort.
// MIAVIEW.1 — `channel` names the table the rows came from, so the studio's
// messages that were not hers open with who sent them (sender-marks.js). A
// caller passes it only when its read named source, sent_by and broadcast_id;
// without it nothing is marked, as before.
export async function composeAgentText({ location, settings, historyRows, instruction, companyName, knowledge, membershipSource = null, bookings = true, bookingUrl = null, zone = DEFAULT_TZ, channel = null }) {
  const apiKey = process.env.ANTHROPIC_API_KEY
  if (!apiKey) return { error: 'no_api_key' }
  // CACHE.2 — cache the stable prefix (no tools on this path, so it caches the
  // stable system block directly); the date suffix stays uncached.
  const system = buildCachedSystem({
    businessName: companyName,
    locationName: location.name,
    agentName: settings?.agent_name || null,
    membershipUrl: settings?.membership_signup_url || null,
    membershipSource, // W1.M3b — null renders the Glofox default
    // MIAORG.1 Task 6 (T6-D) — a studio without bookings gets the no-booking
    // rules; absent/true is the Glofox render, byte-identical (link ignored).
    bookings,
    bookingUrl: bookings ? null : bookingUrl,
    tone: settings?.tone || null,
    extraRules: settings?.extra_rules || null,
    knowledge: knowledge || [],
    today: todayStrIn(zone),
  }, { cache: '5m' }) // MIATRACE.1: no conversation behind this call; see buildCachedSystem
  const messages = [
    // MIAHISTORYDATES.1 — a follow-up runs days after the history: date it.
    ...formatHistoryForClaude(historyRows || [], { zone, channel }),
    { role: 'user', content: instruction },
  ]
  try {
    // SAAS4-M1 — metered via the shared wrapper (source: followups).
    const { res, data: body } = await anthropicMessages(
      // MIA-HYGIENE.2 — effort `low`: a proactive nudge is a short, scoped,
      // latency-tolerant generation. Without this the call ran at the API
      // default (`high`), which EFFORT.1 already rejected for the inbound
      // reply path.
      // MIA-SONNET5 — 300 → 600. This path has NO tools, so it needs no
      // tool-eagerness, but Sonnet 5's tokenizer alone adds ~31% and adaptive
      // thinking shares the same ceiling; a truncated nudge would be sent as
      // a real message, so the cap gets room rather than a coin flip.
      { model: AGENT_MODEL, max_tokens: 600, thinking: { type: 'adaptive' }, output_config: { effort: 'low' }, system, messages },
      { apiKey, locationId: location.id, source: 'followups' }
    )
    if (!res.ok) return { error: `model_http_${res.status}` }
    const text = (body?.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim()
    return { text }
  } catch (e) {
    return { error: `model_error:${e?.message || e}` }
  }
}

// INBOXFOLLOW.3 — `instruction` and `stamp` let the staff-thread nudge reuse
// this exact compose-and-send path: it passes its own instruction and stamp:
// false (it must not touch agent_followup_stage / agent_followup_sent_at, which
// belong to Mia's own ladder). Returns { sent: 'nudge' } or { skipped: reason }.
export async function sendNudge(db, conv, location, settings, facts, zone, { instruction = NUDGE_INSTRUCTION, stamp = true } = {}) {
  const skip = (reason) => { skipLog(conv.id, reason); return { skipped: reason } }
  const branding = await getLocationBranding(db, location.id)
  const composed = await composeAgentText({
    location, settings, historyRows: facts.rows, instruction, zone, channel: 'whatsapp',
    companyName: branding.companyName,
    knowledge: await loadAgentKnowledge(db, location.id),
    ...promptCapabilityFor(location, settings),
  })
  if (composed.error) return skip(`nudge_${composed.error}`)
  const text = composed.text

  if (!text || isSkipResponse(text)) {
    if (stamp) await stampStage(db, conv.id, 3, false) // nothing open — close the cycle quietly
    return skip('nothing_open')
  }
  const parsed = parseAgentResponse(text)
  if (parsed.handoff || !parsed.text) {
    if (stamp) await stampStage(db, conv.id, 3, false)
    return skip('nudge_not_sendable')
  }

  const { sendTextMessage } = await import('@/lib/whatsapp')
  const res = await sendTextMessage(conv.to, parsed.text, { locationId: conv.location_id })
  if (!res?.messageId) return skip('nudge_send_failed')
  await recordProactiveMessage(db, conv, { body: parsed.text, waMessageId: res.messageId, messageType: 'text' })
  if (stamp) await stampStage(db, conv.id, 1, true)
  return { sent: 'nudge' }
}

/**
 * Does this thread's studio hold the contact's WhatsApp marketing consent?
 * WAORGNUMBER.3 (R6) — consent is the THREAD'S STUDIO's, not the contact's
 * global flag: one number can serve two studios, and a STOP at one must not be
 * undone by a yes at the other. Row absent = no. A failed read is `{ error }`,
 * never "no": callers skip unstamped and the next tick retries.
 * Shared by the follow-up ladder, the staff-thread nudge and their template send.
 */
export async function readStudioMarketingConsent(db, { contact_id, location_id }) {
  const { data: prefs, error } = await db.from('contact_location_preferences')
    .select('whatsapp_marketing')
    .eq('contact_id', contact_id)
    .eq('location_id', location_id)
    .maybeSingle()
  if (error) return { error }
  // INBOXFOLLOW.3 — `refused` is an EXPLICIT false (an opt-out at this studio);
  // no row, or a row with no decision, is neither consented nor refused.
  return { consented: prefs?.whatsapp_marketing === true, refused: prefs?.whatsapp_marketing === false }
}

/**
 * Send one approved template to a thread (marketing template, so marketing
 * consent is re-checked here). INBOXFOLLOW.3 — split out of the ladder's
 * sendFollowupTemplate so the staff-thread nudge can name its own template.
 * `stamp: false` leaves Mia's ladder columns alone. Returns { sent: 'template' }
 * or { skipped: reason }.
 */
export async function sendApprovedTemplate(db, conv, { templateName, facts, stamp = true }) {
  const skip = (reason) => { skipLog(conv.id, reason); return { skipped: reason } }
  if (!templateName) return skip('no_template_configured')

  // Marketing template ⇒ marketing consent, exactly like a campaign. A failed
  // read is not "no" (the no-branch stamps the cycle closed): skip unstamped,
  // the next tick retries.
  const consent = await readStudioMarketingConsent(db, conv)
  if (consent.error) {
    logError('agent-followups', 'follow-up consent read failed; skipped this tick', { conversationId: conv.id, err: consent.error })
    return skip('consent_read_failed')
  }
  if (!consent.consented) {
    if (stamp) await stampStage(db, conv.id, 3, false)
    return skip('no_studio_whatsapp_consent')
  }

  const { data: rows } = await db.from('whatsapp_templates')
    .select('name, language, status, components, header_media_url, business_account_id')
    .eq('location_id', conv.location_id)
    .eq('name', templateName)
    .order('created_at', { ascending: false })
    .limit(1)
  const template = rows?.[0]
  if (!template || String(template.status || '').toUpperCase() !== 'APPROVED') {
    return skip('template_not_approved')
  }

  const { extractTemplateBody } = await import('@/lib/radar-outreach')
  const { sendTemplateMessage, headerComponentFor } = await import('@/lib/whatsapp')
  const { varCount } = extractTemplateBody(template.components)
  const values = [conv.firstName, deriveFollowupTopic(facts.agentTexts)]
  const components = buildFollowupComponents(varCount, values)
  const headerComponent = headerComponentFor(template.components, template.header_media_url)
  if (headerComponent) components.unshift(headerComponent)

  const res = await sendTemplateMessage(conv.to, template.name, template.language || 'en', components,
    { locationId: conv.location_id, ...(template.business_account_id && { businessAccountId: template.business_account_id }) })
  if (!res?.messageId) return skip('template_send_failed')
  await recordProactiveMessage(db, conv, {
    body: renderFollowupBody(template, values) || `[Template: ${template.name}]`,
    waMessageId: res.messageId,
    messageType: 'template',
    templateName: template.name,
  })
  if (stamp) await stampStage(db, conv.id, 2, true)
  return { sent: 'template' }
}

// The follow-up ladder's own template: the name comes from followups.template_name.
export async function sendFollowupTemplate(db, conv, settings, facts) {
  const followups = { ...FOLLOWUP_DEFAULTS, ...(settings?.followups || {}) }
  return sendApprovedTemplate(db, conv, { templateName: followups.template_name, facts })
}

// TZ.5 — every studio's zone, read ONCE per tick (getLocationZones). A failed
// read is a DB outage, never a silent Dublin: it answers null, and each
// location it covered is skipped this tick (the next tick reads again; the
// resolver never caches a failure).
export async function readTickZones(db, locations, runner) {
  try {
    return await getLocationZones(db, (locations || []).map((l) => l?.id))
  } catch (e) {
    if (!(e instanceof LocationZoneReadError)) throw e
    logError('agent-followups', 'location zones unreadable; their locations skipped this tick', {
      runner, locationIds: e.locationIds, err: e.cause || e,
    })
    return null
  }
}

// TZ.5 — the old global daytime gate is now the OR of every studio's own
// daytime: the tick is the cheap 'quiet_hours' no-op (which the heartbeat
// rollup and the settings card read) only when NO studio is in its day. For
// an all-Dublin estate that is exactly the old answer. An estate with no
// active location keeps the platform clock's answer.
function anyStudioInDaytime(nowMs, locations, zones) {
  const list = locations || []
  if (!list.length) return withinLocalDaytime(nowMs, PLATFORM_TZ)
  return list.some((l) => withinLocalDaytime(nowMs, zones.get(l?.id) ?? DEFAULT_TZ))
}

// MIAORG.1 — a studio's effective Mia settings for this tick: DEFAULTS <- its
// organisation's <- its own (resolveAgentSettingsForLocation, on the row the
// tick already read). enabled / test_mode / test_phones are studio-only, so an
// org layer with follow-ups or check-ins on can never start sends at a studio
// that is off: the runners' own gate below reads the studio's switches.
export async function tickSettings(db, location, orgCache) {
  const resolved = await resolveAgentSettingsForLocation(db, location, { orgCache })
  return resolved.ok ? resolved.settings : null
}

/**
 * One cron tick: for every location with follow-ups enabled, find
 * quiet open agent conversations and run the ladder. Never throws.
 */
export async function runAgentFollowups(db, { nowMs = Date.now() } = {}) {
  const results = { nudges: 0, templates: 0, skipped: 0 }

  // MIAORG.1 Task 6 — membership_source rides on the row (T6-D: the prompt's
  // capability), so no separate source read.
  const { data: locations } = await db.from('locations')
    .select('id, name, organization_id, membership_source, settings')
    .eq('active', true)
  const zones = await readTickZones(db, locations, 'followups')
  if (zones && !anyStudioInDaytime(nowMs, locations, zones)) return { ...results, reason: 'quiet_hours' }

  // MIAORG.1 — one org read per organisation per tick, shared by its studios.
  const orgCache = new Map()
  for (const location of locations || []) {
    const settings = await tickSettings(db, location, orgCache)
    if (!settings) continue
    const followups = { ...FOLLOWUP_DEFAULTS, ...(settings?.followups || {}) }
    if (!followups.enabled) continue
    // Follow-ups ride the agent: agent fully off ⇒ no proactive sends.
    if (!settings?.enabled && !settings?.test_mode) continue
    const zone = zones?.get(location.id)
    if (!zone) {
      console.warn('[radar-agent] followup-skip', JSON.stringify({ locationId: location.id, reason: 'zone_read_failed' }))
      continue
    }
    // MIA-REVIEW.3 — the operator's quiet_hours apply to Mia-initiated sends
    // too, not just replies. TZ.5 — the daytime band is THIS studio's.
    const window = proactiveWindowOpen(nowMs, settings, zone)
    if (!window.open) {
      console.warn('[radar-agent] followup-skip', JSON.stringify({ locationId: location.id, reason: window.reason }))
      continue
    }
    // MIAORG.1 Task 6 (T6-A) — decided once for this studio this tick: a
    // studio with nothing switched on cannot send (WAORGNUMBER.6).
    if (!(await studioOwnsWhatsAppNumber(db, location.id))) {
      console.warn('[radar-agent] followup-skip', JSON.stringify({ locationId: location.id, reason: 'no_number' }))
      continue
    }

    const sinceIso = new Date(nowMs - (TEMPLATE_MAX_H + 2) * H_MS).toISOString()
    // wa_status is the hard opt-out signal (whatsapp-consent.js) — there is
    // NO contacts.opted_out column. Selecting one here silently killed every
    // tick for 3 weeks: PostgREST 400s the embed, supabase-js returns
    // { data: null, error } without throwing, and the loop saw zero
    // candidates. Hence the loud error log below — a candidate-query failure
    // must never read as "nothing to do" again.
    const { data: convs, error: convsError } = await db.from('whatsapp_conversations')
      .select('id, contact_id, location_id, agent_active, agent_handed_off_at, resolved_at, agent_followup_stage, last_message_at, snoozed_until, contacts!contact_id(first_name, name, wa_phone, phone, wa_status)')
      .eq('location_id', location.id)
      .eq('agent_active', true)
      .is('agent_handed_off_at', null)
      // INBOX-REDESIGN.2.3 — a sticky operator pause (mig 435) gets no
      // proactive nudges either, same as a handed-off thread.
      .is('agent_paused_at', null)
      // INBOXFOLLOW.1 — a coach's thread stays theirs: no proactive nudge either.
      .is('staff_owned_since', null)
      .lt('agent_followup_stage', 2)
      .gte('last_message_at', sinceIso)
      .order('last_message_at', { ascending: false })
      .limit(100)
    if (convsError) {
      console.error('[radar-agent] followup candidate query failed:', convsError.message)
      continue
    }

    for (const c of convs || []) {
      try {
        // INBOXFOLLOW.2 — a coach snoozed this thread: no proactive message
        // while the snooze is active (done here, not in the query, to keep it simple).
        if (c.snoozed_until && new Date(c.snoozed_until).getTime() > nowMs) {
          results.skipped++; skipLog(c.id, 'snoozed'); continue
        }
        const contact = c.contacts || {}
        const to = contact.wa_phone || contact.phone
        if (!to || contact.wa_status === 'opted_out') { results.skipped++; continue }
        // Agent in test mode (not globally enabled): allowlist only.
        if (!settings?.enabled && settings?.test_mode &&
            !phoneMatchesAllowlist(to, settings?.test_phones)) {
          results.skipped++; continue
        }

        const facts = await lastInboundFacts(db, c.id)
        // CHECKINSTALL.1 — logged once, inside lastInboundFacts (logError).
        if (facts.readFailed) { results.skipped++; continue }
        const flags = await intentFlags(db, c.id, facts.lastInboundAtMs)
        // INBOXFOLLOW.3 — logged once, inside intentFlags; the next tick retries.
        if (flags.readFailed) { results.skipped++; continue }
        const decision = classifyFollowupCandidate({
          stage: c.agent_followup_stage,
          lastInboundAtMs: facts.lastInboundAtMs,
          agentSpokeAfterInbound: facts.agentSpokeAfterInbound,
          humanSpokeAfterInbound: facts.humanSpokeAfterInbound,
          sensitiveIntent: flags.sensitiveIntent,
          intentClosed: flags.intentClosed,
          nowMs,
          nudgeAfterHours: followups.nudge_after_hours,
        })
        if (!decision.action) { results.skipped++; continue }
        // resolved AFTER their last message ⇒ a human marked it handled.
        if (c.resolved_at && new Date(c.resolved_at).getTime() > facts.lastInboundAtMs) {
          results.skipped++; skipLog(c.id, 'human_resolved'); continue
        }

        if ((await sentTodayCount(db, location.id, nowMs)) >= followups.daily_cap) {
          skipLog(c.id, 'daily_cap'); break // cap is per location — stop this location
        }

        const conv = {
          id: c.id, contact_id: c.contact_id, location_id: c.location_id, to,
          firstName: (contact.first_name || String(contact.name || '').split(/\s+/)[0] || 'there').trim(),
        }
        const out = decision.action === 'nudge'
          ? await sendNudge(db, conv, location, settings, facts, zone)
          : await sendFollowupTemplate(db, conv, settings, facts)
        if (out?.sent === 'nudge') results.nudges++
        else if (out?.sent === 'template') results.templates++
        else results.skipped++
      } catch (e) {
        results.skipped++
        // A number refusal (the studio's number switched off mid-tick, or an
        // unreadable switch-on read above) is a recorded skip: it was refused
        // before any Meta call.
        if (isWhatsAppNumberMissing(e)) { skipLog(c.id, 'no_number'); continue }
        console.error('[radar-agent] followup error:', e?.message || e)
      }
    }
  }
  return results
}

// ── AGENT-CHECKIN.1 — post-first-class check-in ─────────────────────

function checkinInstruction(className) {
  return (
    '[STUDIO SYSTEM - not the customer] This customer attended their first ' +
    `${className} class earlier today. Send ONE short, warm check-in asking how it went, ` +
    'referencing the class by name. No selling in this message; just genuine interest. ' +
    `If the conversation already covered how it went, reply with exactly ${SKIP_PREFIX}.`
  )
}

// How many of today's check-in activity rows were actual SENDS. Moved to
// ./checkin-counts.js (CHECKINRISKS.1) so the settings card counts with the
// same rule; re-exported for existing callers.
export { countCheckinSends }

// MIA-REVIEW.3 — the daily cap must measure SENDS. contacts
// .first_class_checkin_at is the once-ever marker and stampCheckin stamps it
// for non-sends too ('skipped — already discussed', 'skipped — no marketing
// consent'), so counting stamps let a consent-poor day eat the cap and stop
// genuine check-ins early. The activities row carries the via label, so count
// those; if that read fails we fall back to the old stamp count (over-counting
// under-sends, which is the safe direction).
//
// Returns null when BOTH reads fail: the cap is unknown, and the caller skips
// the location this tick. Reading that as 0 let the tick send past the cap.
async function checkinsSentToday(db, locationId, nowMs) {
  const sends = await readCheckinSendsToday(db, locationId, nowMs)
  if (sends.count !== null) return sends.count
  const { count, error } = await db.from('contacts')
    .select('id', { count: 'exact', head: true })
    .eq('location_id', locationId)
    .gte('first_class_checkin_at', checkinDayStartIso(nowMs))
  if (error || typeof count !== 'number') {
    logError('agent-followups', 'checkin daily cap unreadable; location skipped this tick', {
      locationId, err: error || { message: 'no count returned' }, activitiesErr: sends.error,
    })
    return null
  }
  return count
}

// CHECKINRISKS.1 (C106 a) — the once-ever stamp is now a CLAIM taken before
// the send, not a bookkeeping write after it. It used to be a bare update
// after the send whose { error } nobody read: a failed stamp left the contact
// a candidate and every tick re-sent the check-in for up to 24 h. Per
// CLAUDE.md ("Removing a silent failure", case c) a claim taken BEFORE the
// send needs a lease something later re-opens, or a process kill turns a
// possible duplicate into a silent loss: reopenStaleCheckinClaims below.
//
// Conditional on the column still being NULL, so two overlapping ticks cannot
// both send. A claim that cannot be written sends nothing this tick: sending
// without a working stamp is what re-sent every 15 minutes.
async function claimCheckin(db, contactId) {
  const at = new Date().toISOString()
  const { data, error } = await db.from('contacts')
    .update({ first_class_checkin_at: at })
    .eq('id', contactId)
    .is('first_class_checkin_at', null)
    .select('id')
  if (error) {
    logError('agent-followups', 'checkin claim failed; nothing sent this tick', { contactId, err: error })
    return { ok: false, reason: 'claim_failed' }
  }
  if (!data?.length) return { ok: false, reason: 'claim_taken' }
  return { ok: true, at }
}

// Undo OUR claim after a send Meta did not accept, so the next tick retries.
// Pinned to the claim's own value, so it can never clear a later one. If this
// write fails, the lease re-opens the claim instead.
async function releaseCheckinClaim(db, contactId, claimAt) {
  const { error } = await db.from('contacts')
    .update({ first_class_checkin_at: null })
    .eq('id', contactId)
    .eq('first_class_checkin_at', claimAt)
  if (error) logError('agent-followups', 'checkin claim release failed; the lease re-opens it', { contactId, err: error })
}

// The outcome record: one agent_checkin activity per stamped outcome (a send
// or a deliberate skip). The stale-claim lease reads it as "this claim
// finished", and the daily cap and the settings card count sends from it
// (checkin-counts.js). A lost one is logged: if the thread row is lost too,
// the lease re-opens the contact and the check-in can go twice (a duplicate
// beats a lost message).
async function recordCheckinOutcome(db, contact, locationId, className, via) {
  const { error } = await db.from('activities').insert({
    contact_id: contact.id,
    location_id: locationId,
    type: 'agent_checkin',
    kind: 'event',
    subject: 'Mia checked in after their first class',
    note: `${className}${via ? ` (${via})` : ''}`,
  })
  if (error) logError('agent-followups', 'checkin outcome record failed', { contactId: contact.id, via, err: error })
}

// A deliberate skip ('already discussed', 'no marketing consent') is stamped
// once-ever too, through the same conditional claim; no message is involved.
async function stampCheckinSkip(db, contact, locationId, className, via) {
  const claim = await claimCheckin(db, contact.id)
  if (!claim.ok) return claim
  await recordCheckinOutcome(db, contact, locationId, className, via)
  return claim
}

/**
 * CHECKINRISKS.1 — the lease. Re-open (set back to NULL) every claim at this
 * location older than CHECKIN_CLAIM_LEASE_MS, still inside the check-in
 * window, with no recorded outcome: no agent_checkin activity for the contact
 * and no agent-sourced outbound message since the claim. That is a send that
 * died between claim and outcome. The candidate query then picks the contact
 * up again. A failed read of either record re-opens nothing this tick: unknown
 * is not "unsent", and a wrong re-open is a duplicate message.
 *
 * Accepted edge: a live Mia reply after the claim also counts as an outcome,
 * so a check-in lost to a process kill while Mia is already talking to the
 * customer is not retried.
 */
async function reopenStaleCheckinClaims(db, locationId, nowMs, bump) {
  const sinceIso = new Date(nowMs - CHECKIN_MAX_AGE_H * H_MS).toISOString()
  const staleBeforeMs = nowMs - CHECKIN_CLAIM_LEASE_MS
  // Stale is filtered in SQL, oldest first: filtering a .limit(50) of every
  // claim in the window let 50 fresh claims crowd a stale one out for good.
  const { data: claimed, error } = await db.from('contacts')
    .select('id, first_class_checkin_at')
    .eq('location_id', locationId)
    .in('pipeline_stage_slug', [...CHECKIN_STAGES])
    .gte('last_attended_at', sinceIso)
    .gte('first_class_checkin_at', sinceIso)
    .lte('first_class_checkin_at', new Date(staleBeforeMs).toISOString())
    .order('first_class_checkin_at', { ascending: true })
    .limit(50)
  if (error) {
    logError('agent-followups', 'checkin stale-claim scan failed', { locationId, err: error })
    bump('claim_reopen_read_failed')
    return
  }
  const stale = (claimed || []).filter((c) => {
    const t = Date.parse(c.first_class_checkin_at)
    return Number.isFinite(t) && t <= staleBeforeMs
  })
  if (!stale.length) return
  const ids = stale.map((c) => c.id)
  const earliest = new Date(Math.min(...stale.map((c) => Date.parse(c.first_class_checkin_at)))).toISOString()
  const [acts, msgs] = await Promise.all([
    db.from('activities').select('contact_id').eq('type', 'agent_checkin').in('contact_id', ids).limit(500),
    db.from('whatsapp_messages').select('contact_id, created_at')
      .in('contact_id', ids).eq('direction', 'outbound').eq('source', 'agent')
      .gte('created_at', earliest).limit(500),
  ])
  if (acts.error || msgs.error) {
    logError('agent-followups', 'checkin outcome read failed; no claim re-opened this tick', {
      locationId, err: acts.error || msgs.error,
    })
    bump('claim_reopen_read_failed')
    return
  }
  const recorded = new Set((acts.data || []).map((a) => a.contact_id))
  for (const c of stale) {
    if (recorded.has(c.id)) continue
    const claimMs = Date.parse(c.first_class_checkin_at)
    if ((msgs.data || []).some((m) => m.contact_id === c.id && Date.parse(m.created_at) >= claimMs)) continue
    const { data: reopened, error: reopenErr } = await db.from('contacts')
      .update({ first_class_checkin_at: null })
      .eq('id', c.id)
      .eq('first_class_checkin_at', c.first_class_checkin_at)
      .select('id')
    if (reopenErr) {
      logError('agent-followups', 'checkin stale-claim re-open failed', { contactId: c.id, err: reopenErr })
      continue
    }
    if (reopened?.length) {
      logWarn('agent-followups', 'checkin claim re-opened: no outcome recorded within the lease', { contactId: c.id, claimedAt: c.first_class_checkin_at })
      bump('claim_reopened')
    }
  }
}

/**
 * PIPEBUILD.6 — contacts a board's own follow-up already covers. An open deal
 * on an enabled offer board, sitting in a stage of this `role` that has a LIVE
 * pipeline_stage_followups row, is messaged by that follow-up; the first-class
 * check-in must not send a second message to the same person.
 * Returns { ok: false } on ANY read error: unknown is not "not covered".
 */
export async function contactsCoveredByBoardFollowup(db, { locationId, contactIds, role = 'first_class' }) {
  const ids = [...new Set((contactIds || []).filter(Boolean))]
  const covered = new Set()
  if (ids.length === 0) return { ok: true, ids: covered }
  const opts = { chunkSize: 200 }
  try {
    // A studio with no enabled offer board has nothing to cover: one read,
    // and the deals table is never touched.
    const pipelines = await selectAll((from, to) => db.from('pipelines')
      .select('id').eq('location_id', locationId).eq('enabled', true).eq('board_type', 'offer')
      .order('id').range(from, to))
    if (pipelines.length === 0) return { ok: true, ids: covered }
    const offerIds = pipelines.map((p) => p.id)
    const offerBoards = new Set(offerIds)

    const deals = await selectAllByKeys(ids, (chunk, from, to) => db.from('deals')
      .select('id, contact_id, pipeline_id, stage_id')
      .eq('status', 'open').eq('location_id', locationId).in('pipeline_id', offerIds).in('contact_id', chunk)
      .order('id').range(from, to), opts)
    const withBoard = deals.filter((d) => d.pipeline_id && d.stage_id && offerBoards.has(d.pipeline_id))
    if (withBoard.length === 0) return { ok: true, ids: covered }

    const stageIds = [...new Set(withBoard.filter((d) => offerBoards.has(d.pipeline_id)).map((d) => d.stage_id))]
    if (stageIds.length === 0) return { ok: true, ids: covered }
    const stages = await selectAllByKeys(stageIds, (chunk, from, to) => db.from('pipeline_stages')
      .select('id').in('id', chunk).eq('stage_role', role)
      .order('id').range(from, to), opts)
    const roleStages = stages.map((r) => r.id)
    if (roleStages.length === 0) return { ok: true, ids: covered }
    const followups = await selectAllByKeys(roleStages, (chunk, from, to) => db.from('pipeline_stage_followups')
      .select('id, stage_id').in('stage_id', chunk).eq('state', 'live')
      .order('id').range(from, to), opts)
    const liveStages = new Set(followups.map((f) => f.stage_id))
    const roleSet = new Set(roleStages)
    for (const d of withBoard) {
      if (offerBoards.has(d.pipeline_id) && roleSet.has(d.stage_id) && liveStages.has(d.stage_id)) covered.add(d.contact_id)
    }
    return { ok: true, ids: covered }
  } catch (err) {
    logError('agent-followups', 'board follow-up coverage read failed', { locationId, err })
    return { ok: false }
  }
}

/**
 * One cron tick of first-class check-ins (spec:
 * docs/AGENT_FIRST_CLASS_CHECKIN_SPEC.md). Case A (open 24h window —
 * they messaged us recently, usually because Mia booked the class) →
 * free-form composed check-in. Case B (no window — booked via the app
 * or front desk) → ONE approved marketing template, consent-gated.
 * Once ever per contact via contacts.first_class_checkin_at.
 */
export async function runFirstClassCheckins(db, { nowMs = Date.now() } = {}) {
  const results = { freeform: 0, templates: 0, skipped: 0, candidates: 0, reasons: {} }
  // Per-tick skip-reason tally — persisted on the cron heartbeat so the
  // settings card can answer "why didn't it send?" without server logs
  // (lesson from the sequence-engine incidents, CHANGELOG #289/#291).
  const bump = (reason) => { results.reasons[reason] = (results.reasons[reason] || 0) + 1 }

  const { data: locations } = await db.from('locations')
    .select('id, name, organization_id, membership_source, settings')
    .eq('active', true)
  const zones = await readTickZones(db, locations, 'checkins')
  if (zones && !anyStudioInDaytime(nowMs, locations, zones)) return { ...results, reason: 'quiet_hours' }

  const orgCache = new Map() // MIAORG.1 — one org read per organisation per tick
  for (const location of locations || []) {
    const settings = await tickSettings(db, location, orgCache)
    if (!settings) continue
    const checkin = { ...CHECKIN_DEFAULTS, ...(settings?.first_class_checkin || {}) }
    if (!checkin.enabled) continue
    if (!settings?.enabled && !settings?.test_mode) continue
    const zone = zones?.get(location.id)
    if (!zone) { bump('zone_read_failed'); continue }
    // MIA-REVIEW.3 — operator quiet_hours apply to check-ins too. TZ.5 — and
    // the daytime band is THIS studio's.
    const window = proactiveWindowOpen(nowMs, settings, zone)
    if (!window.open) { bump(window.reason); continue }
    // MIAORG.1 Task 6 (T6-A) — decided once for this studio this tick: a
    // studio with nothing switched on cannot send (WAORGNUMBER.6).
    if (!(await studioOwnsWhatsAppNumber(db, location.id))) { bump('no_number'); continue }

    // CHECKINRISKS.1 — the claim's lease: re-open claims that never recorded
    // an outcome, before the candidate query, so they are picked up this tick.
    await reopenStaleCheckinClaims(db, location.id, nowMs, bump)

    const sinceIso = new Date(nowMs - CHECKIN_MAX_AGE_H * H_MS).toISOString()
    // wa_status, NOT opted_out — same phantom-column trap as the followups
    // query above; a select error here must be loud, not an empty tick.
    const { data: contacts, error: contactsError } = await db.from('contacts')
      .select('id, first_name, name, wa_phone, phone, pipeline_stage_slug, last_attended_at, first_class_checkin_at, recent_bookings, wa_status')
      .eq('location_id', location.id)
      .in('pipeline_stage_slug', ['new_lead', 'first_class', 'second_class', 'trial_done'])
      .gte('last_attended_at', sinceIso)
      .is('first_class_checkin_at', null)
      .limit(50)
    if (contactsError) {
      console.error('[radar-agent] checkin candidate query failed:', contactsError.message)
      bump('candidate_query_failed')
      continue
    }
    // CHECKINSTALL.1 — how many the query handed us, so a day of 0 candidates
    // reads differently from a day of candidates all skipped.
    results.candidates += (contacts || []).length

    // PIPEBUILD.6 — a person a board's live first-class follow-up already
    // messages is not checked in on as well. An unreadable answer skips the
    // studio this tick rather than risk a double message.
    const coverage = await contactsCoveredByBoardFollowup(db, {
      locationId: location.id, contactIds: (contacts || []).map((c) => c.id), role: 'first_class',
    })
    if (!coverage.ok) {
      logError('agent-followups', 'checkin skipped for the studio: board follow-up coverage unreadable', { locationId: location.id })
      bump('board_followup_read_failed')
      continue
    }
    const candidates = (contacts || []).filter((c) => {
      if (!coverage.ids.has(c.id)) return true
      bump('board_followup'); results.skipped++
      return false
    })

    const branding = await getLocationBranding(db, location.id)
    const knowledge = await loadAgentKnowledge(db, location.id)
    const capability = promptCapabilityFor(location, settings) // T6-D

    for (const contact of candidates) {
      try {
        const decision = classifyCheckinCandidate({
          stage: contact.pipeline_stage_slug,
          lastAttendedAtMs: contact.last_attended_at ? new Date(contact.last_attended_at).getTime() : null,
          checkinSentAt: contact.first_class_checkin_at,
          nowMs,
          delayHours: checkin.delay_hours,
        })
        if (decision.action !== 'checkin') { bump(decision.reason || 'not_eligible'); results.skipped++; continue }

        const to = contact.wa_phone || contact.phone
        if (!to || contact.wa_status === 'opted_out') { bump('no_phone_or_opted_out'); results.skipped++; continue }
        if (!settings?.enabled && settings?.test_mode &&
            !phoneMatchesAllowlist(to, settings?.test_phones)) {
          bump('test_allowlist'); results.skipped++; continue
        }
        const sentToday = await checkinsSentToday(db, location.id, nowMs)
        if (sentToday === null) { bump('cap_read_failed'); break } // unknown is not 0: skip this location
        if (sentToday >= checkin.daily_cap) {
          console.warn('[radar-agent] checkin-skip', JSON.stringify({ locationId: location.id, reason: 'daily_cap' }))
          bump('daily_cap')
          break
        }

        const className = attendedClassName(
          contact.recent_bookings, new Date(contact.last_attended_at).getTime(),
        ) || 'first'
        const firstName = (contact.first_name || String(contact.name || '').split(/\s+/)[0] || 'there').trim()

        // Existing conversation? (Case A needs one with a live window.)
        // MIA-REVIEW.3 — the same guards the followup candidate query applies:
        // a sticky operator pause (mig 435 agent_paused_at) deliberately does
        // NOT stamp agent_handed_off_at, and shouldAgentReply's contract is
        // that a paused thread stays FULLY silent. Skipping only on
        // agent_handed_off_at let Mia send a proactive check-in into a thread
        // an operator had explicitly paused or switched off.
        const { data: convRows, error: convError } = await db.from('whatsapp_conversations')
          .select('id, contact_id, location_id, agent_active, agent_paused_at, agent_handed_off_at, staff_owned_since, snoozed_until')
          .eq('location_id', location.id)
          .eq('contact_id', contact.id)
          .order('last_message_at', { ascending: false })
          .limit(1)
        // CHECKINSTALL.1 — a failed read is not "no thread" (that path sends a
        // template into a thread we could not see). Skip unstamped; the next
        // tick retries.
        if (convError) {
          logError('agent-followups', 'checkin conversation read failed; skipped this tick', { contactId: contact.id, err: convError })
          bump('conversation_read_failed'); results.skipped++; continue
        }
        const existingConv = convRows?.[0] || null
        if (existingConv?.agent_handed_off_at) { bump('handed_off'); results.skipped++; continue }
        if (existingConv?.agent_paused_at) { bump('agent_paused'); results.skipped++; continue }
        if (existingConv?.staff_owned_since) { bump('staff_owned'); results.skipped++; continue } // INBOXFOLLOW.1
        // INBOXFOLLOW.2 — an active snooze is a coach's hold on the thread.
        if (existingConv?.snoozed_until && new Date(existingConv.snoozed_until).getTime() > nowMs) { bump('snoozed'); results.skipped++; continue }
        if (existingConv && existingConv.agent_active === false) { bump('agent_inactive'); results.skipped++; continue }
        let facts = { rows: [], lastInboundAtMs: null, humanSpokeAfterInbound: false, staffSpokeAfterInbound: false, readFailed: false }
        if (existingConv) facts = await lastInboundFacts(db, existingConv.id)
        // CHECKINSTALL.1 — a failed thread read is not "nobody spoke" (logged
        // inside lastInboundFacts). Skip unstamped; the next tick retries.
        if (facts.readFailed) { bump('thread_read_failed'); results.skipped++; continue }
        // CHECKINSTALL.2 (C98, Richard's call D1) — only a PERSON parks a
        // check-in. Every app-booked lead gets the automated
        // booking_class_confirmed_ template (source 'api', no sent_by); counting
        // that as "a human owns the thread" skipped every such first-timer
        // (9 between 24 Aug and 30 Sep). The follow-up ladder keeps
        // humanSpokeAfterInbound.
        if (facts.staffSpokeAfterInbound) { bump('human_active'); results.skipped++; continue }
        const windowOpen = facts.lastInboundAtMs && (nowMs - facts.lastInboundAtMs) < 23 * H_MS

        if (windowOpen) {
          // Case A — free-form, in Mia's voice, referencing the class.
          const composed = await composeAgentText({
            location, settings, historyRows: facts.rows,
            instruction: checkinInstruction(className),
            companyName: branding.companyName, knowledge, ...capability, zone, channel: 'whatsapp',
          })
          if (composed.error) {
            console.warn('[radar-agent] checkin-skip', JSON.stringify({ contactId: contact.id, reason: composed.error }))
            bump('compose_error'); results.skipped++; continue
          }
          if (isSkipResponse(composed.text)) {
            const stamp = await stampCheckinSkip(db, contact, location.id, className, 'skipped — already discussed')
            bump(stamp.ok ? 'already_discussed' : stamp.reason); results.skipped++; continue
          }
          const parsed = parseAgentResponse(composed.text)
          if (parsed.handoff || !parsed.text) { bump('compose_handoff'); results.skipped++; continue }
          // CHECKINRISKS.1 — claim, then send, then record the outcome.
          const claim = await claimCheckin(db, contact.id)
          if (!claim.ok) { bump(claim.reason); results.skipped++; continue }
          const { sendTextMessage } = await import('@/lib/whatsapp')
          // A throw is an unknown outcome (a timeout may have been delivered):
          // the claim stays and the lease re-opens it. A clean "no id" is a
          // refusal: release, so the next tick retries.
          let res
          try {
            res = await sendTextMessage(to, parsed.text, { locationId: location.id })
          } catch (e) {
            // A number refusal is refused before any Meta call: release and
            // record a skip. Anything else is unchanged: the claim stays for
            // the lease.
            if (!isWhatsAppNumberMissing(e)) throw e
            await releaseCheckinClaim(db, contact.id, claim.at)
            bump('no_number'); results.skipped++; continue
          }
          if (!res?.messageId) {
            await releaseCheckinClaim(db, contact.id, claim.at)
            bump('send_failed'); results.skipped++; continue
          }
          await recordProactiveMessage(db, { id: existingConv.id, contact_id: contact.id, location_id: location.id }, {
            body: parsed.text, waMessageId: res.messageId, messageType: 'text',
          })
          await recordCheckinOutcome(db, contact, location.id, className, 'in-window')
          results.freeform++
          continue
        }

        // Case B — template (marketing ⇒ marketing consent, like a campaign).
        if (!checkin.template_name) {
          console.warn('[radar-agent] checkin-skip', JSON.stringify({ contactId: contact.id, reason: 'no_template_configured' }))
          bump('no_template_configured'); results.skipped++; continue
        }
        // WAORGNUMBER.3 (R6) — this studio's WhatsApp consent; row absent = no.
        const { data: prefs, error: prefsError } = await db.from('contact_location_preferences')
          .select('whatsapp_marketing')
          .eq('contact_id', contact.id)
          .eq('location_id', location.id)
          .maybeSingle()
        // CHECKINSTALL.1 — a failed read is not "no consent": the branch below
        // STAMPS the contact once-ever, so a blip used to cost them the check-in
        // for good. Skip unstamped; the next tick retries.
        if (prefsError) {
          logError('agent-followups', 'checkin consent read failed; skipped this tick', { contactId: contact.id, err: prefsError })
          bump('consent_read_failed'); results.skipped++; continue
        }
        if (prefs?.whatsapp_marketing !== true) {
          const stamp = await stampCheckinSkip(db, contact, location.id, className, 'skipped — no marketing consent')
          bump(stamp.ok ? 'no_studio_whatsapp_consent' : stamp.reason); results.skipped++; continue
        }
        const { data: tRows, error: tError } = await db.from('whatsapp_templates')
          .select('name, language, status, components, header_media_url, business_account_id')
          .eq('location_id', location.id)
          .eq('name', checkin.template_name)
          .order('created_at', { ascending: false })
          .limit(1)
        // CHECKINSTALL.1 — a failed read is not "not approved". Skip unstamped.
        if (tError) {
          logError('agent-followups', 'checkin template read failed; skipped this tick', { locationId: location.id, err: tError })
          bump('template_read_failed'); results.skipped++; continue
        }
        const template = tRows?.[0]
        if (!template || String(template.status || '').toUpperCase() !== 'APPROVED') {
          console.warn('[radar-agent] checkin-skip', JSON.stringify({ contactId: contact.id, reason: 'template_not_approved' }))
          bump('template_not_approved'); results.skipped++; continue
        }
        const { extractTemplateBody } = await import('@/lib/radar-outreach')
        const { sendTemplateMessage, headerComponentFor, getOrCreateConversation } = await import('@/lib/whatsapp')
        const { varCount } = extractTemplateBody(template.components)
        const values = [firstName, className]
        const components = buildFollowupComponents(varCount, values)
        const headerComponent = headerComponentFor(template.components, template.header_media_url)
        if (headerComponent) components.unshift(headerComponent)
        // CHECKINRISKS.1 — claim, then send, then record the outcome (as Case A).
        const claim = await claimCheckin(db, contact.id)
        if (!claim.ok) { bump(claim.reason); results.skipped++; continue }
        let res
        try {
          res = await sendTemplateMessage(to, template.name, template.language || 'en', components,
            { locationId: location.id, ...(template.business_account_id && { businessAccountId: template.business_account_id }) })
        } catch (e) {
          if (!isWhatsAppNumberMissing(e)) throw e // as Case A
          await releaseCheckinClaim(db, contact.id, claim.at)
          bump('no_number'); results.skipped++; continue
        }
        if (!res?.messageId) {
          await releaseCheckinClaim(db, contact.id, claim.at)
          bump('send_failed'); results.skipped++; continue
        }
        const conversationId = existingConv?.id
          || await getOrCreateConversation(db, { id: contact.id, wa_phone: contact.wa_phone, phone: contact.phone, name: contact.name }, location.id)
        if (conversationId) {
          await recordProactiveMessage(db, { id: conversationId, contact_id: contact.id, location_id: location.id }, {
            body: renderFollowupBody(template, values) || `[Template: ${template.name}]`,
            waMessageId: res.messageId, messageType: 'template', templateName: template.name,
          })
        }
        await recordCheckinOutcome(db, contact, location.id, className, 'template')
        results.templates++
      } catch (e) {
        bump('error')
        results.skipped++
        console.error('[radar-agent] checkin error:', e?.message || e)
      }
    }
  }
  return results
}

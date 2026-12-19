// WhatsApp API helpers for mobile.
//
// List reads happen direct against Supabase (RLS enforces per-location
// scoping). The thread itself (getThread) and everything that talks to
// Meta — send, template, photo or PDF, block, react, card-set carousel,
// booking Flow — goes through the existing /api/whatsapp/* routes, which
// accept our mobile Bearer JWT (getCurrentUser) and own the 24-hour window
// check + Meta Graph API calls.
//
// One call puts bytes somewhere other than a route: sendAttachment uploads
// the picked file straight to the private whatsapp-media bucket, against a
// slot and token the sign route minted (the bucket has no client policy, so
// the token is the only way in). Who owns a thread is in ./inbox-assign.

import { supabase } from './supabase'
import { api } from './api'
import { mimeResolver, readPickedFiles, withTimeout } from './upload-slots'
import {
  WA_ATTACHMENT_EXT_MIME, WA_CAPTION_MAX, judgeWaAttachment, judgePickedWaAttachment,
} from './wa-attachment-rules'
import { ACTIVE_SET_LIMIT, ACTIVE_SET_OR, mergeActiveSet } from 'shared/inbox-active-set'
import { DEFAULT_FOLLOWUP_CFG } from 'shared/inbox-queues'
import { WHATSAPP_MEDIA_BUCKET } from 'shared/whatsapp-media'

// Every column the row, the queue rules (shared/inbox-queues) and the row text
// (shared/inbox-row-text) read, named: never `*`, never a `profiles` embed, never
// snoozed_by (the phone has no use for it). Both list reads share it.
export const LIST_SELECT = `
      id, location_id, contact_id, wa_phone, wa_profile_name, status,
      last_message_at, last_message_direction, last_message_preview,
      unread_count, window_expires_at, assigned_to, created_at,
      resolved_at, agent_handed_off_at, agent_active, is_blocked,
      customer_waiting_since, staff_owned_since, staff_waiting_since,
      staff_nudged_at, staff_nudge_outcome, handoff_requested_at,
      snoozed_until, snooze_note,
      contacts:contact_id (id, name, first_name, last_name, pipeline_stage_slug)
    `

// The newest 100 threads, plus (INBOXFOLLOW.4) every unresolved thread that
// needs someone, oldest first, so a long-waiting thread or a fired snooze
// reminder is never cut off by the "newest 100". The second read is the same
// filter the web list routes use (shared/inbox-active-set) and is best effort:
// if it fails the newest-100 list is shown, as before.
export async function listConversations(locationId) {
  let latest = supabase.from('whatsapp_conversations')
    .select(LIST_SELECT)
    .order('last_message_at', { ascending: false, nullsFirst: false })
    .limit(100)
  let active = supabase.from('whatsapp_conversations')
    .select(LIST_SELECT)
    .is('resolved_at', null)
    .or(ACTIVE_SET_OR)
    // Oldest first: the longest-waiting threads must never be the ones cut at the limit.
    .order('last_message_at', { ascending: true, nullsFirst: false })
    .limit(ACTIVE_SET_LIMIT)
  if (locationId) {
    latest = latest.eq('location_id', locationId)
    active = active.eq('location_id', locationId)
  }
  const [latestRes, activeRes] = await Promise.all([latest, active])
  if (latestRes.error) return { success: false, error: latestRes.error.message }
  if (activeRes.error) {
    console.warn('whatsapp list: active-set read failed, showing the newest 100', activeRes.error.message)
    return { success: true, data: latestRes.data }
  }
  if ((activeRes.data || []).length >= ACTIVE_SET_LIMIT) {
    console.warn(`whatsapp list: active set hit its limit of ${ACTIVE_SET_LIMIT}; the newest waiting threads beyond it are not listed (location ${locationId ?? 'all'})`)
  }
  return { success: true, data: mergeActiveSet(latestRes.data, activeRes.data) }
}

// INBOXFOLLOW.4 — the studio's follow-up config ({ quietHours, nudgeEnabled }),
// which the queue rules need to say when a quiet thread returns. The list is read
// direct from Supabase, so the config comes from its own route. Any failure, or
// an answer that is not the expected shape, is the shared default (the phone's
// behaviour before this existed): a list with the default cfg is still a list.
export async function getInboxConfig(locationId) {
  if (!locationId) return { ...DEFAULT_FOLLOWUP_CFG }
  const res = await api(`/api/whatsapp/inbox-config?location_id=${encodeURIComponent(locationId)}`, { locationId })
  const d = res?.success ? res.data : null
  if (!d || typeof d.quietHours !== 'number' || !Number.isFinite(d.quietHours)) return { ...DEFAULT_FOLLOWUP_CFG }
  return { quietHours: d.quietHours, nudgeEnabled: d.nudgeEnabled === true }
}

// INBOXFOLLOW.4 — snooze a thread, or clear the snooze ({ until: null }). `body`
// is snoozeBody(...) from ./inbox-followup. The route answers 409 when a customer
// message has landed since `seen_last_message_at`.
export function snoozeConversation(conversationId, body, locationId) {
  return api(`/api/whatsapp/conversations/${conversationId}/snooze`, {
    method: 'POST',
    locationId,
    body,
  })
}

// Conversation + newest messages + Flow availability in one call, via
// the web GET route (mirrors the Instagram thread pattern). Resets
// unread_count server-side, so there's no separate mark-read call — and
// it's the only source of `flow_available` (locations.settings stays
// server-side; mobile never reads it directly). Messages come back
// newest-N-reversed already (the route fixed the ascending+limit
// oldest-rows freeze — see the conversation [id] route).
export async function getThread(conversationId, locationId) {
  const res = await api(`/api/whatsapp/conversations/${conversationId}`, { locationId })
  if (!res.success) return { success: false, error: res.error || 'Failed to load conversation' }
  return {
    success: true,
    conversation: res.conversation,
    messages: res.messages || [],
    flowAvailable: Boolean(res.flow_available),
  }
}

export function isWindowOpen(conversation) {
  if (!conversation?.window_expires_at) return false
  return new Date(conversation.window_expires_at) > new Date()
}

export function sendText(conversationId, text, locationId) {
  return api(`/api/whatsapp/conversations/${conversationId}/send`, {
    method: 'POST',
    locationId,
    body: { type: 'text', text },
  })
}

// WATPLPICKER.1 — `payload` is buildTemplateSend(...).payload from
// shared/wa-template-send.js: the row's own language (not a hard-coded 'en',
// which Meta refuses for an en_US template) and one body parameter per {{n}}
// (Meta refuses a template sent without them). Sent exactly as built.
export function sendTemplate(conversationId, payload, locationId) {
  return api(`/api/whatsapp/conversations/${conversationId}/send`, {
    method: 'POST',
    locationId,
    body: payload,
  })
}

// ── MOBILE-INBOX.1 — a photo or a PDF ───────────────────────────────────────
//
// The web inbox's three steps (src/lib/wa-outbound-attachment.js), from the
// phone: the sign route judges the declared file and mints a slot under the
// CONVERSATION's studio; the bytes go straight to Storage (Vercel refuses a
// body over ~4.5 MB before a route runs); the send route re-judges what
// Storage holds, mints Meta's link itself and sends. JPEG or PNG up to 5 MB,
// PDF up to 16 MB, only while the 24-hour window is open.
//
// Three rules, the first two from ./upload-slots:
//   1. It never throws: every failure is an envelope, so the sheet's spinner
//      always clears.
//   2. Every step is time-boxed (withTimeout). A timer frees the screen; it
//      does not cancel the request.
//   3. It says what the customer got. Before the send request leaves, a
//      failure means nothing was sent, and the text says so. Once it has left,
//      only the route's own refusal means that. No answer at all (a dropped
//      connection, a timer, a 5xx page) is `unconfirmed: true`: the message may
//      be with the customer, so the text sends the person to the thread first
//      and never says "not sent".

/** The type of a picked file: the picker's own word, else the file name's. */
export const resolveWaAttachmentMime = mimeResolver(WA_ATTACHMENT_EXT_MIME, '')

// Staff-facing text. Plain words, no em-dashes (the server file's rule).
export const WA_ATTACH_TEXT = Object.freeze({
  noFile: 'Pick a photo or PDF to send.',
  unreadable: 'Could not read the file on this phone, so nothing was sent. Pick it again.',
  signFailed: 'Could not start the upload, so nothing was sent. Try again.',
  offline: 'Could not reach the server, so nothing was sent. Check your connection and try again.',
  uploadFailed: 'The file did not upload, so nothing was sent. Try again.',
  beforeSend: 'Something went wrong before the file was sent, so nothing was sent. Try again.',
  refused: 'The file was not sent. Try again.',
  unconfirmed: 'The file was uploaded, but the app did not hear back, so it may or may not have been sent. Check the conversation before sending it again.',
})

const NOTHING_SENT = 'Nothing was sent.'
const saysNothingSent = (text) => /nothing was sent|not sent/i.test(String(text || ''))

/**
 * The route's refusal, made to say plainly that the customer got nothing. A
 * sentence that already says so is left alone.
 */
export function nothingSentText(error, fallback = WA_ATTACH_TEXT.refused) {
  const text = String(error || '').trim()
  if (!text) return fallback
  return saysNothingSent(text) ? text : `${NOTHING_SENT} ${text}`
}

/**
 * Read the send route's answer. Success passes through unchanged (`warnings`
 * included: the customer has the file but a later write failed). A 4xx is the
 * route refusing, and nothing was sent. Anything else is not an answer about
 * the message: api() minted it (`transport`), or it is a 5xx that does not say
 * what happened to the send.
 */
export function readAttachmentSendAnswer(res) {
  if (res?.success === true) return res
  const status = Number(res?.status)
  const routeSpoke = !!res && res.transport !== true && typeof res.error === 'string' && res.error.trim() !== ''
  const refused = routeSpoke && ((status >= 400 && status < 500) || saysNothingSent(res.error))
  if (!refused) return { success: false, stage: 'send', unconfirmed: true, error: WA_ATTACH_TEXT.unconfirmed }
  return {
    success: false,
    stage: 'send',
    error: nothingSentText(res.error),
    ...(res.window_expired ? { window_expired: true } : {}),
  }
}

/**
 * Send a picked photo or PDF in a conversation: sign, upload, send.
 *
 * @param {string} conversationId
 * @param {{ file: { uri: string, name?: string, mimeType?: string|null, size?: number }, caption?: string,
 *           onStage?: (stage: 'preparing'|'uploading'|'sending') => void }} what
 *   `file` is a picker asset in the shape ./wa-attachment-rules pickedPhoto /
 *   pickedPdf make. `onStage` is told each step as it starts.
 * @param {string} [locationId] the conversation's studio (threadLocationId)
 * @returns {Promise<object>} sendText's envelope: `{ success: true, messageId,
 *   warnings? }`, or `{ success: false, error, stage, unconfirmed?, window_expired? }`.
 */
export async function sendAttachment(conversationId, { file, caption, onStage } = {}, locationId) {
  // A listener that throws must never fail a send, or be taken for one.
  const tell = (step) => { try { onStage?.(step) } catch { /* the listener's own problem */ } }
  let stage = 'check'
  try {
    if (!conversationId || !file?.uri) return { success: false, stage, error: WA_ATTACH_TEXT.noFile }

    // 1. The type (and the size, when the picker gave one), before the file is
    //    read: a HEIC or a 30 MB scan is refused in the server's words here.
    const givenName = String(file.name || '').trim()
    const mime = resolveWaAttachmentMime(givenName, file.mimeType)
    const early = judgePickedWaAttachment({ mime, size: file.size })
    if (!early.ok) return { success: false, stage, error: early.error }

    // 2. The bytes, as an ArrayBuffer: a Blob uploads ZERO bytes on React
    //    Native (./upload-bytes). The size judged and declared is the size read.
    stage = 'read'
    tell('preparing')
    const read = await withTimeout(
      readPickedFiles([{ uri: file.uri, name: givenName || 'file', mimeType: mime }], { label: 'file' }),
      'Reading the file',
    )
    if (!read.ok) return { success: false, stage, error: WA_ATTACH_TEXT.unreadable }
    const picked = read.files[0]
    const size = picked.bytes.byteLength
    const judged = judgeWaAttachment({ mime: picked.mime, size })
    if (!judged.ok) return { success: false, stage: 'check', error: judged.error }
    const fileName = (givenName || (judged.kind === 'document' ? 'document.pdf' : 'photo.jpg')).slice(0, 300)

    // 3. A slot under the conversation's studio. The route judges the file and
    //    the window again; its refusal is shown in its own words.
    stage = 'sign'
    const sign = await withTimeout(api(`/api/whatsapp/conversations/${conversationId}/attachments/sign`, {
      method: 'POST',
      locationId,
      body: { file_name: fileName, mime: judged.contentType, size },
    }), 'Preparing the upload')
    if (!sign?.success || !sign.data?.path || !sign.data?.token) {
      // The route's own words when it refused; never api()'s "HTTP 502".
      const routeSpoke = !!sign && sign.transport !== true && typeof sign.error === 'string'
        && sign.error.trim() !== '' && !/^HTTP \d+$/.test(sign.error)
      return {
        success: false,
        stage,
        error: routeSpoke ? sign.error : (sign?.transport ? WA_ATTACH_TEXT.offline : WA_ATTACH_TEXT.signFailed),
        ...(sign?.window_expired ? { window_expired: true } : {}),
      }
    }

    // 4. Phone to Storage. The stored type must be the one the slot was minted
    //    for, or the send route refuses it as a mismatch.
    stage = 'upload'
    tell('uploading')
    const uploaded = await withTimeout(
      supabase.storage
        .from(WHATSAPP_MEDIA_BUCKET)
        .uploadToSignedUrl(sign.data.path, sign.data.token, picked.bytes, { contentType: sign.data.content_type || judged.contentType }),
      'Uploading the file',
    )
    if (uploaded?.error) {
      const why = String(uploaded.error.message || '').trim()
      return { success: false, stage, error: why ? `${WA_ATTACH_TEXT.uploadFailed} (${why})` : WA_ATTACH_TEXT.uploadFailed }
    }

    // 5. The send. From here a failure is no longer "nothing was sent" unless
    //    the route says so.
    const body = { type: sign.data.kind || judged.kind, attachment_path: sign.data.path, file_name: fileName }
    const text = String(caption || '').trim().slice(0, WA_CAPTION_MAX)
    if (text) body.caption = text
    stage = 'send'
    tell('sending')
    const sent = await withTimeout(api(`/api/whatsapp/conversations/${conversationId}/send`, {
      method: 'POST',
      locationId,
      body,
    }), 'Sending the file')
    return readAttachmentSendAnswer(sent)
  } catch (err) {
    // A timer that ran out, or a throw nothing above expected.
    if (stage === 'send') return { success: false, stage, unconfirmed: true, error: WA_ATTACH_TEXT.unconfirmed }
    const timedOut = / timed out$/.test(String(err?.message || ''))
    return {
      success: false,
      stage,
      error: timedOut ? `${err.message}, so nothing was sent. Try again.` : WA_ATTACH_TEXT.beforeSend,
    }
  }
}

// WA-BLOCK — block/unblock the sender at Meta (Block API); the route
// mirrors the state locally (conversation.is_blocked + contacts.wa_status).
// The inbox spam/abuse action; protects the number's quality rating.
export function setBlocked(conversationId, blocked, locationId) {
  return api(`/api/whatsapp/conversations/${conversationId}/block`, {
    method: 'POST',
    locationId,
    body: { action: blocked ? 'block' : 'unblock' },
  })
}

// C6 — react to a customer message with an emoji via Meta. The route
// logs an outbound 'reaction' thread row (no optimistic rendering — the
// row shows on the next refresh), same semantics as the web inbox.
export function reactToInboundMessage(conversationId, waMessageId, emoji, locationId) {
  return api(`/api/whatsapp/conversations/${conversationId}/react`, {
    method: 'POST',
    locationId,
    body: { message_id: waMessageId, emoji },
  })
}

// C4 — operator-curated card sets (Settings → WhatsApp → Card sets),
// sendable as an in-session media carousel while the 24h window is open.
export async function listCardSets(locationId) {
  const res = await api(
    `/api/whatsapp/card-sets?location_id=${encodeURIComponent(locationId)}`,
    { locationId }
  )
  if (!res.success) return { success: false, error: res.error || 'Failed to load card sets' }
  return { success: true, data: res.sets || [] }
}

export function sendCardSet(conversationId, cardSetId, locationId) {
  return api(`/api/whatsapp/conversations/${conversationId}/send-carousel`, {
    method: 'POST',
    locationId,
    body: { card_set_id: cardSetId },
  })
}

// FLOW-SEND — drop the location's booking Flow ("Book your first visit")
// into an open conversation. Takes no body; the route requires a linked
// contact (the Flow books against it) and a configured Flow.
export function sendBookingFlow(conversationId, locationId) {
  return api(`/api/whatsapp/conversations/${conversationId}/send-flow`, {
    method: 'POST',
    locationId,
  })
}

// Resolve (or un-resolve) a conversation. Goes through the web PATCH
// route rather than a direct Supabase update because resolving a
// handed-off thread also RE-ARMS the agent server-side (AGENT-REARM.1)
// — that logic lives in the route, not in a trigger.
export function resolveConversation(conversationId, resolved, locationId) {
  return api(`/api/whatsapp/conversations/${conversationId}`, {
    method: 'PATCH',
    locationId,
    body: { resolved: !!resolved },
  })
}

// Rate one of Mia's replies (AGENT-QA.1). Upserts per (message, rater)
// server-side, so re-rating just overwrites.
export function rateAgentMessage({ messageId, rating, note, locationId }) {
  return api('/api/agent/feedback', {
    method: 'POST',
    locationId,
    body: {
      channel: 'whatsapp',
      message_id: messageId,
      rating,
      note: note || null,
    },
  })
}

// Needs-action badge count for the Messages tab (INBOX-EMAIL-M.1).
// Rides the same endpoint as the web sidebar badge (SIDEBAR-BADGES.2):
// conversations needing a human at the active location, via the shared
// needsAction predicate — so the phone badge and the web badge can never
// disagree. WhatsApp + Instagram only: email left this count in
// INBOX-SPLIT.1 when it became a ticket system, and tickets count
// themselves on their own surface. Returns { success, data: { count } }.
export function getNeedsActionCount(locationId) {
  return api('/api/whatsapp/unread-count', { locationId })
}

// Approved templates for the picker, read under RLS (wa_tmpl_select: the
// same mobile 'whatsapp' permission as the conversation list). The text lives
// in `components` (Meta's definition); there is no body_text/header_text
// column. Selecting them 400'd EVERY call from 2026-04-30 (3eeef77e) until
// WATPLPICKER.1, so the phone's picker never opened. check:select-columns now
// scans mobile/ and fails on that shape. header_media_url tells the picker
// whether the send route can attach a media header. Kept a literal so every
// version of the gate can read it.
export async function listTemplates(locationId) {
  let q = supabase.from('whatsapp_templates')
    .select('id, name, status, category, language, components, header_media_url, display_group')
    .eq('status', 'APPROVED')
    .order('name', { ascending: true })
  if (locationId) q = q.eq('location_id', locationId)
  const { data, error } = await q
  return error ? { success: false, error: error.message } : { success: true, data }
}

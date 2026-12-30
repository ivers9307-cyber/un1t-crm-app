// WhatsApp API helpers for mobile.
//
// List reads happen direct against Supabase (RLS enforces per-location
// scoping). The thread itself (getThread) and everything that talks to
// Meta — send, template, block, react, card-set carousel, booking Flow
// — goes through the existing /api/whatsapp/* routes, which accept our
// mobile Bearer JWT (getCurrentUser) and own the 24-hour window check +
// Meta Graph API calls.

import { supabase } from './supabase'
import { api } from './api'
import { ACTIVE_SET_LIMIT, ACTIVE_SET_OR, mergeActiveSet } from 'shared/inbox-active-set'
import { DEFAULT_FOLLOWUP_CFG } from 'shared/inbox-queues'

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

// MSGLIST.1 — who wrote the last message of the chats we wrote last in:
// { [conversation id]: 'You' | first name | 'Mia' | 'Studio' }. The phone may not
// read staff names, so the server answers. A failure is no names, never no list.
export async function getLastSenders(locationId) {
  if (!locationId) return {}
  const res = await api(`/api/whatsapp/last-senders?location_id=${encodeURIComponent(locationId)}`, { locationId })
  return res?.success && res.data ? res.data : {}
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

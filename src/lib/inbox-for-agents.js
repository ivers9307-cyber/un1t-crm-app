// MCPINBOX.1 — what an agent may READ of the inbox (WhatsApp and Instagram).
// Every query the staff MCP tools make on the message tables lives here, so
// there is one file to audit; the tool files in src/lib/agent-tools/ never
// name a `whatsapp_*` or `instagram_*` table (tests/agent-tools-guard.test.js).
//
// The fence, policed by tests/inbox-for-agents-guard.test.js:
//   - READ ONLY. No insert, update, upsert, delete or rpc, and no import of a
//     send helper or a thread-state patch. In particular a read here never
//     clears `unread_count` (the web thread route does, on GET).
//   - Conversations are read with `.eq('location_id', …)` in the same chain;
//     messages and Approvals requests only by `conversation_id` sets built
//     from those conversations (`whatsapp_messages.location_id` is nullable).
//   - Named columns. The linked contact is read only as the embed
//     `contacts!contact_id(id, name, first_name, wa_phone)`, as the web inbox
//     list reads it: the inbox permission shows the name there too.
//   - No address leaves unmasked: a phone becomes `•••• 4567`, a BSUID is
//     never returned (and never stripped to digits: it is not a phone), an
//     Instagram handle keeps two characters, `ig_user_id` is never selected.
//
// Queue membership and counts are shared/inbox-queues.js, the rules the inbox
// screen and the phone use. Never a second copy.

import {
  QUEUES, filterByQueue, queueCounts, sortNeedsReply, handledBy, waitSinceMs, returnReason,
  needsReply, needsFollowUp, windowState,
} from '@shared/inbox-queues'
import { ACTIVE_SET_LIMIT, ACTIVE_SET_OR, mergeActiveSet } from '@/lib/inbox-active-set'
import { readInboxFollowupConfig } from '@/lib/inbox-followup-config'
import { loadAssigneeNames } from '@/lib/inbox-assignment'
import { conversationAddress, isBsuid } from '@/lib/whatsapp-address'
import { isWhatsAppStaffAuthored } from '@/lib/whatsapp-staff-sources'
import { maskPhone } from '@/lib/audience-preview'
import { dayRangeMsIn } from '@/lib/location-time'
import { logError } from '@/lib/log'

// The tabs, and the two questions an agent may still ask on their own.
export const INBOX_QUEUES = Object.freeze([...QUEUES.map((q) => q.key), 'mia_help', 'pending_approval'])
export const INBOX_CHANNELS = Object.freeze(['whatsapp', 'instagram', 'all'])

export const LIST_CAP = 50
export const THREAD_PAGE = 50
export const CATCHUP_MAX_DAYS = 7
export const CATCHUP_THREADS = 60
export const CATCHUP_MESSAGES_PER_THREAD = 30
export const CATCHUP_TEXT_CHARS = 1000
export const CATCHUP_MESSAGES_READ = 1000
const CATCHUP_CONVERSATIONS_READ = 300
const LATEST = 50
const IN_CHUNK = 100
const FAR_FUTURE = '9999-12-31T00:00:00.000Z'

const QUEUE_COLS = 'id, location_id, contact_id, last_message_at, last_message_direction, last_message_preview, '
  + 'unread_count, assigned_to, agent_active, resolved_at, customer_waiting_since, staff_owned_since, '
  + 'staff_waiting_since, staff_nudged_at, staff_nudge_outcome, handoff_requested_at, snoozed_until, snooze_note'
const WA_COLS = `${QUEUE_COLS}, wa_phone, wa_bsuid, wa_profile_name, window_expires_at, agent_paused_at, is_blocked, `
  + 'contacts!contact_id(id, name, first_name, wa_phone)'
const IG_COLS = `${QUEUE_COLS}, ig_username, customer_name, contacts!contact_id(id, name, first_name)`
const WA_MSG_COLS = 'id, conversation_id, direction, message_type, body, transcript, template_name, status, '
  + 'sent_by, broadcast_id, source, sent_at, created_at'
const IG_MSG_COLS = 'id, conversation_id, direction, message_type, body, status, source, sent_at, created_at'

const DOTS = '•••'
const PEOPLE = new Set(['customer', 'mia', 'staff'])
const IG_PERSON_SOURCES = new Set(['operator', 'instagram_app'])

const wants = (channel, ch) => channel === 'all' || channel === ch
const iso = (ms) => (typeof ms === 'number' && Number.isFinite(ms) ? new Date(ms).toISOString() : null)
const tsOf = (v) => (v ? new Date(v).getTime() : 0)
const chunksOf = (ids) => {
  const out = []
  for (let i = 0; i < ids.length; i += IN_CHUNK) out.push(ids.slice(i, i + IN_CHUNK))
  return out
}

/** `aoife_fit` → `ao•••`. Never the whole handle. */
export function maskHandle(handle) {
  const s = String(handle ?? '').trim().replace(/^@/, '')
  if (!s) return null
  return `${s.slice(0, Math.min(2, s.length - 1))}${DOTS}`
}

// A WhatsApp profile name is whatever the person typed, and some type their
// number. A name that is mostly digits is treated as no name.
const looksLikeNumber = (s) => String(s).replace(/\D/g, '').length >= 7

function customerName(c, ch) {
  const contact = c.contacts || null
  const fallback = ch === 'wa' ? c.wa_profile_name : (c.customer_name && c.customer_name !== c.ig_username ? c.customer_name : null)
  const name = String(contact?.name || contact?.first_name || fallback || '').trim()
  return name && !looksLikeNumber(name) ? name : null
}

function addressFields(c, ch) {
  if (ch === 'ig') return { address: maskHandle(c.ig_username) }
  const addr = conversationAddress(c, c.contacts || null)
  if (!addr || isBsuid(addr)) return { address: null, number_hidden: true }
  return { address: maskPhone(addr) }
}

/** Who wrote a message row: customer, mia, staff, broadcast or automated. */
export function classifySender(ch, m) {
  if (m.direction === 'inbound') return 'customer'
  if (m.source === 'agent') return 'mia'
  if (ch === 'ig') return IG_PERSON_SOURCES.has(m.source) ? 'staff' : 'automated'
  if (m.broadcast_id) return 'broadcast'
  return isWhatsAppStaffAuthored(m) ? 'staff' : 'automated'
}

function shapeMessage(m, ch, staffNames, maxChars) {
  const from = classifySender(ch, m)
  const raw = (ch === 'wa' && !m.body && m.transcript) ? m.transcript : m.body
  let text = typeof raw === 'string' && raw.trim() ? raw : null
  const out = { at: m.sent_at || m.created_at, from, type: m.message_type || 'text' }
  if (from === 'staff' && m.sent_by && staffNames.get(m.sent_by)) out.staff_name = staffNames.get(m.sent_by)
  if (m.template_name) out.template = m.template_name
  if (ch === 'wa' && !m.body && m.transcript) out.transcript = true
  if (text && maxChars && text.length > maxChars) {
    text = `${text.slice(0, maxChars)}…`
    out.text_cut = true
  }
  out.text = text
  if (m.status === 'failed') out.failed = true
  return out
}

function shapeConversation(c, { nowMs, cfg, pendingKinds, assigneeNames }) {
  const ch = c._ch
  const queues = INBOX_QUEUES.filter((q) => q !== 'all' && filterByQueue([c], q, nowMs, cfg).length > 0)
  const waiting = needsReply(c, nowMs) || needsFollowUp(c, nowMs, cfg, ch)
  const out = {
    id: c.id,
    channel: ch === 'ig' ? 'instagram' : 'whatsapp',
    customer: customerName(c, ch),
    contact_id: c.contact_id || null,
    ...addressFields(c, ch),
    last_message_at: c.last_message_at || null,
    last_message_direction: c.last_message_direction || null,
    last_message_preview: c.last_message_preview || null,
    queues,
    handled_by: handledBy(c, ch),
    assigned_to: c.assigned_to ? (assigneeNames.get(c.assigned_to) || 'a staff member') : null,
    mia_asked_for_help_at: c.handoff_requested_at || null,
    waiting_since: waiting ? iso(waitSinceMs(c, nowMs, cfg, ch)) : null,
    back_because: waiting ? returnReason(c, nowMs, cfg, ch) : null,
    snoozed_until: c.snoozed_until || null,
    snooze_note: c.snoozed_until ? (c.snooze_note || null) : null,
    pending_approvals: pendingKinds.get(c.id) || [],
    unread_count: c.unread_count || 0,
    resolved: !!c.resolved_at,
    reply_window: ch === 'wa' ? windowState(c, nowMs, 'wa').kind : null,
  }
  if (ch === 'wa') out.blocked = !!c.is_blocked
  return out
}

// ── reads ───────────────────────────────────────────────────────────────────

const failed = (what, error) => new Error(`Failed to read ${what}: ${error?.message || error}`)

/** One channel's inbox list at a studio: the latest 50 merged with the active set. */
async function readChannelList(db, ch, locationId, partial) {
  const table = ch === 'wa' ? 'whatsapp_conversations' : 'instagram_conversations'
  const cols = ch === 'wa' ? WA_COLS : IG_COLS
  const [latest, active] = await Promise.all([
    db.from(table).select(cols).eq('location_id', locationId)
      .order('last_message_at', { ascending: false, nullsFirst: false }).limit(LATEST),
    db.from(table).select(cols).eq('location_id', locationId)
      .is('resolved_at', null).or(ACTIVE_SET_OR)
      .order('last_message_at', { ascending: true, nullsFirst: false }).limit(ACTIVE_SET_LIMIT),
  ])
  if (latest.error) throw failed('the conversations', latest.error)
  let rows = latest.data || []
  if (active.error) {
    logError('inbox-for-agents', 'active set read failed; serving the latest 50', { err: active.error, locationId, ch })
    partial.add('older_waiting_threads')
  } else {
    if ((active.data || []).length >= ACTIVE_SET_LIMIT) partial.add('older_waiting_threads')
    rows = mergeActiveSet(rows, active.data)
  }
  return rows.map((c) => ({ ...c, _ch: ch }))
}

async function readInboxRows(db, { locationId, channel, partial }) {
  const lists = await Promise.all([
    wants(channel, 'whatsapp') ? readChannelList(db, 'wa', locationId, partial) : [],
    wants(channel, 'instagram') ? readChannelList(db, 'ig', locationId, partial) : [],
  ])
  return lists.flat()
}

/** Pending Approvals kinds per conversation. Best effort: a failed read is logged and named in `partial`. */
async function readPendingKinds(db, locationId, conversationIds, partial) {
  const kinds = new Map()
  const results = await Promise.all(chunksOf(conversationIds).map((chunk) => db.from('agent_membership_requests')
    .select('conversation_id, kind')
    .eq('location_id', locationId)
    .eq('status', 'pending')
    .in('conversation_id', chunk)))
  for (const { data, error } of results) {
    if (error) {
      logError('inbox-for-agents', 'pending approvals read failed', { err: error, locationId })
      partial.add('pending_approvals')
      continue
    }
    for (const r of data || []) {
      const list = kinds.get(r.conversation_id) || []
      if (!list.includes(r.kind)) list.push(r.kind)
      kinds.set(r.conversation_id, list)
    }
  }
  return kinds
}

/** Stamp the route-style `pending_approval` flag the queue rules read. */
function flagPending(rows, kinds) {
  for (const c of rows) c.pending_approval = kinds.has(c.id)
}

async function headerContext(db, locationId, rows, partial) {
  const [pendingKinds, assigneeNames] = await Promise.all([
    readPendingKinds(db, locationId, rows.map((c) => c.id), partial),
    loadAssigneeNames(db, rows.map((c) => c.assigned_to)),
  ])
  flagPending(rows, pendingKinds)
  return { pendingKinds, assigneeNames }
}

/**
 * The inbox list at one studio, as the screen's queues see it.
 *
 * @param {object} db service-role client
 * @param {{ locationId: string, queue?: string, channel?: string, nowMs: number }} args
 */
export async function listInboxForAgent(db, { locationId, queue = 'all', channel = 'all', nowMs }) {
  const partial = new Set()
  const [rows, cfg] = await Promise.all([
    readInboxRows(db, { locationId, channel, partial }),
    readInboxFollowupConfig(db, locationId),
  ])
  const ctx = await headerContext(db, locationId, rows, partial)
  const counts = queueCounts(rows, nowMs, cfg, INBOX_QUEUES)
  const inQueue = filterByQueue(rows, queue, nowMs, cfg)
  const sorted = queue === 'needs_reply'
    ? sortNeedsReply(inQueue, nowMs, cfg)
    : [...inQueue].sort((a, b) => tsOf(b.last_message_at) - tsOf(a.last_message_at))
  return {
    counts,
    conversations: sorted.slice(0, LIST_CAP).map((c) => shapeConversation(c, { nowMs, cfg, ...ctx })),
    truncated: sorted.length > LIST_CAP,
    partial: [...partial],
  }
}

/** The thread with this id at this studio, on either channel, or null. */
async function findThread(db, locationId, conversationId) {
  const wa = await db.from('whatsapp_conversations').select(WA_COLS)
    .eq('location_id', locationId).eq('id', conversationId).maybeSingle()
  if (wa.error) throw failed('the conversation', wa.error)
  if (wa.data) return { ...wa.data, _ch: 'wa' }
  const ig = await db.from('instagram_conversations').select(IG_COLS)
    .eq('location_id', locationId).eq('id', conversationId).maybeSingle()
  if (ig.error) throw failed('the conversation', ig.error)
  return ig.data ? { ...ig.data, _ch: 'ig' } : null
}

const staffIdsOf = (messages) => messages.filter((m) => m.direction === 'outbound' && m.sent_by).map((m) => m.sent_by)

/**
 * One conversation and a page of its messages (newest page first, returned in
 * time order). Null when no thread with that id is at this studio. Reads
 * only: the unread count is left as it is.
 *
 * @param {{ locationId: string, conversationId: string, beforeIso?: string|null, nowMs: number }} args
 */
export async function readInboxThreadForAgent(db, { locationId, conversationId, beforeIso = null, nowMs }) {
  const thread = await findThread(db, locationId, conversationId)
  if (!thread) return null
  const partial = new Set()
  const ch = thread._ch
  const before = beforeIso || FAR_FUTURE
  const res = ch === 'wa'
    ? await db.from('whatsapp_messages').select(WA_MSG_COLS).in('conversation_id', [thread.id])
      .lt('created_at', before).order('created_at', { ascending: false }).limit(THREAD_PAGE + 1)
    : await db.from('instagram_messages').select(IG_MSG_COLS).in('conversation_id', [thread.id])
      .lt('created_at', before).order('created_at', { ascending: false }).limit(THREAD_PAGE + 1)
  if (res.error) throw failed('the messages', res.error)
  const rows = res.data || []
  const page = rows.slice(0, THREAD_PAGE).reverse()

  const [cfg, ctx, staffNames] = await Promise.all([
    readInboxFollowupConfig(db, locationId),
    headerContext(db, locationId, [thread], partial),
    loadAssigneeNames(db, staffIdsOf(page)),
  ])
  return {
    conversation: shapeConversation(thread, { nowMs, cfg, ...ctx }),
    messages: page.map((m) => shapeMessage(m, ch, staffNames, 0)),
    has_older: rows.length > THREAD_PAGE,
    older_before: rows.length > THREAD_PAGE ? page[0].created_at : null,
    partial: [...partial],
  }
}

/** The conversations of one channel that could hold a message in the period, and those messages. */
async function readChannelPeriod(db, ch, locationId, startIso, endIso, truncated) {
  const table = ch === 'wa' ? 'whatsapp_conversations' : 'instagram_conversations'
  const convs = await db.from(table).select(ch === 'wa' ? WA_COLS : IG_COLS)
    .eq('location_id', locationId)
    .gte('last_message_at', startIso)
    .order('last_message_at', { ascending: false })
    .limit(CATCHUP_CONVERSATIONS_READ)
  if (convs.error) throw failed('the conversations', convs.error)
  const threads = (convs.data || []).map((c) => ({ ...c, _ch: ch }))
  if (threads.length >= CATCHUP_CONVERSATIONS_READ) truncated.add('conversations')

  const messages = []
  for (const chunk of chunksOf(threads.map((c) => c.id))) {
    const room = CATCHUP_MESSAGES_READ - messages.length
    if (room <= 0) { truncated.add('messages'); break }
    const res = ch === 'wa'
      ? await db.from('whatsapp_messages').select(WA_MSG_COLS).in('conversation_id', chunk)
        .gte('created_at', startIso).lt('created_at', endIso).order('created_at', { ascending: false }).limit(room)
      : await db.from('instagram_messages').select(IG_MSG_COLS).in('conversation_id', chunk)
        .gte('created_at', startIso).lt('created_at', endIso).order('created_at', { ascending: false }).limit(room)
    if (res.error) throw failed('the messages', res.error)
    if ((res.data || []).length >= room) truncated.add('messages')
    messages.push(...(res.data || []))
  }
  return { threads, messages }
}

/**
 * A period's inbox traffic at one studio: every thread where a customer
 * wrote, or a person or Mia replied, between two studio calendar days, with
 * its messages in the period. A thread whose only traffic was a broadcast or
 * an automated send is left out.
 *
 * @param {{ locationId: string, start: string, end: string, channel?: string, nowMs: number, zone: string }} args
 */
export async function readInboxCatchupForAgent(db, { locationId, start, end, channel = 'all', nowMs, zone }) {
  const { startMs, endMs } = dayRangeMsIn(start, end, zone)
  const startIso = new Date(startMs).toISOString()
  const endIso = new Date(endMs).toISOString()
  const partial = new Set()
  const truncated = new Set()

  const [periods, listRows, cfg] = await Promise.all([
    Promise.all(['wa', 'ig'].filter((ch) => wants(channel, ch === 'wa' ? 'whatsapp' : 'instagram'))
      .map((ch) => readChannelPeriod(db, ch, locationId, startIso, endIso, truncated))),
    readInboxRows(db, { locationId, channel, partial }),
    readInboxFollowupConfig(db, locationId),
  ])

  const totals = { conversations: 0, customer_messages: 0, mia_replies: 0, staff_replies: 0, automated_messages: 0, mia_asked_for_help: 0 }
  const included = []
  for (const { threads, messages } of periods) {
    const byThread = new Map()
    for (const m of messages) {
      const list = byThread.get(m.conversation_id) || []
      list.push(m)
      byThread.set(m.conversation_id, list)
    }
    for (const thread of threads) {
      const rows = byThread.get(thread.id) || []
      const senders = rows.map((m) => classifySender(thread._ch, m))
      if (!senders.some((s) => PEOPLE.has(s))) continue
      totals.conversations += 1
      for (const s of senders) {
        if (s === 'customer') totals.customer_messages += 1
        else if (s === 'mia') totals.mia_replies += 1
        else if (s === 'staff') totals.staff_replies += 1
        else totals.automated_messages += 1
      }
      const asked = tsOf(thread.handoff_requested_at)
      if (asked >= startMs && asked < endMs) totals.mia_asked_for_help += 1
      included.push({ thread, rows }) // rows are newest first
    }
  }

  included.sort((a, b) => tsOf(b.rows[0].created_at) - tsOf(a.rows[0].created_at))
  if (included.length > CATCHUP_THREADS) truncated.add('conversations')
  const shown = included.slice(0, CATCHUP_THREADS)

  // The queue rules need the pending flag on the list rows too.
  const shownThreads = shown.map((s) => s.thread)
  const [ctx, listPending, staffNames] = await Promise.all([
    headerContext(db, locationId, shownThreads, partial),
    readPendingKinds(db, locationId, listRows.map((c) => c.id), partial),
    loadAssigneeNames(db, shown.flatMap((s) => staffIdsOf(s.rows.slice(0, CATCHUP_MESSAGES_PER_THREAD)))),
  ])
  flagPending(listRows, listPending)

  return {
    period: { start, end, zone },
    totals,
    queues_now: queueCounts(listRows, nowMs, cfg, INBOX_QUEUES),
    conversations: shown.map(({ thread, rows }) => {
      if (rows.length > CATCHUP_MESSAGES_PER_THREAD) truncated.add('messages_per_conversation')
      const page = rows.slice(0, CATCHUP_MESSAGES_PER_THREAD).reverse()
      const out = {
        ...shapeConversation(thread, { nowMs, cfg, ...ctx }),
        messages: page.map((m) => shapeMessage(m, thread._ch, staffNames, CATCHUP_TEXT_CHARS)),
      }
      if (rows.length > CATCHUP_MESSAGES_PER_THREAD) out.earlier_messages_not_shown = rows.length - CATCHUP_MESSAGES_PER_THREAD
      return out
    }),
    truncated: [...truncated],
    partial: [...partial],
  }
}

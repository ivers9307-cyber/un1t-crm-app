// MIARESULT.1: the requests asked for in this chat that the team has not
// decided yet, put in front of the model on every turn.
//
// A booking, cancellation or membership request the agent cannot finish is
// filed for the team (agent_membership_requests, status 'pending'). On the
// customer's next message nothing told the model that row existed: the only
// trace was a line in the history, and from that line she said "you're booked"
// when asked, or filed the same request again. This is the row itself, as a
// short list in the prompt's uncached suffix.
//
// Scope: the conversation. A row carries the thread it was asked in
// (conversation_id), whichever of a person's accounts or studios it was filed
// against, so the list is exactly what was asked for here and can show a
// reader nothing the thread does not already hold.
//
// Only fixed words and the class or event's own name and time are rendered.
// A customer's free text (details.reason, note, offer) never is: it would be
// a way to write into the prompt.
import { logWarn } from '@/lib/log'
import { DEFAULT_TZ } from '@/lib/location-time'
import { classDayMark, formatClassTime } from './dublin-format'

const LOG = '[agent][open-requests]'

/** The columns the read names. */
export const OPEN_REQUEST_COLUMNS = 'id, kind, details, created_at'
/** How many are listed; the newest first. */
export const OPEN_REQUESTS_MAX = 5
/** How far back a pending row still counts as asked for "here". */
export const OPEN_REQUESTS_WINDOW_MS = 14 * 24 * 3600 * 1000
const READ_LIMIT = 20
const NAME_MAX = 80

const KIND_WORDS = Object.freeze({
  class_booking: 'A class booking',
  class_cancellation: 'A class cancellation',
  event_booking: 'An event booking',
  event_cancellation: 'An event cancellation',
  event_move: 'A move to another event',
  cancellation: 'A membership cancellation',
  pause: 'A membership pause',
  membership_purchase: 'A membership purchase',
  refund_request: 'A refund',
})

/** What is said under the list. No long dashes: it is read by the model. */
export const OPEN_REQUESTS_RULE = 'None of these is confirmed. If the customer asks about one, say it is with the team and they will hear back; never say it is booked, cancelled, moved, paused or done. Do not ask for the same thing again with a tool. To change or withdraw one, hand off to the team.'

const HEADING = '## Asked for in this chat, still with the team'

// One line of plain text from a stored name: no line breaks, no markup that
// could start a new prompt section, capped.
function cleanName(v) {
  if (typeof v !== 'string') return null
  const s = v.replace(/[\r\n\t]+/g, ' ').replace(/[#`*_<>[\]{}|]/g, '').replace(/\s+/g, ' ').trim()
  return s ? s.slice(0, NAME_MAX) : null
}

const startMsOf = (details) => {
  const ms = Date.parse(typeof details?.starts_at === 'string' ? details.starts_at : '')
  return Number.isFinite(ms) ? ms : null
}

// A write-ahead row: the tool is carrying the action out right now (or a
// retry is). It is not waiting on a person, so it is not "with the team".
const isExecuting = (details) => details?.stage === 'executing' || details?.execution?.stage === 'executing'

/**
 * The lines to show for these rows, newest first, at most OPEN_REQUESTS_MAX.
 * Left out: a row the tool is still carrying out, a kind this file has no
 * words for, and a class that has already started (the team's alert covers
 * that one; there is nothing she can honestly promise about it). Pure.
 *
 * @returns {Array<{ id: string|null, kind: string, line: string }>}
 */
export function shapeOpenRequests(rows, { nowMs = Date.now(), zone = DEFAULT_TZ } = {}) {
  const list = (Array.isArray(rows) ? rows : [])
    .filter((r) => r && typeof r === 'object' && Object.hasOwn(KIND_WORDS, r.kind))
    .map((r) => ({ row: r, details: r.details && typeof r.details === 'object' ? r.details : {}, askedMs: Date.parse(r.created_at || '') }))
    .filter(({ details }) => !isExecuting(details))
    .filter(({ details }) => { const at = startMsOf(details); return at === null || at > nowMs })
    .sort((a, b) => (Number.isFinite(b.askedMs) ? b.askedMs : 0) - (Number.isFinite(a.askedMs) ? a.askedMs : 0))
    .slice(0, OPEN_REQUESTS_MAX)

  return list.map(({ row, details, askedMs }) => {
    const isMove = row.kind === 'class_booking' && details.move_from_booking_id != null
    const words = isMove ? 'A move to another class' : KIND_WORDS[row.kind]
    const name = cleanName(details.class_name) || cleanName(details.event_name)
    const startMs = startMsOf(details)
    const day = startMs === null ? null : classDayMark(startMs, nowMs, zone).day || null
    const when = startMs !== null
      ? `${formatClassTime(Math.floor(startMs / 1000), zone)}${day ? ` (${day})` : ''}`
      : cleanName(details.class_time) || cleanName(details.event_date)
    const what = [name, when].filter(Boolean).join(', ')
    const asked = Number.isFinite(askedMs) ? ` Asked ${formatClassTime(Math.floor(askedMs / 1000), zone)}.` : ''
    return { id: row.id || null, kind: row.kind, line: `- ${words}${what ? `: ${what}` : ''}.${asked}` }
  })
}

/** The prompt block for these lines, or null when there are none. Pure. */
export function openRequestsBlock(items) {
  const lines = (Array.isArray(items) ? items : []).map((i) => i?.line).filter((l) => typeof l === 'string' && l)
  return lines.length ? `${HEADING}\n${lines.join('\n')}\n${OPEN_REQUESTS_RULE}` : null
}

/**
 * Read this conversation's pending requests and render the block. Null when
 * there is no conversation, nothing is pending, or the read failed: a failed
 * read is logged and the turn goes on without the list, as every turn did
 * before this existed. Never throws.
 */
export async function openRequestsBlockFor(db, { conversationId, nowMs = Date.now(), zone = DEFAULT_TZ } = {}) {
  if (!conversationId) return null
  try {
    const { data, error } = await db.from('agent_membership_requests')
      .select(OPEN_REQUEST_COLUMNS)
      .eq('conversation_id', conversationId)
      .eq('status', 'pending')
      .gte('created_at', new Date(nowMs - OPEN_REQUESTS_WINDOW_MS).toISOString())
      .order('created_at', { ascending: false })
      .limit(READ_LIMIT)
    if (error) {
      logWarn(LOG, 'pending requests could not be read; the turn goes on without them', { conversationId, error: error.message })
      return null
    }
    return openRequestsBlock(shapeOpenRequests(data, { nowMs, zone }))
  } catch (e) {
    logWarn(LOG, 'pending requests read threw; the turn goes on without them', { conversationId, error: e?.message || String(e) })
    return null
  }
}

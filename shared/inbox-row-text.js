// INBOXFOLLOW.1/.4, MSGLIST.1 — the words of an inbox row and an open chat: the
// row's one label, its time and its last message; a chat's day lines and who
// sent what. The ONE copy: the web and the phone both render these, so the two
// cannot drift. Pure: the caller passes the clock (`nowMs`),
// the studio's follow-up config (`cfg`) and the studio's zone for clock times.
// Imported as '@shared/inbox-row-text' from src/ and 'shared/inbox-row-text'
// from mobile/. `tone` names the chip colour; each surface maps it to its own
// classes.

import {
  channelKeyOf, needsReply, needsMiaHelp, handledBy, hasPendingApproval, windowState, isSnoozed, returnReason,
} from './inbox-queues.js'
import { addDaysISO, dayStrIn, formatInZone, resolveZone } from './zoned-time.js'

const MIN_MS = 60_000
const HOUR_MS = 3600_000
const DAY_MS = 24 * HOUR_MS

// "2h 10m", "45m", "3 days": the two largest units, nothing under a minute.
export function durationLabel(ms) {
  const d = Math.max(0, ms)
  if (d >= DAY_MS) {
    const days = Math.floor(d / DAY_MS)
    return `${days} ${days === 1 ? 'day' : 'days'}`
  }
  if (d >= HOUR_MS) {
    const h = Math.floor(d / HOUR_MS)
    const m = Math.floor((d % HOUR_MS) / MIN_MS)
    return m ? `${h}h ${m}m` : `${h}h`
  }
  const m = Math.floor(d / MIN_MS)
  return m >= 1 ? `${m}m` : '<1m'
}

// "Fri 09:00" in the studio's zone.
export function dayTime(ms, zone) {
  const z = resolveZone(zone)
  return `${formatInZone(ms, z, { weekday: 'short' })} ${formatInZone(ms, z, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}`
}

// "Fri 27 Nov, 09:00" in the studio's zone: when a snooze ends, in a thread's
// snooze strip (web SnoozeControl and the phone's thread bar).
export function snoozeUntilLabel(iso, zone) {
  const z = resolveZone(zone)
  const ms = new Date(iso).getTime()
  return `${formatInZone(ms, z, { weekday: 'short' })} ${formatInZone(ms, z, { day: 'numeric', month: 'short' })}, ${formatInZone(ms, z, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}`
}

// "3h left to reply": how long WhatsApp still lets us type freely. Null once
// the window has closed, and for Instagram.
export function replyTimeLeft(conv, nowMs) {
  const state = windowState(conv, nowMs, channelKeyOf(conv))
  if (state?.kind !== 'open') return null
  const left = state.msLeft >= HOUR_MS ? `${Math.floor(state.msLeft / HOUR_MS)}h` : `${Math.max(1, Math.floor(state.msLeft / MIN_MS))}m`
  return `${left} left to reply`
}

// MSGLIST.1 — the ONE label a row carries, or null: the first of these that is
// true. The row always shows the last message as well.
export function rowLabel({ conv, nowMs, cfg, zone }) {
  if (!conv) return null
  if (hasPendingApproval(conv)) return { text: 'Request to approve', tone: 'plum' }
  if (conv.resolved_at) return null
  if (needsMiaHelp(conv, nowMs)) return { text: 'Mia needs help', tone: 'rose' }
  const note = (conv.snooze_note || '').trim()
  const withNote = (text) => (note ? `${text} · ${note}` : text)
  if (isSnoozed(conv, nowMs)) {
    return { text: withNote(`Snoozed until ${dayTime(new Date(conv.snoozed_until).getTime(), zone)}`), tone: 'neutral' }
  }
  if (needsReply(conv, nowMs)) {
    const left = replyTimeLeft(conv, nowMs)
    return left ? { text: left, tone: 'apricot' } : null
  }
  const reason = returnReason(conv, nowMs, cfg, channelKeyOf(conv))
  if (reason === 'snooze_ended') return { text: withNote('Snooze ended'), tone: 'apricot' }
  if (reason === 'no_reply_after_nudge') return { text: 'No reply after nudge', tone: 'neutral' }
  if (reason === 'gone_quiet') {
    return { text: `Quiet ${durationLabel(nowMs - new Date(conv.staff_waiting_since).getTime())}`, tone: 'neutral' }
  }
  if (conv.staff_waiting_since && (conv.staff_nudge_outcome === 'sent' || conv.staff_nudge_outcome === 'sending') && conv.staff_nudged_at) {
    return { text: `Mia nudged ${dayTime(new Date(conv.staff_nudged_at).getTime(), zone)}`, tone: 'neutral' }
  }
  return null
}

// When the last message was, on the studio's clock: "14:52" today, "Yesterday",
// else "26 Dec", with the year when it is not this one.
export function rowTimeLabel(iso, nowMs, zone) {
  const at = iso ? new Date(iso).getTime() : NaN
  if (!Number.isFinite(at)) return ''
  const z = resolveZone(zone)
  const day = dayStrIn(at, z)
  const today = dayStrIn(nowMs, z)
  if (day === today) return formatInZone(at, z, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  if (day === addDaysISO(today, -1)) return 'Yesterday'
  return formatInZone(at, z, { day: 'numeric', month: 'short', ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }) })
}

// Above the first message of each day in a chat: "Today", "Yesterday", "Tue 22 Dec".
export function chatDayLabel(iso, nowMs, zone) {
  const z = resolveZone(zone)
  const day = dayStrIn(new Date(iso), z)
  const today = dayStrIn(nowMs, z)
  if (day === today) return 'Today'
  if (day === addDaysISO(today, -1)) return 'Yesterday'
  return formatInZone(new Date(iso), z, { weekday: 'short', day: 'numeric', month: 'short', ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }) })
}

/**
 * MSGLIST.1 — a chat's items as they are drawn: a day line above the first item
 * of each day, and the sender's name only above the first of a run.
 * @param {{ key: string, kind: string, message?: object, ts?: string }[]} items  oldest first (mergeTimeline)
 * @returns the same items, each with `day` (or null), `first` (of a run by one
 *   person) and `sender` (or null)
 *   sender: { name, by: 'you' | 'colleague' | 'mia' | 'studio' }; null on the customer's
 */
export function chatItems(items, { nowMs, zone }) {
  const z = resolveZone(zone)
  let lastDay = null
  let lastSender = null
  return (items || []).map((item) => {
    const m = item.message
    const iso = m ? (m.sent_at || m.created_at) : item.ts
    const day = iso ? dayStrIn(new Date(iso), z) : lastDay
    const newDay = !!iso && day !== lastDay
    lastDay = day
    const sender = m ? senderOf(m) : null
    const key = m ? (sender ? `${sender.by}:${sender.name}` : 'customer') : null
    const first = newDay || key !== lastSender
    lastSender = key
    return { ...item, day: newDay ? chatDayLabel(iso, nowMs, z) : null, by: sender?.by ?? null, first, sender: first ? sender : null }
  })
}

/** Who on our side sent a message; null for the customer's. */
export function senderOf(m) {
  if (m.direction !== 'outbound') return null
  if (m.source === 'agent') return { name: 'Mia', by: 'mia' }
  if (m.sender_name === 'You') return { name: 'You', by: 'you' }
  if (m.sender_name) return { name: m.sender_name, by: 'colleague' }
  return { name: 'Studio', by: 'studio' }
}

// The row's second line: the last message, with who wrote it when it was us.
// `last_sender` comes from the server ('You', a first name, 'Mia' or 'Studio').
export function rowPreview(conv) {
  const text = (conv?.last_message_preview || '').trim() || 'No text'
  if (conv?.last_message_direction !== 'outbound') return text
  return conv.last_sender ? `${conv.last_sender}: ${text}` : text
}

// Under the customer's name in an open chat. `handled_by_name` is the server's
// first name for the person who has it (null when none is known).
export function handledLine(conv) {
  if (!conv) return ''
  if (conv.resolved_at) return 'Done'
  const state = handledBy(conv, channelKeyOf(conv))
  if (state === 'paused') return 'Mia is paused'
  if (state === 'unclaimed') return 'Not assigned'
  if (state === 'person') return `${conv.handled_by_name || 'A coach'} is handling this`
  return 'Mia is handling this'
}

// What stands in for the message box once WhatsApp's 24 hours are over.
export const CLOSED_CHAT_TITLE = 'Send a template to restart this chat'
export function closedChatText({ firstName, messages, nowMs }) {
  const again = 'When they reply, you can type freely again.'
  const last = [...(messages || [])].reverse().find((m) => m.direction === 'inbound')
  const at = last ? new Date(last.sent_at || last.created_at).getTime() : NaN
  if (!Number.isFinite(at)) return again
  const ago = durationLabel(nowMs - at)
  return `${firstName || 'They'} last wrote ${ago} ago. ${again}`
}

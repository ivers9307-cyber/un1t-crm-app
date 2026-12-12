// review-transcript.js — MIAREVIEW.1. What the nightly reviewer is shown.
//
// The reviewer used to get the last forty messages of a thread as
// "CUSTOMER: / MIA: / STAFF:" lines and nothing else. Four things were missing:
//
//   - WHEN. No line had a time, so "tomorrow" could not be checked and a
//     reply three days later read as the next line.
//   - WHO. Every outbound message that was not Mia's was "STAFF": a broadcast
//     to four hundred people, a class reminder and a coach's own reply all
//     looked like a person in the chat. And a notice the system sends in her
//     name after the team decides a request ("you're booked in") was "MIA",
//     so she was marked down for a confirmation she never wrote.
//   - WHAT SHE DID. Nothing said which tools a turn called or how they ended,
//     so "said done, tool said queued" could only be guessed.
//   - WHICH DAY. The forty messages reached back days, and each night
//     re-judged lines an earlier night had already judged.
//
// This module builds the text from two reads: the thread's messages and the
// day's rows from the decision log. All of it is pure.

import { formatClassTime } from './dublin-format'
import { DEFAULT_TZ } from '@/lib/location-time'
import { ACTION_OUTCOMES } from './action-status'
import { isHandoffCategory } from './handoff-category'

export const MAX_DAY_MESSAGES = 60
export const MAX_EARLIER_MESSAGES = 15
export const MAX_BODY_CHARS = 600
const MAX_TURN_TOOLS = 12

// A turn's replies are sent before its decision row is written. With the
// turn's measure (MIAMEASURE.1) the row says how long the turn ran; without
// it, the turn's deadline plus slack is the widest a turn can be.
const TURN_SPAN_FALLBACK_MS = 180_000
const TURN_SPAN_SLACK_MS = 5_000

// Tools whose input is the customer's own details. The trace says the tool
// ran; the reviewer has the conversation and needs nothing more.
const INPUT_HIDDEN_TOOLS = new Set(['save_lead_details', 'verify_identity'])

const MECHANICAL = /^[a-z0-9_]+$/

const ms = (iso) => {
  const t = Date.parse(iso)
  return Number.isFinite(t) ? t : null
}

/**
 * Did this decision row's turn call the model or send anything? A skip (she
 * was paused, a person owns the thread) writes a row with no meta and sends
 * nothing. Pure.
 */
export function isModelTurn(decision) {
  if (!decision || typeof decision !== 'object') return false
  if (decision.decision === 'reply') return true
  if (decision.meta && typeof decision.meta === 'object') return true
  // Rows from before the meta column: a free-text reason is a handoff she wrote.
  const reason = String(decision.reason || '').trim()
  return reason !== '' && !MECHANICAL.test(reason)
}

// The stretch of time a turn's own messages fall in: [from, to].
function turnSpan(decision) {
  const to = ms(decision.created_at)
  if (to == null) return null
  const ran = Number(decision?.meta?.measure?.ms)
  const span = Number.isFinite(ran) && ran > 0 ? ran + TURN_SPAN_SLACK_MS : TURN_SPAN_FALLBACK_MS
  return { from: to - span, to: to + TURN_SPAN_SLACK_MS }
}

/**
 * Who wrote a message, as the reviewer is told. Pure.
 *
 *   CUSTOMER   an inbound message
 *   MIA        an agent message that falls inside one of her turns
 *   AUTOMATIC  sent by the system with no model behind it: an agent message
 *              outside every turn (the notice after the team decides a
 *              request), a reminder, a greeting, a sequence step
 *   BROADCAST  one message sent to many people
 *   STAFF      a person at the studio
 *
 * @param {object} message a row of the channel's messages table
 * @param {{ channel?: string, spans?: Array<{from:number,to:number}> }} [ctx]
 */
export function senderLabel(message, { channel = 'whatsapp', spans = [] } = {}) {
  if (message?.direction === 'inbound') return 'CUSTOMER'
  if (message?.source === 'agent') {
    const at = ms(message.created_at)
    return at != null && spans.some((s) => at >= s.from && at <= s.to) ? 'MIA' : 'AUTOMATIC'
  }
  if (channel !== 'whatsapp') return 'STAFF' // Instagram: every other outbound message is a person's
  if (message?.broadcast_id) return 'BROADCAST'
  if (message?.sent_by) return 'STAFF'
  return 'AUTOMATIC'
}

function bodyOf(message) {
  const text = String(message?.body || '').trim() || String(message?.transcript || '').trim()
  if (text) return text.length > MAX_BODY_CHARS ? text.slice(0, MAX_BODY_CHARS) + '…' : text
  const type = String(message?.message_type || '').trim()
  // A picture, a voice note with no transcript, a sticker: say what it was.
  return type && type !== 'text' ? `[${type.slice(0, 20)}]` : ''
}

function toolText(tool) {
  const name = String(tool?.name || 'unknown').slice(0, 60)
  const input = typeof tool?.input === 'string' && tool.input !== '{}' && !INPUT_HIDDEN_TOOLS.has(name) ? ` ${tool.input}` : ''
  const outcome = ACTION_OUTCOMES.includes(tool?.outcome) ? ` -> ${tool.outcome}` : ''
  return `${name}${input}${outcome}`
}

/**
 * One decision row as the reviewer reads it: what the turn did and the tools
 * it called. Only fixed words, tool names, tool inputs as the trace kept them,
 * and a category from the fixed list: never the free-text reason. Pure.
 * @returns {{ label: 'TURN'|'SYSTEM', text: string }}
 */
export function turnLine(decision) {
  const reason = String(decision?.reason || '').trim()
  const code = MECHANICAL.test(reason) ? reason.slice(0, 40) : ''
  if (!isModelTurn(decision)) {
    return { label: 'SYSTEM', text: `Mia did not run for this message${code ? ` (${code})` : ''}.` }
  }
  const meta = decision.meta && typeof decision.meta === 'object' ? decision.meta : {}
  let did
  if (decision.decision === 'reply') did = 'replied'
  else if (code === 'no_reply') did = 'chose to send nothing (a closing message)'
  else if (isHandoffCategory(meta.handoff_category)) did = `handed off to the team (${meta.handoff_category})`
  else if (code) did = `sent no reply of her own (${code})`
  else did = 'handed off to the team'
  const tools = Array.isArray(meta.tools) ? meta.tools.slice(0, MAX_TURN_TOOLS).map(toolText) : []
  const dropped = Number(meta?.measure?.drafts_dropped) > 0 ? ' A first reply was held back for a newer message and never sent.' : ''
  // MIAVIEW.1 — the list was read for her before the turn's first model call.
  const inView = meta.bookings_in_view === true ? ' The member\'s upcoming bookings had been read and were in front of her from the start of this turn, so naming them needed no tool.' : ''
  return {
    label: 'TURN',
    text: `${did}. ${tools.length ? `Tools: ${tools.join('; ')}.` : 'No tool was called.'}${inView}${dropped}`,
  }
}

/**
 * The reviewer's transcript for one conversation and one day.
 *
 * @param {object} input
 * @param {Array<object>} input.messages the thread's messages, any order
 * @param {Array<object>} [input.decisions] the day's decision rows, any order
 * @param {string} input.startIso the day's first instant (inclusive)
 * @param {string} input.endIso the next day's first instant (exclusive)
 * @param {string} [input.zone] the studio's zone
 * @param {string} [input.channel] 'whatsapp' | 'instagram'
 * @returns {{ text: string, miaLines: number, turns: number }}
 *   miaLines + turns === 0 means there is nothing of hers to judge that day.
 */
export function buildReviewTranscript({ messages, decisions = [], startIso, endIso, zone = DEFAULT_TZ, channel = 'whatsapp' } = {}) {
  const start = ms(startIso)
  const end = ms(endIso)
  if (start == null || end == null) return { text: '', miaLines: 0, turns: 0 }
  const stamp = (at) => `[${formatClassTime(Math.floor(at / 1000), zone)}]`

  const rows = (decisions || []).filter((d) => ms(d?.created_at) != null)
  const spans = rows.filter(isModelTurn).map(turnSpan).filter(Boolean)

  const lines = []
  for (const m of messages || []) {
    const at = ms(m?.created_at)
    if (at == null || at >= end) continue
    const body = bodyOf(m)
    if (!body) continue
    lines.push({ at, order: 0, label: senderLabel(m, { channel, spans }), text: body })
  }
  const earlier = lines.filter((l) => l.at < start).sort((a, b) => a.at - b.at).slice(-MAX_EARLIER_MESSAGES)
  const dayMessages = lines.filter((l) => l.at >= start).sort((a, b) => a.at - b.at).slice(-MAX_DAY_MESSAGES)

  // The day's decision rows sit after the messages of their own instant: a
  // turn's row is written once its reply has gone.
  const dayTurns = rows
    .filter((d) => { const at = ms(d.created_at); return at >= start && at < end + TURN_SPAN_SLACK_MS })
    .map((d) => ({ at: ms(d.created_at), order: 1, ...turnLine(d) }))
  const day = [...dayMessages, ...dayTurns].sort((a, b) => a.at - b.at || a.order - b.order)

  const miaLines = dayMessages.filter((l) => l.label === 'MIA').length
  const turns = dayTurns.filter((l) => l.label === 'TURN').length
  const render = (l) => `${stamp(l.at)} ${l.label}: ${l.text}`
  const out = []
  if (earlier.length) {
    out.push('EARLIER (context only: never judge, quote or flag these lines)')
    out.push(...earlier.map(render))
    out.push('')
  }
  out.push('THE DAY UNDER REVIEW')
  out.push(...day.map(render))
  return { text: out.join('\n'), miaLines, turns }
}

// W19b — what the phone's three door tools say and offer: a walk-up paid by
// link, offering a waitlist place, and recording a raffle ticket sale. Pure: no
// React, no IO, no clock (a time is formatted through studio-zone.js, in the
// zone it is handed).
//
// NOTHING here decides whether an action is allowed, prices anything or counts
// a place. The staff web's routes do, and they are the ones called
// (mobile/lib/event-tools-api.js):
//   GET/POST /api/events/[id]/walk-up         manager+ holding Events at the event's studio
//   GET      /api/events/[id]/waitlist        the same
//   POST     /api/events/[id]/waitlist/offer  the same ({ row_id }: one person)
//   GET      /api/events/[id]/raffle          anyone holding Events at the event's studio
//   POST     /api/events/[id]/raffle/sales    the same
// What this module does is word the form, the confirm step and every answer.
// As in event-entries.js: an action worked only when the answer says
// `success: true`; a refusal shows the server's reason; a request that got no
// answer says so and never claims either outcome.
//
// Money: the phone works out no price. The walk-up's amount is the server's
// own label; a raffle sale's total is the one the server answers.

import { canManageEntries, refusalReason, listLoadError, waveText } from './event-entries'
import { studioDateLabel, studioTimeLabel } from './studio-zone'

const R = (kind, tone, title, detail = null) => ({ kind, tone, title, detail })
const clean = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null)
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`
const isEnvelope = (res) => !!res && typeof res === 'object'
const isServer = (res) => typeof res.status === 'number' && res.status >= 500
const isCode = (s) => /^[a-z0-9]+(_[a-z0-9]+)*$/.test(s)

export const NO_ANSWER = 'No answer'
/** The route is not on the server yet: the app updated before the server did. */
export const UPDATE_PENDING = 'Not available yet. Update pending.'
const SERVER_BUSY = 'The server could not take it just now. Try again.'

// api() answers `transport: true` with `status: 404` for a page that is not
// ours (an HTML 404): the route does not exist on this server yet. A 404 the
// route itself sent is JSON and carries no `transport`.
const routeMissing = (res) => isEnvelope(res) && res.transport === true && res.status === 404
const noAnswer = (res) => !isEnvelope(res) || (res.transport === true && res.status !== 404)
// A write the server answered 5xx with no `message` of its own: nothing says
// whether it landed, so it reads as no answer, never as a certain failure.
const unknownWrite = (res) => noAnswer(res) || (isServer(res) && !clean(res.message))

/** The server's own sentence for a refusal: `message`, else an `error` that is words, else the fallback. */
function said(res, fallback) {
  if (!isEnvelope(res)) return fallback
  if (res.status === 404 && res.transport !== true) return 'That event was not found. Go back and open it again.'
  return refusalReason(res, fallback)
}

// ════════════════════════════════════════════════════════════════════════════
// 1. Walk-up: take payment by link
// ════════════════════════════════════════════════════════════════════════════

/** Who is shown the walk-up tool: the manager roles (the route checks again, at the event's studio). */
export const canWalkUp = canManageEntries

export const WALK_UP_LINK_LABEL = 'Walk-up: take payment by link'
export const WALK_UP_PROMISE = 'This holds their place and creates a payment link. Nothing is charged until they pay. Nothing is sent to them now. When they pay, their ticket is emailed. If they never pay, any follow-up this studio sends for unfinished bookings applies.'
export const WALK_UP_SCAN_LINE = 'Ask them to scan this with their phone camera.'
export const WALK_UP_UNKNOWN = 'The entry may or may not have been created. Check Entries before trying again.'

/**
 * The door form's options, from GET /api/events/[id]/walk-up.
 * @returns {{ state: 'ok', eventName: string|null, times: Array<{ id: string, text: string }>, sizes: number[] }
 *   | { state: 'pending_update'|'failed', note: string }}
 */
export function walkUpForm(res) {
  if (routeMissing(res)) return { state: 'pending_update', note: UPDATE_PENDING }
  if (!isEnvelope(res) || res.success !== true || !isEnvelope(res.data)) {
    return { state: 'failed', note: noAnswer(res) || isServer(res) ? 'The form could not be loaded. Pull down to try again.' : said(res, 'The form could not be loaded.') }
  }
  const times = (Array.isArray(res.data.times) ? res.data.times : [])
    .filter((t) => t && t.id)
    .map((t) => ({ id: t.id, text: waveText(t) || 'Time' }))
  const sizes = (Array.isArray(res.data.party_sizes) ? res.data.party_sizes : []).filter((n) => Number.isInteger(n) && n > 0)
  return { state: 'ok', eventName: clean(res.data.event?.name), times, sizes: sizes.length > 0 ? sizes : [1] }
}

/** The time the form starts on: the only one when there is one, else none (the person chooses). */
export function walkUpDefaultTime(form) {
  return form?.state === 'ok' && form.times.length === 1 ? form.times[0].id : null
}

/**
 * A light check of what was typed, so an obvious slip is caught before the
 * confirm step. The server decides.
 * @returns {{ ok: true, input: { name: string, email: string, phone: string|null, partySize: number, waveId: string|null, timeText: string|null } }
 *   | { ok: false, error: string }}
 */
export function walkUpInput(form, { name, email, phone, partySize, waveId } = {}) {
  if (form?.state !== 'ok') return { ok: false, error: 'The form is not loaded yet.' }
  const n = clean(name)
  if (!n) return { ok: false, error: 'Type their name.' }
  const e = clean(email)
  if (!e || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return { ok: false, error: 'Type their email address. The payment receipt and ticket go there.' }
  const time = form.times.find((t) => t.id === waveId) || null
  if (form.times.length > 0 && !time) return { ok: false, error: 'Choose a time.' }
  if (!form.sizes.includes(partySize)) return { ok: false, error: 'Choose how many people.' }
  return { ok: true, input: { name: n, email: e, phone: clean(phone), partySize, waveId: time ? time.id : null, timeText: time ? time.text : null } }
}

/**
 * The confirm step. `over` is the server's own sentence after it answered
 * that the time is full: the button then says "Add anyway".
 */
export function walkUpConfirm(input, { over = null } = {}) {
  const name = clean(input?.name) || 'this person'
  const who = [name, plural(Number(input?.partySize) || 1, 'person', 'people'), clean(input?.timeText)].filter(Boolean).join(' · ')
  return {
    title: `Add ${name} as a walk-up?`,
    lines: [
      who,
      ...(clean(input?.email) ? [input.email.trim()] : []),
      WALK_UP_PROMISE,
      ...(clean(over) ? [over] : []),
    ],
    confirmLabel: clean(over) ? 'Add anyway' : 'Create payment link',
    backLabel: 'Back',
    destructive: false,
  }
}

const dataUrl = (v) => (typeof v === 'string' && /^data:image\/(png|svg\+xml)[;,]/.test(v) ? v : null)
const httpsUrl = (v) => (typeof v === 'string' && /^https:\/\/\S+$/.test(v.trim()) ? v.trim() : null)

export const WALK_UP_NOT_AS_ENTERED = 'This is not what you entered. To change it, cancel that entry in Entries first.'

/**
 * For a link that belongs to an entry made EARLIER (`duplicate: true`): what
 * that entry holds, and whether it is what was typed just now. A server from
 * before these fields answers neither line.
 * @param {object} data   the route's `data`
 * @param {object} [input]  walkUpInput()'s `input` (what the person typed)
 * @returns {{ existing: string|null, differs: string|null }}
 */
export function existingEntryLines(data, input = null) {
  const none = { existing: null, differs: null }
  if (!isEnvelope(data) || data.duplicate !== true) return none
  const size = data.party_size
  if (!Number.isInteger(size) || size < 1) return none
  const time = clean(data.time_label)
  const existing = `Existing entry: ${[plural(size, 'person', 'people'), time].filter(Boolean).join(' · ')}`
  if (!isEnvelope(input)) return { existing, differs: null }
  const sizeDiffers = Number.isInteger(input.partySize) && input.partySize !== size
  // The time is compared by id, and only when the server said which it is.
  const timeDiffers = 'wave_id' in data && (data.wave_id || null) !== (input.waveId || null)
  return { existing, differs: sizeDiffers || timeDiffers ? WALK_UP_NOT_AS_ENTERED : null }
}

/**
 * The answer to "Create payment link".
 *   created       → `result` is what the result screen shows
 *   over_capacity → nothing was made; `detail` is the server's sentence and the
 *                   confirm comes back with "Add anyway"
 *   unknown       → no answer: nothing is claimed either way
 * @returns {{ kind: string, tone: string, title: string, detail: string|null, result?: object }}
 */
export function walkUpOutcome(res, { name = null, input = null } = {}) {
  if (routeMissing(res)) return R('pending_update', 'warn', 'Not available yet', 'Update pending. Nobody was added.')
  if (unknownWrite(res)) return R('unknown', 'bad', NO_ANSWER, WALK_UP_UNKNOWN)
  if (res.success === true) {
    const data = isEnvelope(res.data) ? res.data : {}
    const payUrl = httpsUrl(data.pay_url)
    if (!payUrl || !clean(data.registration_id)) {
      return R('unknown', 'bad', 'No link came back', 'The entry may have been created without its link reaching this phone. Check Entries before trying again.')
    }
    return {
      ...R('created', 'ok', name ? `Payment link for ${name}` : 'Payment link ready', null),
      result: {
        registrationId: data.registration_id,
        payUrl,
        qr: dataUrl(data.qr_data_url),
        amount: clean(data.amount_label),
        holdNote: clean(data.hold_note),
        again: data.duplicate === true ? 'They already have an unpaid entry. This is its payment link. No second entry was added.' : null,
        ...existingEntryLines(data, input),
        over: data.over_capacity === true ? 'They were added over the limit for that time.' : null,
      },
    }
  }
  if (res.code === 'over_capacity') {
    return R('over_capacity', 'warn', 'That time is full', said(res, 'Adding them puts the event over its limit.'))
  }
  if (isServer(res)) return R('failed', 'bad', 'Could not add them', said(res, SERVER_BUSY))
  return R('refused', 'bad', 'Not added', said(res, 'They could not be added.'))
}

/** What the Share sheet carries: the link, with a line saying what it is. */
export function walkUpShareMessage(result, { eventName = null } = {}) {
  const what = clean(eventName) ? `Pay for your place at ${eventName.trim()}` : 'Pay for your place'
  return `${what}: ${result?.payUrl || ''}`.trim()
}

/**
 * "Check if paid": the entry's state, read again from GET /api/events/[id]/teams.
 * @param {object} res  what api() returned for the entries list
 * @param {string} registrationId
 */
export function walkUpPaidCheck(res, registrationId) {
  if (!isEnvelope(res) || res.success !== true || !Array.isArray(res.data)) {
    return R('unread', 'bad', 'Could not check', noAnswer(res) || isServer(res) ? 'Check the connection and try again.' : said(res, 'Try again.'))
  }
  const reg = res.data.find((r) => r && r.id === registrationId)
  if (!reg) return R('missing', 'warn', 'Not found in Entries', 'Open Entries to look for them.')
  if (reg.status === 'confirmed' || reg.status === 'placed') return R('paid', 'ok', 'Paid — they are on the list')
  if (reg.status === 'pending_payment') {
    return reg.lapsed === true
      ? R('lapsed', 'warn', 'Not paid', 'Their hold has run out, so the place is no longer kept for them.')
      : R('unpaid', 'warn', 'Not paid yet')
  }
  if (reg.status === 'cancelled') return R('cancelled', 'bad', 'This entry was cancelled')
  return R('unpaid', 'warn', 'Not paid yet')
}

// ════════════════════════════════════════════════════════════════════════════
// 2. Waitlist: offer a place to one person
// ════════════════════════════════════════════════════════════════════════════

export const WAITLIST_LINK_LABEL = 'Waitlist: offer a place'
export const WAITLIST_ALL_NOTE = 'To offer to everyone, use the web.'
export const WAITLIST_OFFER_UNKNOWN = 'The offer may or may not have been sent. Check the list before trying again.'

const ON_LIST = ['waiting', 'offered']

// viewerZone is the device's by default; a caller (a test) may name it, so the
// zone suffix a viewer elsewhere sees does not depend on the machine's clock.
function offeredWhen(iso, zone, viewerZone) {
  if (!iso) return null
  try {
    const day = studioDateLabel(iso, zone)
    const time = viewerZone ? studioTimeLabel(iso, zone, viewerZone) : studioTimeLabel(iso, zone)
    return [day || null, time || null].filter(Boolean).join(', ') || null
  } catch {
    return null
  }
}

function waitlistState(row, zone, viewerZone) {
  if (row.status === 'waiting') return { label: 'Waiting', tone: 'warn' }
  if (row.status === 'offered') {
    const when = offeredWhen(row.last_offered_at, zone, viewerZone)
    return { label: when ? `Offered ${when}` : 'Offered', tone: 'plain' }
  }
  if (row.status === 'claimed') return { label: 'Booked', tone: 'ok' }
  if (row.status === 'expired') return { label: 'Expired', tone: 'plain' }
  if (row.status === 'removed') return { label: 'Removed', tone: 'plain' }
  return { label: clean(String(row.status ?? '').replace(/_/g, ' ')) || 'Unknown', tone: 'plain' }
}

/**
 * The waitlist as the screen draws it AND keeps it, in the server's order. A
 * row carries a NAME ONLY: the route also returns an email and a phone, and
 * neither is copied here. The screen puts this function's answer in its state,
 * never the route's, so no address is held, shown or logged on the phone.
 * @param {object} res  what api() returned for GET /api/events/[id]/waitlist
 * @param {{ zone?: string, canManage?: boolean }} [opts]
 * @returns {{ state: 'failed', note: string } | { state: 'ok', waiting: number,
 *   rows: Array<{ id: string, position: number|null, name: string, party: string,
 *     state: { label: string, tone: string }, canOffer: boolean, offeredBefore: boolean }> }}
 */
export function waitlistView(res, { zone, viewerZone, canManage = false } = {}) {
  if (routeMissing(res)) return { state: 'failed', note: UPDATE_PENDING }
  if (!isEnvelope(res) || res.success !== true || !isEnvelope(res.data) || !Array.isArray(res.data.rows)) {
    return { state: 'failed', note: listLoadError(res, 'the waitlist') }
  }
  let position = 0
  const rows = res.data.rows.filter((r) => r && r.id).map((row) => {
    const onList = ON_LIST.includes(row.status)
    if (onList) position += 1
    const people = Number(row.headcount)
    return {
      id: row.id,
      position: onList ? position : null,
      name: clean(row.name) || 'No name given',
      party: plural(Number.isFinite(people) && people > 0 ? people : 1, 'person', 'people'),
      state: waitlistState(row, zone, viewerZone),
      canOffer: onList && canManage === true,
      offeredBefore: row.status === 'offered',
    }
  })
  return { state: 'ok', waiting: position, rows }
}

/**
 * The confirm step for one offer. What the route does (offerWaitlistRow): an
 * email with a link to the event's booking page and, where the studio has a
 * WhatsApp number and the person gave a phone, a WhatsApp message with the
 * same link; either is skipped by the person's own message settings. Nothing
 * holds the place and the waitlist names no time.
 */
export function offerConfirm(row) {
  const name = clean(row?.name) || 'this person'
  return {
    title: `Offer ${name} a place?`,
    lines: [
      [name, clean(row?.party)].filter(Boolean).join(' · '),
      'They are sent an email with a link to book, and a WhatsApp message too where the studio has WhatsApp and they gave a number. Their own message settings can stop either one.',
      'The place is not held for them: it goes to whoever books first.',
      'The waitlist does not record a time. The link opens the event page and they choose from the times with room.',
      ...(row?.offeredBefore ? ['They have been offered a place before. This sends it again.'] : []),
    ],
    confirmLabel: 'Send offer',
    backLabel: "Don't offer",
    destructive: false,
  }
}

/** The answer to one offer. */
export function offerOutcome(res, { name = null } = {}) {
  const who = name || 'them'
  if (routeMissing(res)) return R('pending_update', 'warn', 'Not available yet', 'Update pending. No offer was sent.')
  if (unknownWrite(res)) return R('unknown', 'bad', NO_ANSWER, WAITLIST_OFFER_UNKNOWN)
  if (res.success === true) {
    const data = isEnvelope(res.data) ? res.data : {}
    const email = data.email === 'sent'
    const whatsapp = data.whatsapp === 'sent'
    if (data.result === 'offered' && (email || whatsapp)) {
      const by = email && whatsapp ? 'by email and WhatsApp' : email ? 'by email' : 'by WhatsApp'
      return R('offered', 'ok', `Offer sent to ${who}`, `Sent ${by}. The place is not held: it goes to whoever books first.`)
    }
    if (data.result === 'failed') return R('not_delivered', 'bad', 'Offer not delivered', `The message to ${who} failed to send. Try again, or contact them yourself.`)
    if (data.result === 'not_sent') return R('not_sent', 'warn', 'No offer was sent', `Their message settings, or a missing address, stopped it. Contact ${who} yourself.`)
    // An answer this app does not know: say only what is certain.
    return R('unclear', 'warn', 'Offer recorded', 'The server did not say how it was sent. Check the list.')
  }
  if (isServer(res)) return R('failed', 'bad', 'Could not send the offer', said(res, SERVER_BUSY))
  return R('refused', 'bad', 'No offer sent', said(res, 'The offer could not be sent.'))
}

// ════════════════════════════════════════════════════════════════════════════
// 3. Raffle: record a ticket sale
// ════════════════════════════════════════════════════════════════════════════

export const RAFFLE_LINK_LABEL = 'Raffle: sell tickets'
export const RAFFLE_MAX_QUANTITY = 500 // the route's own limit
export const RAFFLE_METHODS = Object.freeze([{ id: 'cash', label: 'Cash' }, { id: 'card', label: 'Card' }])
export const RAFFLE_UNKNOWN = 'The sale may or may not have been recorded. Check Raffle on the web before selling again.'
/** On the confirm step itself a repeat is safe: the same sale is sent again, and the route records it once. */
/** The banner over the confirm step after no answer: the confirm itself says what to do next. */
export const RAFFLE_RETRY_NOTICE = Object.freeze({ kind: 'unknown', tone: 'bad', title: 'No answer', detail: null })
export const RAFFLE_UNKNOWN_RETRY = 'The sale may or may not have been recorded. Press Record sale again now: the same sale is never recorded twice. If you leave this screen, check Raffle on the web before selling again.'

/** Is there a raffle open for sales? From GET /api/events/[id]/raffle; false for anything else. */
export function raffleOpen(res) {
  return isEnvelope(res) && res.success === true && isEnvelope(res.data) && isEnvelope(res.data.raffle) && res.data.raffle.sales_open === true
}

/**
 * The raffle as the sale form needs it and keeps it. Only the raffle's own
 * name, prices and open state are read from the answer (the phone asks for the
 * route's `?summary=1`, which carries nothing else; an older server answers
 * the whole page state, and its sales, buyers, draws and totals are dropped
 * here). The screen puts this function's answer in its state, never the route's.
 * `formatMoney(cents, currency)` is the app's own display formatter.
 * @returns {{ state: 'failed'|'none'|'closed', note: string }
 *   | { state: 'ok', name: string, currency: string, priceLines: string[], presets: number[] }}
 */
export function raffleForm(res, formatMoney) {
  if (!isEnvelope(res) || res.success !== true || !isEnvelope(res.data)) {
    return { state: 'failed', note: listLoadError(res, 'the raffle') }
  }
  const raffle = res.data.raffle
  if (!isEnvelope(raffle)) return { state: 'none', note: 'This event has no raffle.' }
  if (raffle.sales_open !== true) return { state: 'closed', note: 'Raffle sales are closed.' }
  const currency = clean(raffle.currency) || 'EUR'
  const money = (cents) => (typeof formatMoney === 'function' ? formatMoney(cents, currency) : '')
  const options = (Array.isArray(raffle.ticket_options) ? raffle.ticket_options : [])
    .filter((o) => o && Number.isInteger(o.tickets) && o.tickets >= 2 && Number(o.price_cents) > 0)
    .sort((a, b) => a.tickets - b.tickets)
  const single = Number(raffle.ticket_price_cents)
  return {
    state: 'ok',
    name: clean(raffle.name) || 'Raffle',
    currency,
    // The event's price list, as the server holds it. The phone adds nothing up.
    priceLines: [
      ...(Number.isFinite(single) && single > 0 ? [`1 ticket: ${money(single)}`] : []),
      ...options.map((o) => `${o.tickets} tickets: ${money(o.price_cents)}`),
    ],
    presets: [...new Set([1, ...options.map((o) => o.tickets)])].filter((n) => n <= RAFFLE_MAX_QUANTITY),
  }
}

/** A quantity as a whole number inside the route's limits. */
export function clampQuantity(value) {
  const n = Math.floor(Number(value))
  if (!Number.isFinite(n) || n < 1) return 1
  return Math.min(RAFFLE_MAX_QUANTITY, n)
}

/**
 * The quantity field while it is being typed in: digits only, and it may be
 * EMPTY (so a person can clear it and type a new number). Nothing is clamped
 * here; that happens when the field is left and on Next.
 */
export function quantityTyping(text) {
  return String(text ?? '').replace(/[^0-9]/g, '').slice(0, 4)
}

/** The number the field holds, or null while it is empty. */
export function quantityOf(text) {
  const digits = quantityTyping(text)
  return digits === '' ? null : clampQuantity(digits)
}

/** The field when it is left: a typed number is held to 1..500; an empty field stays empty. */
export function quantityOnBlur(text) {
  const n = quantityOf(text)
  return n === null ? '' : String(n)
}

/** The field after the minus or plus button: an empty field counts from nothing. */
export function quantityStep(text, by) {
  return String(clampQuantity((quantityOf(text) ?? 0) + by))
}

export const RAFFLE_QUANTITY_EMPTY = 'Enter how many tickets.'

/** A light check of the sale form. `quantity` is the field's text or a number. The server decides. */
export function raffleInput({ quantity, name, email, method } = {}) {
  if (quantityTyping(quantity) === '') return { ok: false, error: RAFFLE_QUANTITY_EMPTY }
  const q = Number(quantityTyping(quantity))
  if (!Number.isInteger(q) || q < 1 || q > RAFFLE_MAX_QUANTITY) return { ok: false, error: `Choose between 1 and ${RAFFLE_MAX_QUANTITY} tickets.` }
  const n = clean(name)
  if (!n) return { ok: false, error: 'Type the buyer\'s name.' }
  const e = clean(email)
  if (!e || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return { ok: false, error: 'Type the buyer\'s email address. Their ticket numbers go there.' }
  const m = RAFFLE_METHODS.find((x) => x.id === method)
  if (!m) return { ok: false, error: 'Choose cash or card.' }
  return { ok: true, input: { quantity: q, name: n, email: e, method: m.id, methodLabel: m.label.toLowerCase() } }
}

/**
 * The request id a sale is sent under (the route records one sale per id).
 *   - The SAME sale (quantity, name, email and method unchanged) keeps its id,
 *     so Back then Next after a lost answer sends the same request again and
 *     the route answers the sale it already recorded.
 *   - Any change to one of the four is a different sale: a new id.
 *   - A recorded sale and "Sell more" start from nothing (pass `null`).
 * @param {{ key: string, id: string }|null} current  what the last Next made
 * @param {object} input  raffleInput()'s `input`
 * @param {() => string} [mint]
 * @returns {{ key: string, id: string }}
 */
export function saleRequest(current, input, mint = newRequestId) {
  const key = JSON.stringify([Number(input?.quantity) || 0, clean(input?.name) || '', (clean(input?.email) || '').toLowerCase(), clean(input?.method) || ''])
  if (current && current.key === key && clean(current.id)) return current
  return { key, id: mint() }
}

/** The confirm step. `retry` is true after a request that got no answer. */
export function raffleConfirm(input, { retry = false } = {}) {
  const n = Number(input?.quantity) || 0
  return {
    title: 'Record this raffle sale?',
    lines: [
      `This records a sale of ${plural(n, 'ticket', 'tickets')} to ${clean(input?.name) || 'the buyer'}, paid by ${clean(input?.methodLabel) || 'cash or card'}.`,
      'It does not charge anyone: take the money first.',
      'They are emailed their ticket numbers, where their email settings allow it.',
      'The total is the one the raffle\'s prices give for that many tickets. It is shown once the sale is recorded.',
      ...(retry ? [RAFFLE_UNKNOWN_RETRY] : []),
    ],
    confirmLabel: retry ? 'Record sale again' : 'Record sale',
    backLabel: 'Back',
    destructive: false,
  }
}

const ticketNumber = (n) => `#${String(Number(n)).padStart(3, '0')}`
const TICKET_LIST_MAX = 30

/** The numbers sold, as the web prints them: each one for a short run, the range for a long one. */
export function ticketNumbersText(first, last) {
  const a = Number(first)
  const b = Number(last)
  if (!Number.isInteger(a) || !Number.isInteger(b) || a < 1 || b < a) return null
  if (a === b) return ticketNumber(a)
  if (b - a + 1 > TICKET_LIST_MAX) return `${ticketNumber(a)} to ${ticketNumber(b)}`
  const out = []
  for (let n = a; n <= b; n += 1) out.push(ticketNumber(n))
  return out.join(', ')
}

const RAFFLE_EMAIL = {
  sent: 'Their ticket numbers were emailed to them.',
  suppressed: 'The email could not go to that address. Tell them their numbers.',
  failed: 'The email failed to send. Tell them their numbers.',
  skipped: 'No email was sent. Tell them their numbers.',
}

/**
 * The answer to "Record sale".
 *   sold    → `sale` is what the result screen shows (the server's numbers and total)
 *   unknown → no answer: nothing is claimed either way
 */
export function raffleOutcome(res, { formatMoney = null, currency = 'EUR' } = {}) {
  if (unknownWrite(res)) return R('unknown', 'bad', NO_ANSWER, RAFFLE_UNKNOWN)
  if (res.success === true) {
    const sale = isEnvelope(res.data) && isEnvelope(res.data.sale) ? res.data.sale : {}
    const numbers = ticketNumbersText(sale.first_ticket, sale.last_ticket)
    if (!numbers) return R('unclear', 'warn', 'Sale recorded', 'The ticket numbers did not come back. Find the sale in Raffle on the web.')
    const quantity = Number(sale.quantity)
    const total = typeof sale.total_cents === 'number' && Number.isFinite(sale.total_cents) && typeof formatMoney === 'function'
      ? formatMoney(sale.total_cents, currency)
      : null
    return {
      ...R('sold', 'ok', 'Sale recorded', null),
      sale: {
        numbers,
        buyer: clean(sale.buyer_name),
        tickets: Number.isInteger(quantity) && quantity > 0 ? plural(quantity, 'ticket', 'tickets') : null,
        total,
        deal: clean(sale.option_label),
        email: RAFFLE_EMAIL[sale.email_status] || 'The email may not have gone. Tell them their numbers.',
        emailed: sale.email_status === 'sent',
      },
    }
  }
  if (isServer(res)) return R('failed', 'bad', 'Sale not recorded', said(res, SERVER_BUSY))
  if (res.status === 403) return R('refused', 'bad', 'Sale not recorded', 'You cannot sell raffle tickets at this studio. It needs Events there.')
  // The raffle routes put their sentence in `error`, on a 404 too ("This event
  // has no raffle yet."): the route's own words are shown, whatever the status.
  const error = clean(res.error)
  const words = error && !isCode(error) && error !== 'Not found' ? error : null
  if (res.status === 404 && words) return R('refused', 'bad', 'Sale not recorded', words)
  return R('refused', 'bad', 'Sale not recorded', said(res, words || 'The sale could not be recorded.'))
}

/**
 * A v4-shaped id for one sale request: the raffle route's idempotency key
 * (`request_id`). The shape is what the route checks; the value carries no
 * authority, so Math.random is acceptable where the engine has no crypto.
 */
export function newRequestId(cryptoObj = globalThis.crypto, random = Math.random) {
  if (cryptoObj?.randomUUID) return cryptoObj.randomUUID()
  const bytes = new Uint8Array(16)
  if (cryptoObj?.getRandomValues) cryptoObj.getRandomValues(bytes)
  else for (let i = 0; i < 16; i += 1) bytes[i] = Math.floor(random() * 256)
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

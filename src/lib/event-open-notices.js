// OPENSOON.1 — "tell me when booking opens" for an event that is not open yet
// (mig 921, table event_open_notices).
//
// A person on the public event page, before its booking window opens, leaves
// an email address. When the window opens that address gets ONE email with a
// link to the event page. It is a notice they asked for, not marketing:
// nothing here creates a contact, writes a consent, or adds them to any list,
// and the row is never read by an audience. Only the address is kept: the
// form is public, so anything else typed into it could be sent to an address
// the typist does not own.
//
// It is its own table, not event_waitlist: the waitlist is "a place came
// free" (offered again every 24 h, claimed by a booking, counted on the staff
// panel, read by Mia and the stats), and none of that is true of these rows.
//
//   requestOpenNotice   the public form: one row per (event, email). Asking
//                       twice changes nothing; asking again after the notice
//                       went (the opening was moved on) waits again.
//   runOpenNotices      the round, run by the event-waitlist-offers cron every
//                       10 minutes after the offer round.
//   countOpenNotices    how many are waiting, for the staff and host panel.
//
// WHY IT CANNOT SEND TWICE. A row is claimed before its email goes: one UPDATE
// `status 'waiting' → 'sending'` filtered on `status = 'waiting'`, and only the
// run that gets the row back sends. Two runs at once cannot both win it.
//
// WHY IT DOES NOT SEND FOR A MOVED OR UNPUBLISHED EVENT. Each event is read
// again in the run, at most EVENT_FRESH_MS before any of its rows is claimed,
// and judged by the one booking-window rule (src/lib/event-booking-window.js):
// not published or not active, or its opening now later than this moment, and
// its rows stay waiting, untouched. A past or closed event's rows expire.
//
// WHY AN OUTAGE LOSES NOTHING. A send that failed is never the end of a row:
//   - the provider refused THIS address for good (Postmark 300 invalid, 406
//     inactive recipient): `skipped`, with the code in `outcome`;
//   - a transient failure (network, timeout, 429, 5xx): back to `waiting` with
//     `attempts` + 1 and `claimed_at` = when it failed, and it is not tried
//     again before min(2^attempts × 10 min, 6 h) has passed (retryDueAt);
//   - anything else is OUR fault (a sender signature, a token, a read that
//     threw): the row goes back exactly as it was, attempts untouched, and
//     the run stops for that event.
// A row stops being tried only when its event's verdict is `expire`.
//
// The one deliberate duplicate (CLAUDE.md: never trade a rare wrong value for
// a certain lost customer message): a run that dies between sending and
// stamping leaves the row `sending`; after STALE_CLAIM_MS the next run puts it
// back to waiting and it is sent again. A send that timed out here but reached
// the provider is the same case.
//
// RETENTION. An address is personal data: every row of an event is deleted 30
// days after the event's date, and an ended row (sent / skipped / expired) of
// an event with no date 30 days after it ended (purgeOpenNotices, each run).

import { sendTransactionalEmail, isTransientSendError } from './postmark'
import { resolveCustomerBaseUrl } from './tenant-host'
import { buildEventEmailShell, resolveEventBrand, escapeHtml } from './event-email'
import { resolveEventCommsLocation, pickAudienceVenueName } from './event-comms-location'
import { checkTransactionalConsent } from './transactional-consent'
import { findContactInOrg } from './race-contact-linking'
import { eventPublicUrl } from './event-share-links'
import { eventToday, eventDateLong, earliestLocalToday } from './event-day'
import { eventIsPublic } from './host-events'
import { bookingWindow } from './event-booking-window'
import { WAITLIST_EVENT_COLUMNS, normaliseWaitlistEmail, loadEventHasRoom } from './event-waitlist'
import { addDaysISO } from '@shared/zoned-time'
import { logError, logWarn } from './log'

/** At most this many emails per run; the rest go on the next tick (10 min). */
export const MAX_NOTICES_PER_RUN = 150
/** The step stops claiming rows this long after it began (the cron has 300 s for both rounds). */
export const RUN_DEADLINE_MS = 120_000
/** One send may take this long; past it the row is retried later. */
export const SEND_TIMEOUT_MS = 20_000
/** A claim older than this was left by a run that died: back to waiting. */
export const STALE_CLAIM_MS = 30 * 60_000
/** An event's row is read again when the run's copy is older than this. */
export const EVENT_FRESH_MS = 60_000
/** A failed send waits 2^attempts × this, up to RETRY_MAX_MS. */
export const RETRY_BASE_MS = 10 * 60_000
export const RETRY_MAX_MS = 6 * 3600_000
/** Rows go this many days after the event's date (or, with no date, after they ended). */
export const RETENTION_DAYS = 30
/** At most this many rows deleted per run. */
export const PURGE_PER_RUN = 500
/** Postmark's per-recipient refusals that no retry can change: invalid address, inactive recipient. */
export const PERMANENT_RECIPIENT_CODES = Object.freeze([300, 406])

const PAGE = 1000
const ID_CHUNK = 100
const TABLE_MISSING = new Set(['PGRST205', '42P01'])
const ENDED = ['sent', 'skipped', 'expired']

export const OPEN_NOTICE_ROW_COLUMNS = 'id, race_event_id, location_id, email, status, attempts, claimed_at, notified_at, created_at'

/**
 * When a row that failed before may be tried again, as UTC ms: never-tried is
 * due now (0). Pure.
 */
export function retryDueAt(row) {
  const attempts = Number(row?.attempts) || 0
  if (attempts <= 0) return 0
  const failedAt = Date.parse(row.claimed_at || '')
  if (!Number.isFinite(failedAt)) return 0
  return failedAt + Math.min(RETRY_BASE_MS * 2 ** Math.min(attempts, 20), RETRY_MAX_MS)
}

/**
 * What a send that threw means. Pure.
 *   permanent  the provider refused this address for good
 *   transient  retrying later can work (network, timeout, 429, 5xx)
 *   ours       anything else: our configuration or code, not the row's fault
 * @returns {'permanent'|'transient'|'ours'}
 */
export function classifySendError(err) {
  const code = typeof err?.errorCode === 'number' ? err.errorCode : null
  const status = typeof err?.httpStatus === 'number' ? err.httpStatus : null
  if (code != null && PERMANENT_RECIPIENT_CODES.includes(code)) return 'permanent'
  if (err?.timedOut) return 'transient'
  if (isTransientSendError({ ErrorCode: code ?? undefined, HttpStatus: status ?? undefined })) return 'transient'
  // No provider answer at all (fetch threw): the network, not us.
  if (code == null && status == null && (err?.name === 'AbortError' || err?.name === 'SyntaxError' || (err?.name === 'TypeError' && (err.cause || /fetch failed|network/i.test(err.message || ''))))) return 'transient'
  return 'ours'
}

/**
 * What the public form may be told about an event right now. Pure.
 * @returns {'ok'|'not_public'|'past'|'open'|'closed'}
 */
export function openNoticeEligibility(event, now = Date.now()) {
  if (!eventIsPublic(event)) return 'not_public'
  if (event.race_date && event.race_date < eventToday(event, now)) return 'past'
  const state = bookingWindow(event, { now }).state
  if (state === 'open') return 'open'
  if (state === 'closed') return 'closed'
  return 'ok'
}

/**
 * Ask to be told when booking opens. One row per (event, email): a row still
 * waiting (or being sent) is left exactly as it is, so a second ask is the
 * same answer and anyone typing this address changes nothing; a row whose
 * notice already went, was skipped or expired waits again.
 *
 * Writes event_open_notices only: no contact, no consent, no email.
 *
 * @param {object} db  service-role client
 * @param {{ race: { id: string, location_id: string }, email: string }} args
 * @returns {Promise<{ row: { id: string }, created: boolean, again: boolean } | { error: string }>}
 */
export async function requestOpenNotice(db, { race, email }) {
  const cleanEmail = normaliseWaitlistEmail(email)
  if (!race?.id || !race.location_id || !cleanEmail) return { error: 'invalid' }

  const readExisting = () => db
    .from('event_open_notices')
    .select('id, status')
    .eq('race_event_id', race.id)
    .eq('email', cleanEmail)
    .maybeSingle()

  let { data: existing, error: readErr } = await readExisting()
  if (readErr) {
    logError('event-open-notices', 'notice read failed', { err: readErr, raceId: race.id })
    return { error: 'load_failed' }
  }

  if (!existing) {
    const { data, error } = await db
      .from('event_open_notices')
      .insert({ race_event_id: race.id, location_id: race.location_id, email: cleanEmail })
      .select('id')
      .single()
    if (!error) return { row: data, created: true, again: false }
    if (error.code !== '23505') {
      logError('event-open-notices', 'notice insert failed', { err: error, raceId: race.id })
      return { error: 'write_failed' }
    }
    // A double submit raced us to the unique key: it is the existing row.
    ;({ data: existing, error: readErr } = await readExisting())
    if (readErr || !existing) {
      logError('event-open-notices', 'notice re-read after 23505 failed', { err: readErr, raceId: race.id })
      return { error: 'write_failed' }
    }
  }

  if (existing.status === 'waiting' || existing.status === 'sending') {
    return { row: { id: existing.id }, created: false, again: false }
  }
  // The notice went (or could not): the opening has since been moved on, and
  // they are asking again. Only a row that is still in that ended state.
  const { error } = await db
    .from('event_open_notices')
    .update({ status: 'waiting', attempts: 0, claimed_at: null, notified_at: null, outcome: null })
    .eq('id', existing.id)
    .eq('status', existing.status)
  if (error) {
    logError('event-open-notices', 'notice reset failed', { err: error, noticeId: existing.id })
    return { error: 'write_failed' }
  }
  return { row: { id: existing.id }, created: false, again: true }
}

/**
 * How many people are waiting to be told this event's booking has opened.
 * Staff and host data. null when it could not be read (the panel then shows
 * nothing, never a zero).
 * @returns {Promise<number|null>}
 */
export async function countOpenNotices(db, race) {
  try {
    const { count, error } = await db
      .from('event_open_notices')
      .select('id', { count: 'exact', head: true })
      .eq('race_event_id', race.id)
      .eq('location_id', race.location_id)
      .in('status', ['waiting', 'sending'])
    if (error) {
      logWarn('event-open-notices', 'waiting count unreadable', { err: error, raceId: race.id })
      return null
    }
    return Number.isFinite(count) ? count : null
  } catch (e) {
    logWarn('event-open-notices', 'waiting count threw', { err: e, raceId: race?.id })
    return null
  }
}

/**
 * The "booking is open" email. FIXED transactional copy, as the waitlist's
 * "you're on the list" receipt is: a short notice the person asked for, not a
 * message an operator writes. The event's header styling still applies. The
 * link is written out as text too, so it survives a plain-text reading.
 *
 * It carries NOTHING a visitor typed: the form is public, so a name typed
 * into it could be sent to an address its typist does not own.
 * @param {{ eventName: string, dateLabel?: string, locationName?: string, eventUrl: string, brand?: string }} ctx
 */
export function buildOpenNoticeEmail(ctx, race = {}) {
  const href = escapeHtml(ctx.eventUrl || '')
  const row = (label, value) => `<tr><td style="padding:8px 0;color:#666;width:120px">${label}</td><td style="padding:8px 0;font-weight:600">${escapeHtml(value)}</td></tr>`
  const infoRows = [
    `    ${row('Event', ctx.eventName)}`,
    ctx.dateLabel ? `    ${row('Date', ctx.dateLabel)}` : '',
    ctx.locationName ? `    ${row('Where', ctx.locationName)}` : '',
  ].filter(Boolean).join('\n')
  const subject = `Booking is open for ${ctx.eventName}`
  const htmlBody = buildEventEmailShell({
    heading: 'Booking is open.',
    introHtml: `You asked us to tell you when booking opened for <strong>${escapeHtml(ctx.eventName)}</strong>. It is open now.`,
    accentHex: race.accent_hex ?? null,
    headerImageUrl: race.hero_image_url ?? null,
    infoRows,
    afterInfoHtml: `

  <p style="margin:0 0 12px;text-align:center"><a href="${href}" style="display:inline-block;background:#111;color:#fff;padding:12px 28px;border-radius:8px;text-decoration:none;font-weight:600;font-size:15px">Book now</a></p>
  <p style="margin:0 0 24px;text-align:center;color:#666;font-size:12px;word-break:break-all">Or open this link: ${href}</p>`,
    footerHtml: 'You are getting this one email because this address was entered on the event page. We will not send another about this opening.',
    locationName: ctx.locationName || '',
    brand: ctx.brand || '',
  })
  return { subject, htmlBody }
}

/**
 * Everything one event's emails share, resolved ONCE per event per run: the
 * sending location, the event page on the EVENT LOCATION's tenant host, the
 * brand, and the ready subject and body (no row changes them). Throws when a
 * resolver throws: that is our failure, and the caller sends nothing for the
 * event this run.
 */
export async function buildOpenNoticeContext(db, race) {
  let locationId = race.location_id || null
  try {
    const comms = await resolveEventCommsLocation(db, { location_id: race.location_id, host_id: race.host_id, sending_location_id: race.sending_location_id })
    locationId = comms?.id || locationId
  } catch (e) {
    // Same fallback as the waitlist: a resolver failure never costs the email.
    logError('event-open-notices', 'comms location resolver threw; sending from the event location', { err: e, raceEventId: race.id })
  }
  const eventUrl = eventPublicUrl(await resolveCustomerBaseUrl(db, race.location_id || null), race.slug)
  const brand = await resolveEventBrand(db, {}, locationId)
  const { subject, htmlBody } = buildOpenNoticeEmail({
    eventName: race.name || 'the event',
    dateLabel: eventDateLong(race.race_date),
    locationName: pickAudienceVenueName({ venueName: race.venue_name, eventLocation: race.locations }) || '',
    eventUrl,
    brand,
  }, race)
  return { locationId, subject, htmlBody }
}

function withTimeout(promise, ms) {
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error(`send timed out after ${ms} ms`)
      err.timedOut = true
      reject(err)
    }, ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

/**
 * Send one notice. Never throws.
 *
 * The consent gate is the ADMINISTRATIVE one every transactional event email
 * uses (a bounced or complained address is not written to), looked up by the
 * address in the event's own organisation: a find, never a create. It is
 * `unrecoverable`: this email goes once, so a machine-set blanket opt-out does
 * not swallow a notice the person asked for by hand. A lookup that cannot be
 * read sends (the gate's own rule).
 *
 * @param {object} db
 * @param {{ race: object, row: object, context: { locationId: string|null, subject: string, htmlBody: string }, timeoutMs?: number }} args
 * @returns {Promise<{ result: 'sent' } | { result: 'skipped', reason: string } | { result: 'transient'|'ours', reason: string }>}
 */
export async function sendOpenNotice(db, { race, row, context, timeoutMs = SEND_TIMEOUT_MS }) {
  if (!row?.email) return { result: 'skipped', reason: 'no_email' }
  let contactId = null
  try {
    contactId = await findContactInOrg(db, race.location_id, normaliseWaitlistEmail(row.email))
  } catch (e) {
    logWarn('event-open-notices', 'contact lookup threw; sending without a consent record', { err: e, noticeId: row.id })
  }
  let gate
  try {
    gate = await checkTransactionalConsent({ db, contactId, channel: 'email', module: 'event-open-notices', meta: { noticeId: row.id }, unrecoverable: true })
  } catch (e) {
    logError('event-open-notices', 'consent gate threw', { err: e, noticeId: row.id })
    return { result: 'ours', reason: 'consent_gate_threw' }
  }
  if (!gate.allowed) return { result: 'skipped', reason: String(gate.reason || 'suppressed') }

  try {
    await withTimeout(
      sendTransactionalEmail({ to: row.email, subject: context.subject, htmlBody: context.htmlBody, contactId: contactId || null, locationId: context.locationId, tag: 'event-open-notice' }),
      timeoutMs,
    )
    return { result: 'sent' }
  } catch (e) {
    const kind = classifySendError(e)
    const code = typeof e?.errorCode === 'number' ? e.errorCode : null
    if (kind === 'permanent') {
      logWarn('event-open-notices', 'the provider refused this address for good; not retried', { noticeId: row.id, code })
      return { result: 'skipped', reason: `mail_refused_${code}` }
    }
    logError('event-open-notices', kind === 'transient' ? 'notice email failed to send; it will be tried again' : 'notice email could not be sent and the cause is ours; nothing more sent for this event this run', { err: e, noticeId: row.id, code })
    return { result: kind, reason: e?.timedOut ? 'timeout' : code != null ? `mail_${code}` : 'send_failed' }
  }
}

async function readWaitingRows(db) {
  const rows = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .from('event_open_notices')
      .select(OPEN_NOTICE_ROW_COLUMNS)
      .eq('status', 'waiting')
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(from, from + PAGE - 1)
    if (error) return { rows: null, error }
    rows.push(...(data || []))
    if (!data || data.length < PAGE) break
  }
  return { rows, error: null }
}

async function readEvents(db, ids) {
  const events = new Map()
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    const { data, error } = await db.from('race_events').select(WAITLIST_EVENT_COLUMNS).in('id', ids.slice(i, i + ID_CHUNK))
    if (error) return { events: null, error }
    for (const e of data || []) events.set(e.id, e)
  }
  return { events, error: null }
}

/**
 * What to do with an event's waiting rows right now. Pure.
 *   send    published, active, and its booking window is open
 *   expire  its day has passed, or booking has shut: nothing left to tell
 *   hold    anything else (not published, switched off, or the opening is
 *           still ahead, including one moved later): leave the rows alone
 * @returns {'send'|'expire'|'hold'}
 */
export function openNoticeVerdict(event, now = Date.now()) {
  if (!event) return 'hold'
  if (event.race_date && event.race_date < eventToday(event, now)) return 'expire'
  const state = bookingWindow(event, { now }).state
  if (state === 'closed') return 'expire'
  if (!eventIsPublic(event)) return 'hold'
  return state === 'open' ? 'send' : 'hold'
}

/**
 * RETENTION. Delete, at most `max` rows a run:
 *   - every row of an event whose date is more than RETENTION_DAYS ago;
 *   - an ended row (sent / skipped / expired) of an event with NO date, once
 *     it has been ended for RETENTION_DAYS.
 * Never throws; a failure is logged and the next run tries again.
 * @returns {Promise<number>} rows deleted
 */
export async function purgeOpenNotices(db, { now = Date.now(), max = PURGE_PER_RUN } = {}) {
  try {
    // The earliest studio's today: a row is never deleted a day early anywhere.
    const cutoffDay = addDaysISO(earliestLocalToday(now), -RETENTION_DAYS)
    const cutoffIso = new Date(now - RETENTION_DAYS * 86_400_000).toISOString()
    const dated = await db
      .from('event_open_notices')
      .select('id, race:race_events!inner ( race_date )')
      .lt('race.race_date', cutoffDay)
      .order('id', { ascending: true })
      .limit(max)
    if (dated.error) throw dated.error
    const ids = (dated.data || []).map((r) => r.id)
    if (ids.length < max) {
      const undated = await db
        .from('event_open_notices')
        .select('id, race:race_events!inner ( race_date )')
        .is('race.race_date', null)
        .in('status', ENDED)
        .lt('updated_at', cutoffIso)
        .order('id', { ascending: true })
        .limit(max - ids.length)
      if (undated.error) throw undated.error
      ids.push(...(undated.data || []).map((r) => r.id))
    }
    let deleted = 0
    for (let i = 0; i < ids.length; i += ID_CHUNK) {
      const { data, error } = await db.from('event_open_notices').delete().in('id', ids.slice(i, i + ID_CHUNK)).select('id')
      if (error) throw error
      deleted += (data || []).length
    }
    return deleted
  } catch (e) {
    logError('event-open-notices', 'purge failed; the next run tries again', { err: e })
    return 0
  }
}

/**
 * The round. Throws only when the list or its events cannot be read (the cron
 * route catches it and reports it beside the offers' outcome); one row's
 * failure never stops it. With no table (the code is live before mig 921) it
 * does nothing and answers { table_missing: true }.
 *
 * Order: rows never tried go first, then by fewest attempts, then oldest, so a
 * row that keeps failing cannot hold back one that was never tried.
 *
 * @param {object} db  service-role client
 * @param {{ now?: number, max?: number, deadlineMs?: number, clock?: () => number, sendTimeoutMs?: number }} [opts]
 *   now: the moment the verdicts and the backoff are judged at. clock: the
 *   wall clock the deadline is measured on (tests).
 * @returns {Promise<{ events: number, sent: number, skipped: number, retry: number, held: number, expired: number, recovered: number, deferred: number, backing_off: number, blocked: number, purged: number, table_missing?: true }>}
 */
export async function runOpenNotices(db, { now = Date.now(), max = MAX_NOTICES_PER_RUN, deadlineMs = RUN_DEADLINE_MS, clock = Date.now, sendTimeoutMs = SEND_TIMEOUT_MS } = {}) {
  const counts = { events: 0, sent: 0, skipped: 0, retry: 0, held: 0, expired: 0, recovered: 0, deferred: 0, backing_off: 0, blocked: 0, purged: 0 }
  const startedAt = clock()
  const outOfTime = () => clock() - startedAt >= deadlineMs
  const nowIso = new Date(now).toISOString()

  // A claim left by a run that died: back to waiting (see the header).
  const { data: stale, error: staleErr } = await db
    .from('event_open_notices')
    .update({ status: 'waiting', claimed_at: null })
    .eq('status', 'sending')
    .lt('claimed_at', new Date(now - STALE_CLAIM_MS).toISOString())
    .select('id')
  if (staleErr && TABLE_MISSING.has(staleErr.code)) {
    logError('event-open-notices', 'event_open_notices does not exist: apply migration 921. Nothing done.', { code: staleErr.code })
    return { ...counts, table_missing: true }
  }
  if (staleErr) logError('event-open-notices', 'stale claims could not be released', { err: staleErr })
  else if (stale?.length) {
    counts.recovered = stale.length
    logWarn('event-open-notices', 'claims left by a run that died were released; those notices may arrive twice', { count: stale.length })
  }

  counts.purged = await purgeOpenNotices(db, { now })

  const { rows, error: rowsErr } = await readWaitingRows(db)
  if (rowsErr) throw new Error(`event_open_notices read failed: ${rowsErr.message || rowsErr}`)
  if (!rows.length) return counts

  const byEvent = new Map()
  for (const r of rows) {
    if (!byEvent.has(r.race_event_id)) byEvent.set(r.race_event_id, [])
    byEvent.get(r.race_event_id).push(r)
  }
  const { events, error: evErr } = await readEvents(db, [...byEvent.keys()])
  if (evErr) throw new Error(`race_events read failed: ${evErr.message || evErr}`)

  // First pass, from the list read: expire what is over, hold what is not open.
  const queue = []
  for (const [raceEventId, group] of byEvent) {
    const verdict = openNoticeVerdict(events.get(raceEventId), now)
    if (verdict === 'hold') { counts.held += group.length; continue }
    if (verdict === 'expire') {
      const { data, error } = await db
        .from('event_open_notices')
        .update({ status: 'expired' })
        .eq('race_event_id', raceEventId)
        .eq('status', 'waiting')
        .select('id')
      if (error) logError('event-open-notices', 'expiring a closed event\'s notices failed', { err: error, raceEventId })
      else counts.expired += (data || []).length
      continue
    }
    for (const row of group) {
      if (retryDueAt(row) > now) counts.backing_off += 1
      else queue.push(row)
    }
  }
  // Never-tried first; a row that keeps failing does not jump the queue.
  queue.sort((a, b) => ((Number(a.attempts) || 0) - (Number(b.attempts) || 0))
    || String(a.created_at).localeCompare(String(b.created_at))
    || String(a.id).localeCompare(String(b.id)))

  // Per event, once (and again when the run's copy is EVENT_FRESH_MS old): the
  // event read AGAIN before anyone is written to, whether it still has room,
  // and the email itself. { go: false } sends nothing for the event.
  const live = new Map()
  async function eventState(raceEventId) {
    const have = live.get(raceEventId)
    if (have && (!have.go || clock() - have.readAt < EVENT_FRESH_MS)) return have
    const state = { go: false, why: 'held', readAt: clock(), race: null, context: have?.context || null }
    live.set(raceEventId, state)
    const { events: fresh, error } = await readEvents(db, [raceEventId])
    if (error) {
      logError('event-open-notices', 'event re-read failed; nobody told this round', { err: error, raceEventId })
      return state
    }
    const race = fresh.get(raceEventId)
    // An event unpublished, switched off or moved later since the list was read.
    if (openNoticeVerdict(race, now) !== 'send') return state
    state.race = race
    // Sold out already: "booking is open" would be untrue. One read per event;
    // unreadable means unknown, and unknown sends.
    const room = await loadEventHasRoom(db, race)
    if (room.error) logWarn('event-open-notices', 'room unreadable; sending all the same', { err: room.error, raceEventId })
    else if (room.hasRoom === false) { state.why = 'sold_out'; state.go = true; state.soldOut = true; return state }
    if (!state.context) {
      try {
        state.context = await buildOpenNoticeContext(db, race)
      } catch (e) {
        logError('event-open-notices', 'the email could not be prepared; nobody told for this event this round', { err: e, raceEventId })
        state.why = 'blocked'
        return state
      }
      counts.events += 1
    }
    state.go = true
    return state
  }

  let budget = Math.max(0, max)
  for (let i = 0; i < queue.length; i += 1) {
    const row = queue[i]
    if (budget <= 0 || outOfTime()) { counts.deferred += queue.length - i; break }
    const state = await eventState(row.race_event_id)
    if (!state.go) {
      if (state.why === 'blocked') counts.blocked += 1
      else counts.held += 1
      continue
    }

    // THE CLAIM: only the run that turns this row from waiting to sending sends.
    const { data: claimed, error: claimErr } = await db
      .from('event_open_notices')
      .update({ status: 'sending', claimed_at: nowIso })
      .eq('id', row.id)
      .eq('status', 'waiting')
      .select('id')
    if (claimErr) {
      logError('event-open-notices', 'claim failed; not sent this round', { err: claimErr, noticeId: row.id })
      counts.blocked += 1
      continue
    }
    if (!claimed?.length) continue // another run has it, or it left the list

    let end
    if (state.soldOut) {
      end = { status: 'skipped', outcome: 'sold_out' }
      counts.skipped += 1
    } else {
      budget -= 1
      const out = await sendOpenNotice(db, { race: state.race, row, context: state.context, timeoutMs: sendTimeoutMs })
      if (out.result === 'sent') {
        end = { status: 'sent', notified_at: new Date(clock()).toISOString(), outcome: 'sent' }
        counts.sent += 1
      } else if (out.result === 'skipped') {
        end = { status: 'skipped', outcome: String(out.reason).slice(0, 120) }
        counts.skipped += 1
      } else if (out.result === 'transient') {
        // Back in the queue, one attempt on, not due before its backoff.
        end = { status: 'waiting', attempts: (Number(row.attempts) || 0) + 1, claimed_at: nowIso, outcome: String(out.reason).slice(0, 120) }
        counts.retry += 1
      } else {
        // Ours: the row exactly as it was, and no more for this event this run.
        end = { status: 'waiting', claimed_at: row.claimed_at || null }
        counts.blocked += 1
        live.set(row.race_event_id, { go: false, why: 'blocked', readAt: clock() })
      }
    }

    const { error: endErr } = await db
      .from('event_open_notices')
      .update(end)
      .eq('id', row.id)
      .eq('status', 'sending')
    if (endErr) {
      // The email went (or did not); only the bookkeeping failed. The row
      // stays `sending` and is released after STALE_CLAIM_MS: a duplicate at
      // worst, never a loss. Loud, so it is seen.
      logError('event-open-notices', 'notice handled but the row could not be stamped; it may be sent again', { err: endErr, noticeId: row.id })
    }
  }
  return counts
}

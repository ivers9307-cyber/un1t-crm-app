// tiktok-events-api — TIKTOKEVENTS.1: the paid trial's checkout and purchase,
// told to TikTok from the server as well as from the browser's Pixel.
//
// The Pixel (src/lib/tiktok-pixel.js) only reports what the browser lets it:
// an ad blocker stops it, and a buyer who pays and never comes back to the
// page never fires its Purchase. The Events API sends the same two events
// from here. Each carries the SAME event name and event id as the browser's
// copy, so TikTok counts one, not two.
//
// Consent: an event is sent ONLY for a visitor whose browser said marketing
// cookies were accepted when the checkout was created (`tt_consent` on the
// row's attribution, set from the request's `tiktok` field). The Pixel is
// loaded on the same answer, so the server never tells TikTok about someone
// the Pixel would not have.
//
// What is sent about the person: the click id and the Pixel's cookie id as
// given, the email, phone and contact id as SHA-256 hashes, and the request's
// IP address and user agent. No name, no address, no purchase id.
//
// Config (environment, server only):
//   TIKTOK_EVENTS_API_TOKEN   the access token generated for the pixel in
//                             TikTok Events Manager. Unset = every send is a
//                             clean no-op, so this ships dark.
//   TIKTOK_TEST_EVENT_CODE    optional. When set, events go to Events
//                             Manager's "Test events" tab and are not counted.
//
// Never throws.
import { createHash } from 'node:crypto'
import { normalizeEmailForMeta, normalizePhoneForMeta } from '@/lib/meta-match-normalize'
import { TIKTOK_PIXEL_ID } from '@/lib/tiktok-pixel'

const ENDPOINT = 'https://business-api.tiktok.com/open_api/v1.3/event/track/'
const SEND_TIMEOUT_MS = 4000

const sha = (v) => createHash('sha256').update(v).digest('hex')

/** A TikTok click id off a landing URL, or null for anything that does not look like one. */
export function ttclidIfValid(value) {
  const v = typeof value === 'string' ? value.trim() : ''
  return /^[A-Za-z0-9._~-]{10,500}$/.test(v) ? v : null
}

/** The Pixel's cookie id (`_ttp`), or null for anything that does not look like one. */
export function ttpIfValid(value) {
  const v = typeof value === 'string' ? value.trim() : ''
  return /^[A-Za-z0-9._-]{10,100}$/.test(v) ? v : null
}

/**
 * What the checkout request stores on the row for the later Purchase: the
 * consent marker and the two ids. {} when the browser sent no `tiktok` field
 * (no marketing consent), so nothing is ever sent for that row.
 */
export function tiktokDataForAttribution(tiktok) {
  if (!tiktok || typeof tiktok !== 'object' || Array.isArray(tiktok)) return {}
  const out = { tt_consent: true }
  const ttclid = ttclidIfValid(tiktok.ttclid)
  const ttp = ttpIfValid(tiktok.ttp)
  if (ttclid) out.ttclid = ttclid
  if (ttp) out.ttp = ttp
  return out
}

/**
 * The Purchase's event id: a hash of the purchase id, never the id itself
 * (the id opens the purchase's status page). The browser derives the same
 * value (tiktokPurchaseEventIdFor in tiktok-pixel.js).
 */
export function tiktokPurchaseEventId(purchaseId) {
  return purchaseId ? `ttpurchase-${sha(`tiktok-purchase:${purchaseId}`).slice(0, 32)}` : null
}

/** One Events API event. Pure. Null when there is no event name or id. */
export function buildTikTokEvent({ eventName, eventId, eventTime, email, phone, externalId, ttclid, ttp, clientIp, userAgent, pageUrl, value, currency, contentName } = {}) {
  if (!eventName || !eventId) return null
  const user = {}
  const click = ttclidIfValid(ttclid)
  const cookie = ttpIfValid(ttp)
  if (click) user.ttclid = click
  if (cookie) user.ttp = cookie
  const em = normalizeEmailForMeta(email)
  const ph = normalizePhoneForMeta(phone)
  if (em) user.email = sha(em)
  if (ph) user.phone = sha(`+${ph}`)
  if (externalId) user.external_id = sha(String(externalId))
  if (typeof clientIp === 'string' && clientIp && clientIp !== 'unknown') user.ip = clientIp
  if (typeof userAgent === 'string' && userAgent) user.user_agent = userAgent.slice(0, 512)

  const properties = {}
  if (Number.isFinite(value) && value >= 0) {
    properties.value = Math.round(value * 100) / 100
    properties.currency = typeof currency === 'string' && currency.trim() ? currency.trim().toUpperCase() : 'EUR'
  }
  if (contentName) {
    properties.content_type = 'product'
    properties.contents = [{ content_name: String(contentName) }]
  }

  const event = { event: eventName, event_time: eventTime ?? Math.floor(Date.now() / 1000), event_id: eventId, user }
  if (pageUrl) event.page = { url: pageUrl }
  if (Object.keys(properties).length) event.properties = properties
  return event
}

/**
 * Send one event. A clean no-op without consent or without a token.
 * @param {object} args buildTikTokEvent's fields plus `consent` (the row's `tt_consent`)
 * @returns {Promise<{ sent: boolean, reason?: string }>}
 */
export async function sendTikTokEvent(args = {}, { fetchImpl = fetch, env = process.env } = {}) {
  try {
    if (args.consent !== true) return { sent: false, reason: 'no_consent' }
    const token = typeof env.TIKTOK_EVENTS_API_TOKEN === 'string' ? env.TIKTOK_EVENTS_API_TOKEN.trim() : ''
    if (!token) return { sent: false, reason: 'no_token' }
    const event = buildTikTokEvent(args)
    if (!event) return { sent: false, reason: 'no_event' }
    const body = { event_source: 'web', event_source_id: TIKTOK_PIXEL_ID, data: [event] }
    const testCode = typeof env.TIKTOK_TEST_EVENT_CODE === 'string' ? env.TIKTOK_TEST_EVENT_CODE.trim() : ''
    if (testCode) body.test_event_code = testCode

    const res = await fetchImpl(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Access-Token': token },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    })
    const json = await res.json().catch(() => ({}))
    // TikTok answers HTTP 200 with a non-zero `code` for a refused event.
    if (!res.ok || json.code !== 0) {
      console.error('[tiktok-events] event refused', { eventName: args.eventName, eventId: args.eventId, status: res.status, code: json.code ?? null, message: json.message ?? null })
      return { sent: false, reason: 'api_error' }
    }
    // One line per accepted send: "did TikTok get it" is answerable from the runtime log.
    console.log('[tiktok-events] event sent', { eventName: args.eventName, eventId: args.eventId, test: Boolean(testCode), has_ttclid: Boolean(event.user.ttclid), has_ttp: Boolean(event.user.ttp) })
    return { sent: true }
  } catch (e) {
    console.error('[tiktok-events] send failed:', e?.name || 'error')
    return { sent: false, reason: 'exception' }
  }
}

/** The server Purchase for one trial_purchases row (its attribution as held in memory). */
export function trialPurchaseTikTokArgs(row) {
  const a = row?.attribution && typeof row.attribution === 'object' ? row.attribution : {}
  return {
    consent: a.tt_consent === true,
    eventName: 'Purchase',
    eventId: tiktokPurchaseEventId(row?.id),
    email: row?.customer_email, phone: row?.customer_phone, externalId: row?.contact_id,
    ttclid: a.ttclid, ttp: a.ttp,
    clientIp: a.client_ip, userAgent: a.client_user_agent,
    pageUrl: a.event_source_url || undefined,
    value: (row?.amount_cents || 0) / 100, currency: row?.currency || 'EUR',
    contentName: row?.product_name,
  }
}

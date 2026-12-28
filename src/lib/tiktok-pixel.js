// tiktok-pixel — TIKTOKPIXEL.1: the paid trial's checkout and purchase, told
// to the TikTok Pixel.
//
// The Pixel itself is loaded by CookieConsent, only after the visitor agrees
// to marketing cookies, and it sends its own page view there. These helpers
// add the two steps a TikTok ad group can be judged on: the checkout opening
// and the payment landing, with the price, the currency and the product name.
//
// Manual matching: at form submit the email and phone the person typed are
// hashed HERE (SHA-256) and only the hashes are handed to the Pixel
// (`ttq.identify`), so TikTok can tie the sign-up to whoever saw the ad. The
// raw values never reach TikTok's script, and no name or address is sent.
// TikTok's automatic matching, which reads form fields on any page by itself,
// stays off in the pixel's settings: this banner is site-wide and the script
// must not read the CRM's screens.
//
// Client-only; every path no-ops without window.ttq (no consent, an ad
// blocker, SSR) and never throws.

import { normalizeEmailForMeta, normalizePhoneForMeta } from '@/lib/meta-match-normalize'

const HASH_WAIT_MS = 400

/** The un1tdublin.com pixel (TikTok Ads). The banner loads it; the Events API posts to it. */
export const TIKTOK_PIXEL_ID = 'DCP4PEBC77U9NOF4KHK0'

function ttqOf(passed) {
  const t = passed || (typeof window !== 'undefined' ? window.ttq : undefined)
  return t && typeof t.track === 'function' ? t : null
}

function eventParams({ value, currency, contentName }) {
  const params = {}
  if (Number.isFinite(value)) params.value = value
  if (currency) params.currency = String(currency).toUpperCase()
  if (contentName) {
    params.content_type = 'product'
    params.content_name = contentName
  }
  return params
}

function trackOne(name, { eventId, value, currency, contentName, ttq } = {}) {
  const t = ttqOf(ttq)
  if (!t || !eventId) return false
  try {
    t.track(name, eventParams({ value, currency, contentName }), { event_id: eventId })
    return true
  } catch { return false }
}

// TIKTOKFUNNEL.1 — the two earlier steps. A €39 trial at a small daily budget
// gives TikTok very few checkouts to learn from; these happen far more often.
/** The trial page was opened. Returns true when the Pixel took the event. */
export function fireTikTokViewContent(args) { return trackOne('ViewContent', args) }

/** A class was picked: the nearest thing a trial has to choosing a product. */
export function fireTikTokAddToCart(args) { return trackOne('AddToCart', args) }

/** The checkout opened. Returns true when the Pixel took the event. */
export function fireTikTokInitiateCheckout(args) { return trackOne('InitiateCheckout', args) }

/** The payment landed. Returns true when the Pixel took the event. */
export function fireTikTokPurchase(args) { return trackOne('Purchase', args) }

// TIKTOKFUNNEL.1 — the cookie banner loads the Pixel after the page's own
// first effects have run, or minutes later when a new visitor presses Accept.
// It announces the Pixel with this event, so a step that has already happened
// (the page was opened) can still be told once.
export const TIKTOK_READY_EVENT = 'un1t:tiktok-ready'

/**
 * Run `fn` once: now when the Pixel is on the page, else when the banner
 * announces it. Returns a function that stops waiting. Never throws.
 */
export function onTikTokReady(fn, { win } = {}) {
  const w = win || (typeof window !== 'undefined' ? window : undefined)
  if (!w || typeof fn !== 'function') return () => {}
  let done = false
  const run = () => {
    if (done) return
    done = true
    try { w.removeEventListener(TIKTOK_READY_EVENT, run) } catch { /* nothing to remove */ }
    try { fn() } catch { /* a blocked pixel never breaks the page */ }
  }
  if (ttqOf(w.ttq)) { run(); return () => {} }
  try { w.addEventListener(TIKTOK_READY_EVENT, run) } catch { return () => {} }
  return () => { done = true; try { w.removeEventListener(TIKTOK_READY_EVENT, run) } catch { /* gone already */ } }
}

async function sha256Hex(text, subtle) {
  const bytes = new TextEncoder().encode(text)
  const digest = await subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * What TikTok matches on, hashed: the email lower-cased and trimmed, the phone
 * in E.164 with its plus sign. Blanks are left out. Resolves to {} when there
 * is nothing to hash or no way to hash it.
 */
export async function tiktokMatchKeys({ email, phone, subtle } = {}) {
  const s = subtle || (typeof crypto !== 'undefined' ? crypto.subtle : undefined)
  if (!s || typeof s.digest !== 'function') return {}
  const out = {}
  const em = normalizeEmailForMeta(email)
  const ph = normalizePhoneForMeta(phone)
  if (em) out.email = await sha256Hex(em, s)
  if (ph) out.phone_number = await sha256Hex(`+${ph}`, s)
  return out
}

/**
 * Hand the hashed email and phone to the Pixel, before the checkout event.
 * Resolves true when the Pixel took them. Never throws and never holds the
 * checkout up: a hash that has not come back in HASH_WAIT_MS is given up on.
 */
export async function identifyTikTokVisitor({ email, phone, ttq, subtle } = {}) {
  const t = given(ttq)
  if (!t) return false
  try {
    const keys = await Promise.race([
      tiktokMatchKeys({ email, phone, subtle }),
      new Promise((resolve) => setTimeout(() => resolve(null), HASH_WAIT_MS)),
    ])
    if (!keys || !Object.keys(keys).length) return false
    t.identify(keys)
    return true
  } catch { return false }
}

function given(ttq) {
  const t = ttq || (typeof window !== 'undefined' ? window.ttq : undefined)
  return t && typeof t.identify === 'function' ? t : null
}

// TIKTOKEVENTS.1 — the server sends the checkout and the purchase too
// (src/lib/tiktok-events-api.js). Two things here keep the two copies one.

const TTCLID_KEY = 'un1t_ttclid'

function cookieValue(cookie, name) {
  try {
    const m = String(cookie || '').match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`))
    return m ? decodeURIComponent(m[1]) : null
  } catch { return null }
}

/**
 * What the checkout request tells the server for its TikTok events: the ad's
 * click id (the landing URL's `ttclid`, kept for the tab so a retry after a
 * cancelled checkout still has it, else the Pixel's own cookie) and the
 * Pixel's cookie id (`_ttp`). `undefined` unless marketing cookies were
 * accepted: its presence is the consent the server sends on. Never throws.
 */
export function readTikTokServerMatch({ consent, search, cookie, storage } = {}) {
  if (consent !== true) return undefined
  const out = {}
  try {
    let ttclid = new URLSearchParams(typeof search === 'string' ? search : '').get('ttclid') || ''
    if (ttclid) { try { storage?.setItem(TTCLID_KEY, ttclid.slice(0, 500)) } catch { /* storage denied */ } }
    if (!ttclid) { try { ttclid = storage?.getItem(TTCLID_KEY) || '' } catch { /* storage denied */ } }
    if (!ttclid) ttclid = cookieValue(cookie, 'ttclid') || ''
    if (ttclid) out.ttclid = ttclid.slice(0, 500)
    const ttp = cookieValue(cookie, '_ttp')
    if (ttp) out.ttp = ttp.slice(0, 100)
  } catch { /* consent alone is still worth sending */ }
  return out
}

/**
 * The Purchase's event id, the same value the server derives
 * (tiktokPurchaseEventId): a hash of the purchase id, never the id itself.
 * Null when it cannot be hashed in HASH_WAIT_MS.
 */
export async function tiktokPurchaseEventIdFor(purchaseId, { subtle } = {}) {
  const s = subtle || (typeof crypto !== 'undefined' ? crypto.subtle : undefined)
  if (!purchaseId || !s || typeof s.digest !== 'function') return null
  try {
    const hex = await Promise.race([
      sha256Hex(`tiktok-purchase:${purchaseId}`, s),
      new Promise((resolve) => setTimeout(() => resolve(null), HASH_WAIT_MS)),
    ])
    return hex ? `ttpurchase-${hex.slice(0, 32)}` : null
  } catch { return null }
}

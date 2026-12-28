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

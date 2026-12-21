// HOSTSTATS.1 — where an event-page visitor came from, without a cookie.
//
// The browser half remembers the FIRST touch of the tab (utm_*, the `hc`
// host-campaign id, the referrer, and a random session id) in sessionStorage
// — per tab, gone when it closes, no consent-banner implication (the
// VISIT-ORIGIN.1 argument). The signup widget sends it with the page-view
// beacon and again with the registration; `/h/<slug>` captures it too, so a
// booking that went host page → event page keeps the campaign that sent it.
//
// The server half reduces those low-trust strings to what is stored, and
// derives ONE `source` word per visit: `host_email` (a host campaign link),
// else the utm_source, else the referrer's known label or host, else
// `direct`. Browser helpers and pure helpers live together so the widget,
// the routes and the stats card share one definition; nothing here imports
// a server module.
//
// EVENTFUNNEL.1 adds four things to the same two halves:
//   * click ids (fbclid, gclid, ttclid) are kept with the first touch and
//     stored as `click_ids`. They are never shown and never sent anywhere
//     else. gclid and ttclid name their network; fbclid does not (Meta puts
//     it on Facebook AND Instagram links), so it never decides a source.
//   * one word per network: `ig`, `insta` and `instagram.com` are `instagram`
//     (SOURCE_ALIASES).
//   * a payment provider is never a source: a visit whose referrer is one
//     (isPaymentProviderHost) is a buyer coming back from paying.
//   * a staff preview (`?preview=1` on the CRM events page's links, whose
//     public URL can be on a tenant host the CRM's cookie does not reach)
//     marks the tab, and a marked tab sends no page view and no
//     funnel step.

import { uuidLike } from '@/lib/schemas'

export const EVENT_ATTRIBUTION_KEY = 'un1t_event_attribution'

const STORED_CAP = 300
const UTM_CAP = 120
const SOURCE_CAP = 40
const SESSION_ID_RE = /^[A-Za-z0-9_-]{8,64}$/
const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content']
// The ad networks' click ids, as they arrive on the landing URL.
export const CLICK_ID_KEYS = ['fbclid', 'gclid', 'ttclid']
const CLICK_ID_RE = /^[A-Za-z0-9_.-]{1,200}$/
// A click id that names its network. fbclid is deliberately absent.
const CLICK_ID_SOURCE = { gclid: 'google', ttclid: 'tiktok' }

export const EVENT_PREVIEW_KEY = 'un1t_event_preview'
export const EVENT_PREVIEW_PARAM = 'preview'
export const EVENT_FUNNEL_STEPS = ['form_start', 'checkout_opened']
const STEP_SENT_KEY = 'un1t_event_step'

function newSessionId() {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  } catch { /* fall through */ }
  let s = ''
  while (s.length < 16) s += Math.random().toString(36).slice(2)
  return s.slice(0, 16)
}

/**
 * Browser: remember the first touch of this tab. No-op after the first call
 * (sessionStorage already holds it) and on any storage failure.
 */
export function rememberEventAttribution({ search, referrer } = {}) {
  if (typeof window === 'undefined') return
  notePreviewVisit(search)
  try {
    if (window.sessionStorage.getItem(EVENT_ATTRIBUTION_KEY)) return
    const qs = new URLSearchParams(search ?? window.location.search ?? '')
    const ref = referrer ?? (typeof document !== 'undefined' ? document.referrer || '' : '')
    const cap = (v) => (typeof v === 'string' && v ? v.slice(0, STORED_CAP) : null)
    const stored = { session_id: newSessionId(), referrer: cap(ref), hc: cap(qs.get('hc')) }
    for (const k of UTM_KEYS) stored[k] = cap(qs.get(k))
    for (const k of CLICK_ID_KEYS) stored[k] = cap(qs.get(k))
    window.sessionStorage.setItem(EVENT_ATTRIBUTION_KEY, JSON.stringify(stored))
  } catch { /* storage unavailable: nothing to remember */ }
}

/** Browser: what rememberEventAttribution stored, or null. Raw: the server sanitises. */
export function readEventAttribution() {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.sessionStorage.getItem(EVENT_ATTRIBUTION_KEY)
    if (!raw) return null
    const v = JSON.parse(raw)
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null
  } catch { return null }
}

/**
 * `url` with the preview mark on it: the link the CRM events page opens an
 * event page with. NOT for the host portal: its links are same-origin, so the
 * host's session already excludes them (event-viewer.js), and a copied link
 * carrying the mark would uncount a real visitor.
 */
export function previewEventUrl(url) {
  const u = String(url || '')
  if (!u) return u
  const hash = u.indexOf('#')
  const head = hash === -1 ? u : u.slice(0, hash)
  const tail = hash === -1 ? '' : u.slice(hash)
  return `${head}${head.includes('?') ? '&' : '?'}${EVENT_PREVIEW_PARAM}=1${tail}`
}

// Browser: a landing URL carrying ?preview=1 marks the TAB (sessionStorage),
// so the pages the person clicks on to are a preview too, and the mark is then
// taken off the address bar: a link copied from there is a visitor's link.
function notePreviewVisit(search) {
  try {
    const qs = new URLSearchParams(search ?? window.location.search ?? '')
    if (qs.get(EVENT_PREVIEW_PARAM) !== '1') return
    window.sessionStorage.setItem(EVENT_PREVIEW_KEY, '1')
    if (search !== undefined) return
    const url = new URL(window.location.href)
    url.searchParams.delete(EVENT_PREVIEW_PARAM)
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
  } catch { /* no storage or no history: the server's own check still stands */ }
}

/** Browser: is this tab a staff or host preview? */
export function isPreviewVisit() {
  if (typeof window === 'undefined') return false
  try { return window.sessionStorage.getItem(EVENT_PREVIEW_KEY) === '1' } catch { return false }
}

/**
 * Browser: tell the server this tab reached a funnel step, once per tab and
 * event. Fire-and-forget: it returns nothing, never throws and never waits,
 * so a booking cannot be slowed or failed by it. Nothing is sent from a tab
 * with no session id, or from a preview.
 */
export function sendEventStep(slug, step) {
  if (typeof window === 'undefined' || !slug || !EVENT_FUNNEL_STEPS.includes(step)) return
  try {
    // The cheap check first: this runs on every touch of the form.
    const key = `${STEP_SENT_KEY}:${slug}:${step}`
    if (window.sessionStorage.getItem(key)) return
    if (isPreviewVisit()) return
    const a = readEventAttribution()
    if (!a?.session_id) return
    window.sessionStorage.setItem(key, '1')
    fetch(`/api/public/events/${slug}/step`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ session_id: a.session_id, step }),
      keepalive: true,
    }).catch(() => {})
  } catch { /* telemetry only */ }
}

// The hosts a buyer comes BACK from after paying. One list: the beacon, the
// sanitiser and sourceOf all ask here (migration 922 deletes the rows the
// same pattern matches).
const PAYMENT_PROVIDER_HOSTS = /(^|\.)(revolut\.com|stripe\.com)$/

/** Is this host (or source word) a payment provider's? */
export function isPaymentProviderHost(host) {
  const h = String(host || '').trim().toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '')
  return !!h && PAYMENT_PROVIDER_HOSTS.test(h)
}

function hostOfReferrer(referrer) {
  if (typeof referrer !== 'string' || !referrer.trim()) return null
  try {
    const u = new URL(referrer.trim())
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    return u.hostname.toLowerCase() || null
  } catch { return null }
}

/** Server: did this tab's first touch come from a payment provider (a buyer returning, not a visitor)? */
export function isPaymentReturn(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return false
  return isPaymentProviderHost(hostOfReferrer(input.referrer))
}

const KNOWN_HOSTS = [
  [/(^|\.)instagram\.com$/, 'instagram'],
  [/(^|\.)(facebook\.com|fb\.com|fb\.me|messenger\.com)$/, 'facebook'],
  [/(^|\.)google\./, 'google'],
  [/(^|\.)(whatsapp\.com|wa\.me)$/, 'whatsapp'],
  [/(^|\.)strava\.com$/, 'strava'],
  [/(^|\.)linkedin\.com$/, 'linkedin'],
  [/(^|\.)tiktok\.com$/, 'tiktok'],
  [/(^|\.)(t\.co|twitter\.com|x\.com)$/, 'x'],
  [/(^|\.)(youtube\.com|youtu\.be)$/, 'youtube'],
]

/** The known social/search hosts → one word; any other host → itself. */
export function referrerSourceLabel(host) {
  const h = String(host || '').toLowerCase()
  if (!h) return null
  for (const [re, label] of KNOWN_HOSTS) if (re.test(h)) return label
  return h
}

const knownReferrerLabel = (host) => {
  const h = String(host || '').toLowerCase()
  for (const [re, label] of KNOWN_HOSTS) if (re.test(h)) return label
  return null
}

// Spellings of one network a link's utm_source may carry: one word is stored,
// so the card has one line for it.
const SOURCE_ALIASES = {
  ig: 'instagram', insta: 'instagram', 'instagram.com': 'instagram',
  fb: 'facebook', wa: 'whatsapp',
}

// Words only the SERVER derives. A utm_source spelling one of them is a
// visitor posing as a host-email conversion (or hiding as direct) and is
// skipped, so the two namespaces stay disjoint.
const RESERVED_SOURCES = new Set(['host_email', 'direct', 'unknown'])

/**
 * One source word: campaign → utm_source → a known referrer → a click id
 * that names its network → any other referrer → direct. A payment provider
 * is never the answer, as a utm_source or as a referrer.
 */
// A utm_source becomes a source word only as a plain token: it is shown on
// the host's and staff's card, and the beacon is unauthenticated, so free
// text there would be attacker-authored copy on an operator screen.
const SOURCE_TOKEN = /^[a-z0-9][a-z0-9_.-]{0,39}$/

export function sourceOf({ host_campaign_id, utm_source, referrer_host, click_ids }) {
  if (host_campaign_id) return 'host_email'
  if (utm_source) {
    const u = String(utm_source).trim().toLowerCase()
    if (u.length <= SOURCE_CAP && SOURCE_TOKEN.test(u) && !RESERVED_SOURCES.has(u) && !isPaymentProviderHost(u)) return SOURCE_ALIASES[u] || u
  }
  const referrer = referrer_host && !isPaymentProviderHost(referrer_host) ? referrer_host : null
  const known = referrer ? knownReferrerLabel(referrer) : null
  if (known) return known
  if (click_ids && typeof click_ids === 'object') {
    for (const k of CLICK_ID_KEYS) if (CLICK_ID_SOURCE[k] && click_ids[k]) return CLICK_ID_SOURCE[k]
  }
  if (referrer) return referrerSourceLabel(referrer)
  return 'direct'
}

const LABELS = {
  host_email: 'Host email', direct: 'Direct', unknown: 'Unknown', other: 'Other',
  instagram: 'Instagram', facebook: 'Facebook', google: 'Google', whatsapp: 'WhatsApp',
  strava: 'Strava', linkedin: 'LinkedIn', tiktok: 'TikTok', x: 'X', youtube: 'YouTube',
  qr: 'QR code',
}

/** Operator-facing label for a source word. (Not `sourceLabel`: shared/format.js owns that name.) */
export function attributionSourceLabel(source) {
  const s = String(source || '')
  return LABELS[s] || s
}

/**
 * Server: reduce the client's values to what gets stored. Returns null when
 * the input is not an object at all; otherwise every field is present
 * (null when unusable) and `source` is always a word.
 */
export function sanitiseEventAttribution(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  const str = (v, cap) => {
    if (typeof v !== 'string') return null
    const t = v.trim().slice(0, cap)
    return t || null
  }
  const session_id = typeof input.session_id === 'string' && SESSION_ID_RE.test(input.session_id) ? input.session_id : null
  const host_campaign_id = typeof input.hc === 'string' && uuidLike.safeParse(input.hc).success ? input.hc : null
  let referrer_host = null
  if (typeof input.referrer === 'string' && input.referrer.trim()) {
    try {
      const u = new URL(input.referrer.trim())
      if (u.protocol === 'http:' || u.protocol === 'https:') referrer_host = u.host.toLowerCase().replace(/^www\./, '').slice(0, UTM_CAP) || null
    } catch { /* not a URL: dropped */ }
  }
  // A buyer coming back from the payment page: as if there were no referrer.
  if (referrer_host && (isPaymentProviderHost(referrer_host) || isPaymentProviderHost(hostOfReferrer(input.referrer)))) referrer_host = null
  const out = { session_id, host_campaign_id, referrer_host }
  for (const k of UTM_KEYS) out[k] = str(input[k], UTM_CAP)
  // Click ids: a plain token or nothing. Kept for the record, never shown.
  let click_ids = null
  for (const k of CLICK_ID_KEYS) {
    const v = typeof input[k] === 'string' ? input[k].trim() : ''
    if (v && CLICK_ID_RE.test(v)) click_ids = { ...(click_ids || {}), [k]: v }
  }
  out.click_ids = click_ids
  out.source = sourceOf(out)
  return out
}

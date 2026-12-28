// VISIT-ORIGIN.1 — where a public-site visitor came from, without a
// tracking cookie. (FIRSTLINK.1 below adds one first-party cookie, only
// after marketing consent.)
//
// Ad clicks are attributed from URL params (utm_* + fbclid, ADS-REPORT.2 /
// METADATASET.1). Everyone else — the website's own pages, Google, the
// Instagram bio link, a shared link — arrived with no params and looked
// identical. This module remembers the FIRST page of the visit and its
// referrer in sessionStorage (per tab, gone when the tab closes, no
// consent-banner implication: it is a session value, not a tracking
// cookie), the two public forms send it with the submission, and the
// routes stamp it on the contact once (stamp-if-null = first touch).
//
// Browser helpers and pure helpers live together so the forms, the routes
// and the UI share one definition. Nothing here imports a server module
// (campaign-funnel-attribution.js is pure and client-safe).

import { cleanAdValue, readAttributionFromUrl } from './campaign-funnel-attribution'

export const VISIT_ORIGIN_KEY = 'un1t_visit_origin'
export const VISIT_ATTRIBUTION_KEY = 'un1t_visit_attribution'

// HATCHTRACK.1 — the ad parameters of the visit's FIRST touch, kept the same
// way (sessionStorage: this tab, gone when it closes). An ad click lands with
// `fbclid` and `utm_*` in the URL, but the buyer's later page loads do not
// carry them: a return from a cancelled checkout, a `?purchase=` resume, a
// move from the studio page to /trial. Those loads used to send nothing, so
// the purchase row had no click id and Meta could not tie it to the ad.
// Only these keys, each through the shared cleaner (capped; an unfilled Meta
// macro such as `{{ad.id}}` is no value), whatever the storage holds.
const AD_KEYS = ['utm_campaign', 'utm_content', 'utm_term', 'utm_source', 'utm_medium', 'meta_ad_id', 'fbclid']

function cleanAdParams(input) {
  const out = {}
  if (!input || typeof input !== 'object') return out
  for (const k of AD_KEYS) {
    const v = typeof input[k] === 'string' ? cleanAdValue(input[k]) : undefined
    if (v) out[k] = v
  }
  return out
}

function storedVisitAttribution() {
  try {
    return cleanAdParams(JSON.parse(window.sessionStorage.getItem(VISIT_ATTRIBUTION_KEY) || 'null'))
  } catch { return {} }
}

// FIRSTLINK.1 — the first ad link, kept for 30 days in a first-party cookie,
// ONLY for a visitor who accepted marketing cookies. The tab memory above is
// gone when the tab closes, so someone who taps an ad on Monday and buys on
// Thursday was stored with no source at all. The cookie is written once (the
// first link is never replaced), fills in only a visit that has no ad
// parameters of its own, and is deleted when marketing consent is refused or
// withdrawn. It holds the link's tags and Meta ad id, never `fbclid` (a click
// id is tied to its click; Meta's own cookie carries that) and nothing about
// the person.
export const FIRST_LINK_COOKIE = 'un1t_first_link'
export const FIRST_LINK_DAYS = 30
// The banner's own cookie (CookieConsent.jsx) and how long its answer lasts.
export const CONSENT_COOKIE = 'un1t_cookie_consent_v1'
export const CONSENT_DAYS = 180
const DAY_MS = 24 * 60 * 60 * 1000
const FIRST_LINK_KEYS = AD_KEYS.filter((k) => k !== 'fbclid')

function cookieJson(cookieString, name) {
  try {
    for (const part of String(cookieString || '').slice(0, 20000).split(';')) {
      const eq = part.indexOf('=')
      if (eq !== -1 && part.slice(0, eq).trim() === name) return JSON.parse(decodeURIComponent(part.slice(eq + 1)))
    }
  } catch { /* a cookie that does not parse is no cookie */ }
  return null
}

/** True when the banner's cookie says marketing cookies were accepted and the answer has not expired. */
export function marketingConsentGiven(cookieString, now = Date.now()) {
  const c = cookieJson(cookieString, CONSENT_COOKIE)
  if (!c || typeof c !== 'object' || c.marketing !== true) return false
  const ts = Number(c.ts)
  return Number.isFinite(ts) && now - ts >= 0 && now - ts < CONSENT_DAYS * DAY_MS
}

/** The first link the cookie holds, cleaned, or {} when there is none or it is past 30 days. */
export function readFirstLink(cookieString, now = Date.now()) {
  const c = cookieJson(cookieString, FIRST_LINK_COOKIE)
  if (!c || typeof c !== 'object') return {}
  const ts = Number(c.ts)
  if (!Number.isFinite(ts) || now - ts < 0 || now - ts >= FIRST_LINK_DAYS * DAY_MS) return {}
  const out = cleanAdParams(c)
  delete out.fbclid
  return out
}

/**
 * Browser: keep this visit's ad link as the first link, when marketing
 * cookies were accepted, the visit has one, and none is held yet. Called on
 * every page load and again when the banner is accepted (a new visitor's
 * consent comes after the page has loaded). Never throws.
 */
export function rememberFirstLink(now = Date.now()) {
  try {
    if (typeof window === 'undefined' || typeof document === 'undefined') return false
    if (!marketingConsentGiven(document.cookie, now)) return false
    if (Object.keys(readFirstLink(document.cookie, now)).length) return false
    const visit = storedVisitAttribution()
    const link = {}
    for (const k of FIRST_LINK_KEYS) if (visit[k]) link[k] = visit[k]
    if (!Object.keys(link).length) return false
    // RESUMESOURCE.1 — the studio's own follow-up link is not where anyone
    // first came from.
    if (link.utm_source === 'crm') return false
    const secure = window.location?.protocol === 'https:' ? ';Secure' : ''
    document.cookie = `${FIRST_LINK_COOKIE}=${encodeURIComponent(JSON.stringify({ ...link, ts: now }))};path=/;max-age=${FIRST_LINK_DAYS * 24 * 60 * 60};SameSite=Lax${secure}`
    return true
  } catch { return false }
}

/** Browser: delete the first-link cookie (marketing consent refused or withdrawn). Never throws. */
export function forgetFirstLink() {
  try {
    if (typeof document === 'undefined') return
    document.cookie = `${FIRST_LINK_COOKIE}=;path=/;max-age=0;SameSite=Lax`
  } catch { /* nothing to delete */ }
}

/**
 * Browser: the ad parameters for a submission, first touch first. `current` is
 * what this page load's URL carried (readAttributionFromUrl); each value the
 * visit has not seen before is remembered, and each one this load lacks is
 * filled from what was remembered. A value already remembered is never
 * replaced (first touch). Storage may be unavailable: `current` comes back
 * as it was.
 */
export function firstTouchAttribution(current) {
  const now = cleanAdParams(current)
  if (typeof window === 'undefined') return { ...(current && typeof current === 'object' ? current : {}) }
  const stored = storedVisitAttribution()
  const merged = { ...now, ...stored }
  if (Object.keys(merged).length > Object.keys(stored).length) {
    try { window.sessionStorage.setItem(VISIT_ATTRIBUTION_KEY, JSON.stringify(merged)) } catch { /* storage unavailable */ }
  }
  // FIRSTLINK.1 — a visit with no ad parameters of its own takes the first
  // link remembered from an earlier visit (consent-gated); a visit that has
  // its own offers it as the first link when none is held.
  let earlier = {}
  if (!Object.keys(merged).length) {
    try {
      if (marketingConsentGiven(document.cookie)) earlier = readFirstLink(document.cookie)
    } catch { /* no cookies here */ }
  } else {
    rememberFirstLink()
  }
  return { ...(current && typeof current === 'object' ? current : {}), ...merged, ...earlier }
}

const MAX_REFERRER = 300
const MAX_PATH = 200

/**
 * Browser: remember the first page of this visit. No-op after the first
 * call in a tab (sessionStorage already holds it), and on any storage
 * failure (private mode, quota, disabled) — the forms simply send nothing.
 */
export function rememberVisitOrigin() {
  if (typeof window === 'undefined') return
  // HATCHTRACK.1 — the landing URL's ad parameters, on every public page, so
  // a visitor who lands on a studio page and buys on another keeps them.
  try { firstTouchAttribution(readAttributionFromUrl(window.location.search)) } catch { /* never block the page */ }
  try {
    if (window.sessionStorage.getItem(VISIT_ORIGIN_KEY)) return
    const landing_path = `${window.location.pathname || '/'}`
    const referrer = typeof document !== 'undefined' ? (document.referrer || '') : ''
    window.sessionStorage.setItem(VISIT_ORIGIN_KEY, JSON.stringify({ referrer, landing_path }))
  } catch { /* storage unavailable: nothing to remember */ }
}

/**
 * Browser: what rememberVisitOrigin stored, or null. Returned raw: the
 * server sanitises, never the client.
 */
export function readVisitOrigin() {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.sessionStorage.getItem(VISIT_ORIGIN_KEY)
    if (!raw) return null
    const v = JSON.parse(raw)
    if (!v || typeof v !== 'object') return null
    return {
      referrer: typeof v.referrer === 'string' ? v.referrer : '',
      landing_path: typeof v.landing_path === 'string' ? v.landing_path : '',
    }
  } catch { return null }
}

/**
 * Server: reduce the client's low-trust values to what gets stored.
 *  - referrer: must parse as an http(s) URL; stored as origin + pathname
 *    (query and fragment dropped — a referrer's query can carry someone
 *    else's tokens), lower-cased host, capped.
 *  - landing_path: must be an absolute path on our site ('/…'), query and
 *    fragment dropped (the utm_* params are already captured separately),
 *    capped.
 * Returns null when neither survives.
 */
export function sanitiseVisitOrigin(input) {
  if (!input || typeof input !== 'object') return null
  let referrer = null
  if (typeof input.referrer === 'string' && input.referrer.trim()) {
    try {
      const u = new URL(input.referrer.trim())
      if (u.protocol === 'http:' || u.protocol === 'https:') {
        referrer = `${u.protocol}//${u.host.toLowerCase()}${u.pathname === '/' ? '' : u.pathname}`.slice(0, MAX_REFERRER)
      }
    } catch { /* not a URL: dropped */ }
  }
  let landing_path = null
  if (typeof input.landing_path === 'string') {
    const p = input.landing_path.trim().split(/[?#]/)[0]
    if (p.startsWith('/') && !p.startsWith('//')) landing_path = p.slice(0, MAX_PATH)
  }
  if (!referrer && !landing_path) return null
  return { referrer, landing_path }
}

// Hosts that count as "our website" — a referrer here means the visitor
// moved between our own pages; the landing path is what tells the story.
const OWN_HOSTS = ['un1tdublin.com', 'repset.ie', 'un1t.online', 'localhost']

const KNOWN = [
  [/(^|\.)instagram\.com$/, 'Instagram'],
  [/(^|\.)(facebook\.com|fb\.com|fb\.me|messenger\.com)$/, 'Facebook'],
  [/(^|\.)google\./, 'Google'],
  [/(^|\.)bing\.com$/, 'Bing'],
  [/(^|\.)duckduckgo\.com$/, 'DuckDuckGo'],
  [/(^|\.)(t\.co|twitter\.com|x\.com)$/, 'X'],
  [/(^|\.)linkedin\.com$/, 'LinkedIn'],
  [/(^|\.)tiktok\.com$/, 'TikTok'],
  [/(^|\.)youtube\.com$/, 'YouTube'],
  [/(^|\.)(whatsapp\.com|wa\.me)$/, 'WhatsApp'],
  [/(^|\.)strava\.com$/, 'Strava'],
]

function hostOf(referrer) {
  try { return new URL(referrer).host.toLowerCase().replace(/^www\./, '') } catch { return null }
}

/**
 * One short, operator-facing line for a contact: "Meta ad", "Instagram",
 * "Google", "Website, landed on /hatch-street", "Direct link to
 * /start/hatch-street", or null when nothing is known at all. An ad
 * attribution wins over the referrer: the referrer of an ad click is
 * Facebook/Instagram anyway and the ad is the more specific answer.
 */
export function visitOriginLabel(contact) {
  if (!contact || typeof contact !== 'object') return null
  if (contact.ad_provider === 'meta') {
    return contact.utm_content ? `Meta ad (${contact.utm_content})` : 'Meta ad'
  }
  // ADPROVIDER.1 — the other ad networks a tagged link can name.
  const otherAd = contact.ad_provider === 'tiktok' ? 'TikTok ad' : contact.ad_provider === 'google' ? 'Google ad' : null
  if (otherAd) return contact.utm_content ? `${otherAd} (${contact.utm_content})` : otherAd
  const referrer = typeof contact.visit_referrer === 'string' ? contact.visit_referrer : ''
  const landing = typeof contact.visit_landing_path === 'string' ? contact.visit_landing_path : ''
  const landedOn = landing ? `landed on ${landing}` : ''
  const host = referrer ? hostOf(referrer) : null
  if (host) {
    if (OWN_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) {
      return landedOn ? `Website, ${landedOn}` : 'Website'
    }
    for (const [re, name] of KNOWN) {
      if (re.test(host)) return landedOn ? `${name}, ${landedOn}` : name
    }
    return landedOn ? `${host}, ${landedOn}` : host
  }
  if (landing) return `Direct link to ${landing}`
  return null
}

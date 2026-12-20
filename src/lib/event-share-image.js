// EVENTSHARE.1 — the generated share card for an event with no hero image:
// the event's name, its day and time, where it is, and the studio's or
// host's name, logo and accent colour, 1200 × 630.
//
// It is drawn by next/og (ImageResponse) from the element this file builds.
// Two things about that renderer decide the rules here:
//
//   - It fetches what it cannot draw. A character its bundled font (Geist)
//     has no glyph for sends it to Google Fonts, and an emoji to a CDN, at
//     request time. `cardText` keeps only the characters the bundled font was
//     seen to draw with no request (Latin, Latin-1, Latin Extended-A and the
//     common punctuation), so the card never waits on, or leaks a title to,
//     another service. A name with none of those left shows the brand alone.
//   - It fetches an <img> by its address. A logo is an address an operator
//     saved, so it is drawn only when it lives in this project's own Storage
//     (`ownStorageUrl`), is read here with a deadline and a size limit, and
//     is handed to the renderer as bytes. Any other logo is left off: the
//     brand's name is on the card either way.
//
// The day and the time need no zone maths: race_date is a calendar day and a
// session's start_time is the studio's own wall clock.
//
// No JSX: this stays a plain .js module a test can import.

import { createElement as h } from 'react'
import { formatEventTime } from './public-events'
import { pickAudienceVenueName } from './event-comms-location'
import { SHARE_IMAGE_SIZE } from './event-share'

const HEX = /^#[0-9a-fA-F]{6}$/
const NEUTRAL_ACCENT = '#FFFFFF'
export const LOGO_MAX_BYTES = 1024 * 1024
export const LOGO_TIMEOUT_MS = 3000
const LOGO_TYPES = new Set(['image/png', 'image/jpeg'])

// Characters the bundled font draws without a request (see the header):
// Basic Latin, Latin-1 and Latin Extended-A, and the common punctuation,
// LESS the code points in those ranges the font has no glyph for (each one
// sends the renderer to Google Fonts): the grave and acute accents on their
// own, and eleven Latin Extended-A letters. The list is not taken on trust:
// event-share-image.test.js draws every character this keeps with every
// outside request refused, so a font update that loses a glyph fails there.
const NOT_DRAWABLE = /[^\u0020-\u007E\u00A0-\u017F\u2013\u2014\u2018\u2019\u201C\u201D\u2026\u2039\u203A\u20AC\u2122\u2116]|[\u0060\u00B4\u0114\u0115\u012C\u012D\u0138\u013F\u0140\u0149\u014E\u014F\u017F]/g
// A soft hyphen is an invisible break hint: it goes, and leaves no gap.
const SOFT_HYPHEN = /\u00AD/g

/** Text the card can draw: other characters dropped, spaces collapsed, cut at `max`. */
export function cardText(value, max = 120) {
  const s = String(value || '').normalize('NFC').replace(SOFT_HYPHEN, '').replace(NOT_DRAWABLE, ' ').replace(/\s+/g, ' ').trim()
  return s.length > max ? `${s.slice(0, max - 1).trim()}…` : s
}

/** "2026-07-12" → "Sunday 12 July 2026". A `date` column is a calendar day:
 *  anchored at noon UTC so no zone can move it (as formatEventDate does). */
export function cardDate(isoDate) {
  const iso = String(isoDate || '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return ''
  const d = new Date(`${iso}T12:00:00Z`)
  if (Number.isNaN(d.getTime())) return ''
  // Built from parts: the joining punctuation differs between ICU versions.
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    .formatToParts(d).map((x) => [x.type, x.value]))
  return `${p.weekday} ${p.day} ${p.month} ${p.year}`
}

/** The event's accent, else its host's, else white. */
export function cardAccent(event) {
  for (const v of [event?.accent_hex, event?.host?.accent_hex]) {
    const s = String(v || '').trim()
    if (HEX.test(s)) return s
  }
  return NEUTRAL_ACCENT
}

/**
 * What the card says, as plain strings (the test reads these).
 * @param {{ event: object, brand: string }} args
 */
export function shareCardModel({ event, brand }) {
  const date = cardDate(event?.race_date)
  const time = formatEventTime(event)
  return {
    brand: cardText(brand, 60),
    title: cardText(event?.name, 90),
    when: [date, time].filter(Boolean).join(' · '),
    venue: cardText(pickAudienceVenueName({ venueName: event?.venue_name, eventLocation: event?.locations }), 70),
    accent: cardAccent(event),
  }
}

const titleSize = (title) => (title.length <= 26 ? 92 : title.length <= 48 ? 72 : 56)

/**
 * The element ImageResponse draws. Every box with more than one child is a
 * flex box (the renderer requires it).
 * @param {{ event: object, brand: string, logoDataUri?: string|null }} args
 */
export function shareCardElement({ event, brand, logoDataUri = null }) {
  const m = shareCardModel({ event, brand })
  return h('div', {
    style: {
      width: '100%', height: '100%', display: 'flex', flexDirection: 'row',
      backgroundColor: '#000000', color: '#FFFFFF',
    },
  },
    h('div', { style: { width: 20, height: '100%', backgroundColor: m.accent } }),
    h('div', {
      style: {
        display: 'flex', flexDirection: 'column', justifyContent: 'space-between',
        flexGrow: 1, padding: '64px 72px',
      },
    },
      h('div', { style: { display: 'flex', flexDirection: 'row', alignItems: 'center' } },
        logoDataUri ? h('img', { src: logoDataUri, height: 64, style: { height: 64, maxWidth: 360, objectFit: 'contain', marginRight: 24 } }) : null,
        m.brand ? h('div', { style: { fontSize: 34, color: '#D4D4D4' } }, m.brand) : null),
      h('div', { style: { display: 'flex', fontSize: titleSize(m.title), lineHeight: 1.1, letterSpacing: -1 } }, m.title || m.brand),
      h('div', { style: { display: 'flex', flexDirection: 'column' } },
        m.when ? h('div', { style: { fontSize: 40, color: m.accent } }, m.when) : null,
        m.venue ? h('div', { style: { fontSize: 32, color: '#D4D4D4', marginTop: 12 } }, m.venue) : null)))
}

/** Is this address a public object in this project's own Storage? */
export function ownStorageUrl(url) {
  try {
    const own = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL || '')
    const u = new URL(String(url || ''))
    return u.protocol === 'https:' && u.origin === own.origin && u.pathname.startsWith('/storage/v1/object/public/')
  } catch {
    return false
  }
}

/**
 * The logo as a data: address the renderer needs no request for, or null:
 * not ours, not a PNG or JPEG, too large, slow, redirected or unreadable.
 * Never throws: a card without a logo beats no card.
 * @param {string|null} logoUrl
 * @param {{ fetchImpl?: typeof fetch }} [opts]
 */
export async function loadOwnLogoDataUri(logoUrl, { fetchImpl = fetch } = {}) {
  if (!ownStorageUrl(logoUrl)) return null
  try {
    const res = await fetchImpl(logoUrl, { redirect: 'error', signal: AbortSignal.timeout(LOGO_TIMEOUT_MS) })
    if (!res.ok) return null
    const type = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
    if (!LOGO_TYPES.has(type)) return null
    if (Number(res.headers.get('content-length')) > LOGO_MAX_BYTES) return null
    const bytes = Buffer.from(await res.arrayBuffer())
    if (bytes.length === 0 || bytes.length > LOGO_MAX_BYTES) return null
    return `data:${type};base64,${bytes.toString('base64')}`
  } catch {
    return null
  }
}

export { SHARE_IMAGE_SIZE }

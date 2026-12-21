// HOSTPORTAL.4 — source-tagged share links for a host's event page. Each
// token is a plain utm_source word that event-attribution.js already accepts
// as a source and labels for Insights (event-share-links.test.js pins that),
// so a booking that came through "Copy a link for Instagram" is reported as
// Instagram even when an in-app browser drops the referrer.
import { whatsappShareUrl } from '@shared/brief-view'

export const SHARE_SOURCES = [
  { token: 'instagram', label: 'Instagram' },
  { token: 'whatsapp', label: 'WhatsApp' },
  { token: 'facebook', label: 'Facebook' },
  { token: 'tiktok', label: 'TikTok' },
  { token: 'x', label: 'X' },
  { token: 'linkedin', label: 'LinkedIn' },
]

// The QR code on a poster: its scans show up as their own source.
export const QR_SOURCE = 'qr'

/** `url` with utm_source=<source> set (replacing one; query and hash kept). Unparseable input comes back unchanged. */
export function taggedEventUrl(url, source) {
  try {
    const u = new URL(url)
    u.searchParams.set('utm_source', source)
    return u.toString()
  } catch {
    return url
  }
}

// EVENTCONFIRM.1 — the confirmed page's share and map links. All three are
// built from PUBLIC facts only (the event's name, its calendar day, its page
// and its venue address): never a name, an email, a registration id or a token.

/** The event's own public page on a base URL (`https://host`, no trailing slash needed). */
export function eventPublicUrl(baseUrl, slug) {
  if (!slug) return null
  return `${String(baseUrl || '').replace(/\/+$/, '')}/event/${encodeURIComponent(slug)}`
}

/** What a share says: "<event> · <day>" then the link on its own line. */
export function eventShareText({ name, dateLabel, url }) {
  const title = [String(name || '').trim(), String(dateLabel || '').trim()].filter(Boolean).join(' · ')
  return [title, url].filter(Boolean).join('\n')
}

/**
 * A wa.me share link (the person picks the chat; nothing is sent by us). The
 * link inside carries utm_source=whatsapp, so a booking that comes back
 * through it is reported as WhatsApp. null without a URL.
 */
export function eventWhatsappShareUrl({ name, dateLabel, url }) {
  if (!url) return null
  // The wa.me link itself is the one builder in shared/brief-view.js.
  return whatsappShareUrl(eventShareText({ name, dateLabel, url: taggedEventUrl(url, 'whatsapp') }))
}

/** A maps search for a venue ADDRESS; null for none. The address is the only input. */
export function mapsSearchUrl(address) {
  const q = typeof address === 'string' ? address.trim() : ''
  if (!q) return null
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`
}

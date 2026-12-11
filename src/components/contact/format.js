// CC.1 — presentation-format helpers extracted from
// /contacts/[id]/page.js so the contact section components
// (GlofoxProfileCard, the rails, the page itself) share one copy.
// Pure formatting only — no data access.

import { formatRecordTime, formatRecordDay } from '@/lib/record-time'

export function relativeTime(iso) {
  if (!iso) return null
  const ms = Date.now() - new Date(iso).getTime()
  if (!Number.isFinite(ms)) return null
  const abs = Math.abs(ms)
  const future = ms < 0
  const days = Math.floor(abs / 86_400_000)
  if (days < 1) {
    const hours = Math.floor(abs / 3_600_000)
    if (hours < 1) return future ? 'in a moment' : 'just now'
    return future ? `in ${hours}h` : `${hours}h ago`
  }
  if (days < 30) return future ? `in ${days}d` : `${days}d ago`
  const months = Math.floor(days / 30.44)
  return future ? `in ${months}mo` : `${months}mo ago`
}

export function formatMoney(cents, currency) {
  if (!Number.isFinite(cents)) return null
  const amount = cents / 100
  // Currency code → symbol map covers the common ones; falls back
  // to the code itself prefixed if unknown.
  const SYM = { EUR: '€', GBP: '£', USD: '$' }
  const sym = SYM[currency] || (currency ? `${currency} ` : '€')
  return sym + amount.toLocaleString('en-IE', { maximumFractionDigits: 0 })
}

// CONTACTDATES.1 — "14 Jul 2026" on the clock of the record's studio (`zone`),
// so the day is the studio's whatever zone the server or the viewer is in. No
// zone is the platform's clock, never the machine's; a plain calendar date
// ("2026-07-14") is written as it is. Null for nothing or an unreadable value.
export function formatDate(iso, zone = null) {
  return formatRecordDay(iso, zone)
}

// CONTACTDATES.1 — "14 Jul, 23:30": a day and a time on the studio's clock (the
// contact page's WhatsApp card), with the zone named only for a viewer in
// another zone (TZ.16). Empty for nothing, as the card wrote before.
const SHORT_DATE_TIME = Object.freeze({ day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
export function formatShortDateTime(iso, zone, viewerZone = null) {
  if (!iso) return ''
  return formatRecordTime(iso, zone, SHORT_DATE_TIME, 'en-IE', viewerZone)
}

// "HH:MM(:SS)" wall-clock → "H:MM AM/PM".
export function formatTime(time) {
  if (!time) return ''
  const [h, m] = time.split(':')
  const hour = parseInt(h)
  const ampm = hour >= 12 ? 'PM' : 'AM'
  const h12 = hour % 12 || 12
  return `${h12}:${m} ${ampm}`
}

/**
 * TZ.16 (D3 = A) — the "Next: Thu 9 Oct" chip on the deal card, the pipeline
 * drawer and the contact header, in the studio's zone; the zone's abbreviation
 * follows only when it differs from the viewer's.
 * @param {string} iso
 * @param {string} zone the studio's zone
 * @param {string|null} [viewerZone]
 */
export function nextClassLabel(iso, zone, viewerZone = null) {
  return formatRecordTime(new Date(iso), zone, { weekday: 'short', day: 'numeric', month: 'short' }, 'en-IE', viewerZone)
}

// @ts-check
// HIREFEE.1 — the venue hire fee emails: a receipt when the fee is taken, and
// a "pay it on Billing" note when it could not be. Pure builders in the
// pattern of host-onboarding-email.js: no IO, no host or gym name hard-coded.
// The brand comes from resolveHostOrgBrand (the host's organisation) and
// floors on the platform name.

import { PLATFORM_NAME } from './brand-name'
import { formatInZone } from './location-time'

const escapeHtml = (/** @type {unknown} */ s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  /** @type {Record<string,string>} */ ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
))

/** @typedef {{ name?: string, shortName?: string }|null|undefined} Brand */

/**
 * Money as `€150.00`. Two decimals always: a receipt shows the exact charge.
 * @param {number} cents
 * @param {string} [currency]
 */
export function formatFeeAmount(cents, currency = 'eur') {
  const symbol = String(currency || 'eur').toLowerCase() === 'eur' ? '€' : `${String(currency).toUpperCase()} `
  return `${symbol}${((Number(cents) || 0) / 100).toLocaleString('en-IE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

/**
 * The event date in the venue studio's zone, e.g. "Saturday 5 December 2026".
 * A bare date (YYYY-MM-DD) is a calendar day, not an instant: read at noon UTC
 * so no zone can move it. Empty when there is no usable date.
 * @param {string|null|undefined} raceDate
 * @param {string} zone
 */
export function formatEventDate(raceDate, zone) {
  // race_date is a calendar DATE, not an instant: no zone shift is applied to a bare date, on purpose.
  if (!raceDate) return ''
  const s = String(raceDate)
  const instant = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T12:00:00Z`) : new Date(s)
  if (Number.isNaN(instant.getTime())) return ''
  const tz = /^\d{4}-\d{2}-\d{2}$/.test(s) ? 'UTC' : zone
  return formatInZone(instant, tz, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
}

/** @param {Brand} brand */
const brandName = (brand) => brand?.name || brand?.shortName || PLATFORM_NAME
/** @param {Brand} brand */
const wordmark = (brand) => brand?.shortName || brand?.name || PLATFORM_NAME

/**
 * @param {{ brand: Brand, body: string }} args  body is already-escaped HTML
 */
function shell({ brand, body }) {
  return `<!DOCTYPE html>
<html>
<body style="margin:0;padding:0;background:#f4f4f4;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#111827;">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;overflow:hidden;">
    <div style="background:#111827;padding:24px;text-align:center;">
      <span style="color:#ffffff;font-weight:700;letter-spacing:2px;font-size:18px;">${escapeHtml(wordmark(brand))}</span>
    </div>
    <div style="padding:28px;">
${body}
    </div>
  </div>
</body>
</html>`
}

/** @param {{ hostName?: string|null, eventName?: string|null, amountCents: number, currency?: string, eventDate?: string }} d */
function details({ eventName, amountCents, currency, eventDate }) {
  const rows = [
    ['Event', escapeHtml(eventName || 'Your event')],
    ...(eventDate ? [['Date', escapeHtml(eventDate)]] : []),
    ['Venue hire fee', escapeHtml(formatFeeAmount(amountCents, currency))],
  ]
  return `<table style="border-collapse:collapse;margin:0 0 16px;font-size:15px;">${rows.map(([k, v]) => `<tr><td style="padding:4px 16px 4px 0;color:#6b7280;">${k}</td><td style="padding:4px 0;font-weight:600;">${v}</td></tr>`).join('')}</table>`
}

/** @param {Brand} brand */
export function hireFeeReceiptSubject(brand = null) {
  return `Receipt: venue hire fee paid (${brandName(brand)})`
}

/**
 * Receipt: the fee was taken.
 * @param {{ hostName?: string|null, eventName?: string|null, eventDate?: string, amountCents: number, currency?: string, brand?: Brand }} args
 */
export function renderHireFeeReceiptEmail({ hostName, eventName, eventDate = '', amountCents, currency = 'eur', brand = null }) {
  return shell({
    brand,
    body: `      <p style="margin:0 0 12px;">Hi ${escapeHtml(hostName || 'there')},</p>
      <p style="margin:0 0 16px;line-height:1.6;">Thank you. The venue hire fee for your event with ${escapeHtml(brandName(brand))} has been taken from your card on file.</p>
      ${details({ eventName, amountCents, currency, eventDate })}
      <p style="margin:16px 0 0;font-size:13px;color:#6b7280;line-height:1.6;">Keep this email as your receipt.</p>`,
  })
}

/** @typedef {'no_card'|'declined'|'in_doubt_timeout'} OutstandingReason */

/** @param {OutstandingReason} reason */
function outstandingLead(reason) {
  if (reason === 'declined') return 'Your card was declined when we tried to take the venue hire fee for your event.'
  if (reason === 'in_doubt_timeout') return 'The venue hire fee for your event has not been taken.'
  // no_card: also used when the card on the fee no longer matches the host's
  // current card, so it must read right for a host with no card and one who
  // has changed card.
  return 'We could not take the venue hire fee for your event from a card on file. Please check your card on the Billing page and pay there.'
}

/** @param {OutstandingReason} reason @param {Brand} brand */
export function hireFeeOutstandingSubject(reason, brand = null) {
  return reason === 'declined'
    ? `Your card was declined: venue hire fee (${brandName(brand)})`
    : `Action needed: venue hire fee (${brandName(brand)})`
}

/**
 * The fee could not be taken: ask the host to pay on Billing.
 * @param {{ hostName?: string|null, eventName?: string|null, eventDate?: string, amountCents: number, currency?: string, reason: OutstandingReason, billingUrl: string, brand?: Brand }} args
 */
export function renderHireFeeOutstandingEmail({ hostName, eventName, eventDate = '', amountCents, currency = 'eur', reason, billingUrl, brand = null }) {
  const payLine = reason === 'in_doubt_timeout'
    ? 'You can pay it on the Billing page.'
    : 'You can pay it on the Billing page, and it only takes a moment.'
  return shell({
    brand,
    body: `      <p style="margin:0 0 12px;">Hi ${escapeHtml(hostName || 'there')},</p>
      <p style="margin:0 0 16px;line-height:1.6;">${escapeHtml(outstandingLead(reason))}</p>
      ${details({ eventName, amountCents, currency, eventDate })}
      <p style="margin:0 0 16px;line-height:1.6;">${payLine}</p>
      <p style="text-align:center;margin:24px 0;">
        <a href="${escapeHtml(billingUrl)}" style="display:inline-block;background:#111827;color:#ffffff;text-decoration:none;padding:12px 28px;border-radius:8px;font-weight:600;">Go to Billing</a>
      </p>`,
  })
}

/**
 * Ops alert copy: what a person at the studio needs to know.
 * @param {{ eventName?: string|null, amountCents: number, currency?: string, reason: OutstandingReason, feeId: string, failureMessage?: string|null, hostEmailed?: boolean }} args
 * @returns {{ subject: string, htmlBody: string, pushBody: string }}
 */
export function buildHireFeeOpsAlert({ eventName, amountCents, currency = 'eur', reason, feeId, failureMessage = null, hostEmailed = true }) {
  const name = eventName || 'an event'
  const amount = formatFeeAmount(amountCents, currency)
  const what = reason === 'declined'
    ? 'the host\'s card was declined'
    : reason === 'in_doubt_timeout'
      ? 'the charge could not be confirmed. Check the fee in Stripe before retrying, so the host is not charged twice'
      : 'there was no usable card on file'
  const subject = `Venue hire fee outstanding: ${name} (${amount})`
  const htmlBody = `<p>The venue hire fee of <strong>${escapeHtml(amount)}</strong> for <strong>${escapeHtml(name)}</strong> is outstanding: ${escapeHtml(what)}.</p>`
    + (reason === 'in_doubt_timeout' ? '<p>A person should check the fee in Stripe before retrying.</p>' : (hostEmailed ? '<p>The host has been emailed a link to pay on their Billing page.</p>' : '<p>The host could not be emailed, so they have not been sent a link to pay. Someone needs to contact them.</p>'))
    + (failureMessage ? `<p style="color:#6b7280;">Detail: ${escapeHtml(failureMessage)}</p>` : '')
    + `<p style="color:#6b7280;font-size:12px;">Fee ${escapeHtml(feeId)}</p>`
  const pushBody = reason === 'in_doubt_timeout'
    ? `${name}: check the ${amount} fee in Stripe before retrying`
    : `${name}: ${amount} fee outstanding`
  return { subject, htmlBody, pushBody }
}

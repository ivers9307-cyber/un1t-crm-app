// HIREFEE.1 — small display helpers for the host Billing page. No imports from
// server-only modules (src/lib/host-portal.js is server-side), so client
// components can use these.

/** Money as the portal shows it: "€150.00". */
export function formatBillingMoney(cents, currency) {
  const n = (Number(cents) || 0) / 100
  try {
    return new Intl.NumberFormat('en-IE', { style: 'currency', currency: (currency || 'EUR').toUpperCase() }).format(n)
  } catch {
    return `€${n.toFixed(2)}`
  }
}

/** "Sat 12 Dec" from a plain date ("2026-12-12"); the date has no time zone. */
export function formatBillingDate(isoDate) {
  if (typeof isoDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return ''
  const d = new Date(`${isoDate}T12:00:00Z`)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleDateString('en-IE', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).replace(',', '')
}

const BRANDS = { visa: 'Visa', mastercard: 'Mastercard', amex: 'American Express', discover: 'Discover', diners: 'Diners Club', jcb: 'JCB', unionpay: 'UnionPay' }

/** "Visa" from Stripe's lowercase brand; an unknown brand is title-cased, none is "Card". */
export function cardBrandLabel(brand) {
  if (!brand) return 'Card'
  return BRANDS[brand] || brand.charAt(0).toUpperCase() + brand.slice(1)
}

/** "08/28" */
export function cardExpiry(month, year) {
  return `${String(month).padStart(2, '0')}/${String(year).slice(-2)}`
}

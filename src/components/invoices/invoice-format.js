// Words, dates and sums shared by the parts of the Invoices screen.

// INVOICES.3 — friendly labels for the category dropdown. Keys
// match the enum in INVOICE_CATEGORIES exactly; the underscore →
// space + Title Case mapping is done here so the UI stays readable.
export const CATEGORY_LABEL = {
  utilities: 'Utilities',
  cleaning: 'Cleaning',
  equipment: 'Equipment',
  marketing: 'Marketing',
  insurance: 'Insurance',
  rent: 'Rent',
  maintenance: 'Maintenance & Repairs',
  professional_services: 'Professional services',
  staff_training: 'Staff training',
  office_supplies: 'Office supplies',
  software: 'Software & subscriptions',
  bank_fees: 'Bank & merchant fees',
  other: 'Other',
}

// Human-friendly labels for bulk-action outcome keys in the summary.
export const OUTCOME_LABEL = {
  ok: 'sent',
  extracted: 'read',
  linked: 'linked to Xero',
  already_in_xero: 'already in Xero',
  queued: 'queued',
  skipped: 'skipped',
  failed: 'failed',
  rejected: 'rejected',
}

export const SOURCE_TYPE_LABEL = {
  supplier_email: 'Supplier email',
  contractor_invoice: 'Contractor invoice',
  fte_expense_item: 'Employee expense',
  card_receipt: 'Company-card receipt',
  car_document: 'Car document',
}

// XERO-WEBHOOK.1 — Xero invoice Status → friendly label for the
// payment line shown on a forwarded bill.
export const XERO_STATUS_LABEL = {
  DRAFT: 'Draft in Xero',
  SUBMITTED: 'Submitted for approval',
  AUTHORISED: 'Awaiting payment',
  PAID: 'Paid',
  VOIDED: 'Voided',
  DELETED: 'Deleted',
}

// INVOICES — order-insensitive comparison for the edit form's dirty
// check. extracted_fields is stored as jsonb, which normalises (re-
// orders) object keys on round-trip, so a plain JSON.stringify compare
// reports a saved row as still "dirty" and leaves Approve disabled.
// Canonicalise (recursively sort object keys; preserve array order)
// before comparing so only real value changes count as dirty.
function canonicaliseFields(v) {
  if (Array.isArray(v)) return v.map(canonicaliseFields)
  if (v && typeof v === 'object') {
    return Object.keys(v).sort().reduce((o, k) => { o[k] = canonicaliseFields(v[k]); return o }, {})
  }
  return v
}
export function fieldsEqual(a, b) {
  return JSON.stringify(canonicaliseFields(a)) === JSON.stringify(canonicaliseFields(b))
}

export function formatBytes(n) {
  if (!n) return null
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

export function formatDateTime(s) {
  if (!s) return 'an unknown time'
  try {
    return new Date(s).toLocaleString('en-IE', { dateStyle: 'medium', timeStyle: 'short' })
  } catch { return s }
}

// INVSCREEN.1 — the list route's own maximum. It used to be left at the
// default 100, which silently hid the oldest rows of a long queue.
export const LIST_LIMIT = 500
// What a row is worth, for the list: the total with its currency, or nothing
// when it has not been read.
export function rowAmount(row) {
  const total = Number(row?.extracted_fields?.total)
  if (!row?.extracted_fields || !Number.isFinite(total)) return null
  const currency = String(row.extracted_fields.currency || 'EUR').toUpperCase()
  try {
    return new Intl.NumberFormat('en-IE', { style: 'currency', currency }).format(total)
  } catch {
    return `${total.toFixed(2)} ${currency}`
  }
}

// MOBILE-CONTACTS.1 — the nine lead sources every studio offers, and the
// words they are shown in. Pure, no imports, so the server, the web forms and
// the staff phone all read one list.
//
// They lived in src/lib (schemas.js held the list, lead-source-vocabulary.js
// the labels), which the phone cannot import. The phone's add and edit contact
// forms need them for the same reason the web's ContactForm does: a studio's
// full vocabulary comes from GET /api/locations/[id]/lead-sources, and when
// that cannot answer the form still has to offer something to pick from.
// src/lib/schemas.js and src/lib/lead-source-vocabulary.js re-export these, so
// there is one list, not two that could drift.
//
// A vocabulary, not a validator: leadSourceSchema (src/lib/schemas.js) accepts
// any slug, and a studio adds its own values on top of these.

export const DEFAULT_LEAD_SOURCES = Object.freeze([
  'booking', 'meta', 'tiktok', 'walkin', 'referral', 'website', 'whatsapp', 'classpass', 'other',
])

// The display labels the nine have always had in ContactForm / AudienceBuilder.
export const LEAD_SOURCE_LABELS = Object.freeze({
  booking: 'Booking',
  meta: 'Meta (Facebook/Instagram)',
  tiktok: 'TikTok',
  walkin: 'Walk-in',
  referral: 'Referral',
  website: 'Website',
  whatsapp: 'WhatsApp',
  classpass: 'ClassPass',
  other: 'Other',
})

// The label for a value: the nine's own words, the value itself otherwise.
export function leadSourceLabel(value) {
  const v = typeof value === 'string' ? value : ''
  return LEAD_SOURCE_LABELS[v.trim().toLowerCase()] || v
}

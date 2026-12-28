// heard-from — HEARDFROM.1: "How did you hear about us?" on the paid trial form.
//
// An ad platform's count of its own sales is a claim. This is the buyer's own
// answer, a second read that does not depend on a cookie or a link tag: a
// person who saw a TikTok ad and came back later through a search still says
// TikTok here. The question is optional and never blocks a sale: an answer
// that is not on the list is dropped, not refused.
//
// Stored on the purchase's measurement record (trial_purchases.attribution,
// key `heard_from`). No server-only imports: the form reads the same list.

export const HEARD_FROM_OPTIONS = Object.freeze([
  Object.freeze({ value: 'instagram', label: 'Instagram' }),
  Object.freeze({ value: 'facebook', label: 'Facebook' }),
  Object.freeze({ value: 'tiktok', label: 'TikTok' }),
  Object.freeze({ value: 'google', label: 'Google search' }),
  Object.freeze({ value: 'friend', label: 'A friend or a member' }),
  Object.freeze({ value: 'walked_past', label: 'Walked or drove past' }),
  Object.freeze({ value: 'other', label: 'Somewhere else' }),
])

const VALUES = new Set(HEARD_FROM_OPTIONS.map((o) => o.value))

/** The answer as one of the list's values, or null when blank or not on it. */
export function normalizeHeardFrom(value) {
  const v = typeof value === 'string' ? value.trim().toLowerCase() : ''
  return VALUES.has(v) ? v : null
}

// Event checkout discount codes (EVENTS-PROMO.1). Validation + discount maths,
// and the claim that takes one use of a code (unit-tested). The DB load lives in
// the public register route (the only caller that applies a code).

/** Canonical form for storage + lookup: trimmed, uppercased. */
export function normalizeCode(code) {
  return String(code || '').trim().toUpperCase()
}

/**
 * Cents off a given order total. Percent → floor(order × value%); fixed →
 * value cents. Never negative, never more than the order (a discount can zero
 * an order but not create a credit). `code` is a promo_codes row.
 */
export function computeDiscountCents(code, orderCents) {
  const order = Math.max(0, Math.trunc(Number(orderCents) || 0))
  if (!code || order === 0) return 0
  let d = 0
  if (code.discount_type === 'percent') {
    d = Math.floor((order * (Number(code.discount_value) || 0)) / 100)
  } else if (code.discount_type === 'fixed') {
    d = Math.trunc(Number(code.discount_value) || 0)
  }
  return Math.max(0, Math.min(d, order))
}

/**
 * Returns null when the code may be applied, else a customer-facing reason.
 * The redemption cap here judges the row AS READ, so on its own it is only an
 * early refusal: the limit is enforced by claimPromoRedemption below, which
 * takes the use with a conditional update before the discount is granted.
 * @param {object} code  promo_codes row (already loaded for this location)
 * @param {{eventId?:string, nowMs?:number, isMemberOrder?:boolean}} ctx
 */
export function promoCodeError(code, { eventId, nowMs = Date.now(), isMemberOrder = false } = {}) {
  if (!code) return 'That code isn’t valid.'
  if (!code.active) return 'That code is no longer active.'
  if (code.expires_at && new Date(code.expires_at).getTime() < nowMs) return 'That code has expired.'
  if (code.event_id && code.event_id !== eventId) return 'That code doesn’t apply to this event.'
  if (code.member_only && !isMemberOrder) return 'That code is for members only.'
  if (code.max_redemptions != null && Number(code.redeemed_count) >= Number(code.max_redemptions)) {
    return 'That code has reached its limit.'
  }
  return null
}

const CLAIM_COLUMNS = 'id, event_id, discount_type, discount_value, max_redemptions, redeemed_count, member_only, expires_at, active'
// Each lost attempt means another registration took a use in between.
const CLAIM_ATTEMPTS = 6

/**
 * Take one use of a code. The update moves redeemed_count from the value read
 * to that value + 1 ONLY where the row still holds the value read and is still
 * under its limit, so registrations that arrive together can never both take
 * the last use. A write that matched no row lost to another registration: the
 * code is read again, judged again (promoCodeError) and the claim retried.
 *
 * A capped code that could not be claimed is refused: `error` is the
 * customer-facing reason, or `unavailable` when the database could not answer
 * (try again). An unlimited code has no limit to protect, so a claim that could
 * not be written lets the booking through uncounted (`counted: false`).
 * @param {object} db
 * @param {object} code  promo_codes row as loaded for this location
 * @param {{eventId?:string, nowMs?:number, isMemberOrder?:boolean}} ctx  as promoCodeError
 * @returns {Promise<{ok:true, counted:boolean}|{ok:false, error?:string, unavailable?:boolean}>}
 */
export async function claimPromoRedemption(db, code, ctx = {}) {
  let current = code
  const notWritten = () => (current?.max_redemptions != null ? { ok: false, unavailable: true } : { ok: true, counted: false })
  for (let attempt = 0; attempt < CLAIM_ATTEMPTS; attempt++) {
    const refusal = promoCodeError(current, ctx)
    if (refusal) return { ok: false, error: refusal }
    const seen = Number(current.redeemed_count) || 0
    const { data, error } = await db.from('promo_codes')
      .update({ redeemed_count: seen + 1 })
      .eq('id', current.id)
      .eq('redeemed_count', seen)
      .or(`max_redemptions.is.null,max_redemptions.gt.${seen}`)
      .select('id')
    if (error) return notWritten()
    if (Array.isArray(data) && data.length > 0) return { ok: true, counted: true }
    const { data: fresh, error: readErr } = await db.from('promo_codes').select(CLAIM_COLUMNS).eq('id', current.id).maybeSingle()
    if (readErr) return notWritten()
    current = fresh || null
  }
  return notWritten()
}

/**
 * Give back a use taken by claimPromoRedemption, for a registration that was
 * not kept. Conditional on the count read, like the claim; never below zero.
 * @returns {Promise<{ok:boolean, released?:boolean, error?:unknown}>}
 */
export async function releasePromoRedemption(db, codeId) {
  for (let attempt = 0; attempt < CLAIM_ATTEMPTS; attempt++) {
    const { data: row, error: readErr } = await db.from('promo_codes').select('id, redeemed_count').eq('id', codeId).maybeSingle()
    if (readErr) return { ok: false, error: readErr }
    const seen = Number(row?.redeemed_count) || 0
    if (!row || seen <= 0) return { ok: true, released: false }
    const { data, error } = await db.from('promo_codes')
      .update({ redeemed_count: seen - 1 })
      .eq('id', codeId)
      .eq('redeemed_count', seen)
      .select('id')
    if (error) return { ok: false, error }
    if (Array.isArray(data) && data.length > 0) return { ok: true, released: true }
  }
  return { ok: false, error: null }
}

// TRIALHAND.1 — the words for a paid trial that could not be put on the
// account, and the one place that recognises Glofox's "once per person"
// refusal. Pure, no IO: the card, the staff alert and the check before payment
// all read it, so they cannot disagree about which purchase is which.
//
// The refusal as Glofox sends it (three live sales to 26 Dec 2026): the
// purchase answers success:false with `message`
// THIS_MEMBERSHIP_CAN_ONLY_BE_PURCHASES_ONCE (Glofox's spelling) and no
// `message_code`. The processor stores it as
// `last_error = 'grant_refused: <that text>'` and again on `grant.error`.

/** 'grant_refused: NO_CREDITS' → { reason: 'grant_refused', detail: 'NO_CREDITS' } */
export function splitReviewError(lastError) {
  const s = String(lastError || '').trim()
  if (!s) return { reason: '', detail: '' }
  const i = s.indexOf(':')
  if (i < 0) return { reason: s, detail: '' }
  return { reason: s.slice(0, i).trim(), detail: s.slice(i + 1).trim() }
}

// Glofox's code in its own spelling or the corrected one, or the same words as
// a sentence, whatever the case.
const BOUGHT_ONCE = /CAN_ONLY_BE_PURCHASE[SD]_ONCE/
const saysBoughtOnce = (v) => typeof v === 'string' && BOUGHT_ONCE.test(v.toUpperCase().replace(/[^A-Z0-9]+/g, '_'))

/**
 * True when Glofox clearly refused the purchase because this person has
 * already had the plan. Takes a trial_purchases row (`last_error`, `grant`) or
 * a `last_error` string. Only a clear refusal counts: a purchase Glofox never
 * answered (`grant_unverified`) may be on the account, so it is never this.
 */
export function isBoughtOnceRefusal(rowOrError) {
  const row = rowOrError && typeof rowOrError === 'object' ? rowOrError : { last_error: rowOrError }
  const { reason, detail } = splitReviewError(row.last_error)
  if (reason !== 'grant_refused') return false
  const grant = row.grant && typeof row.grant === 'object' ? row.grant : {}
  return [detail, grant.glofox_message_code, grant.error].some(saysBoughtOnce)
}

/** Why the purchase stopped, for the card, in place of Glofox's code. */
export const BOUGHT_ONCE_WHY = 'Glofox refused the plan: it can be bought once per person, and this person has had it before.'

/** What staff can do about it. The CRM moves no money here: a person refunds. */
export const BOUGHT_ONCE_ADVICE = 'Glofox lets a person have this trial once, and a free trial counts, so a retry will be refused again. Either put a plan on their account by hand in Glofox and mark it granted, or refund the payment and mark it refunded. An owner can refund it from the order on the Orders page.'

/** The advice for a review row (or its `last_error`), or null when there is none to give. */
export function reviewAdvice(rowOrError) {
  return isBoughtOnceRefusal(rowOrError) ? BOUGHT_ONCE_ADVICE : null
}

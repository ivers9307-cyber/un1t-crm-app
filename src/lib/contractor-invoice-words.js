// CONTRINV.1 — the reason an approver starts from when the amount does not match
// the roster. It gives none of our figures: the contractor checks their own. The
// approver can change every word of it.
export const STANDARD_REJECT_REASON = "The hours don't match our records, please check and resubmit."

/** The starting reason for this invoice: the standard one only when it is true. */
export function startingRejectReason(comparison) {
  return comparison?.verdict === 'over' || comparison?.verdict === 'under' ? STANDARD_REJECT_REASON : ''
}

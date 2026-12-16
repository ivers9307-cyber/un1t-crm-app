// INCPLAN.2 — the pieces of the entered-figures store that the server and the plan page's forms
// share: how one figure is keyed, and the inputs route's words when a figure already held is sent
// without a reason. Pure: no imports, so client components can use it too.

/**
 * The key one entered figure is held under: `kind|location_id|period`, an empty studio for none. A
 * month_figure is held per measure too (`…|qualifying`), so a churn entry never replaces a
 * qualifying one for the same studio and month: pass the measure as the fourth argument.
 */
export function inputKey(kind, locationId, period, measure) {
  const key = `${kind}|${locationId ?? ''}|${period}`
  return measure ? `${key}|${measure}` : key
}

/** The key a stored row is held under (inputKey, with a month_figure's measure). */
export const rowInputKey = (row) => inputKey(row.kind, row.location_id, row.period, row.kind === 'month_figure' ? row.value?.measure : undefined)

/** writeInput's 422 when a figure already held (on any plan it goes to) is sent without a reason. */
export const REASON_NEEDED = 'Say why the figure changed'

/** writeInput's 422 when a month_figure comes without a reason: it is always entered by hand for a reason. */
export const MONTH_FIGURE_REASON_NEEDED = 'Say why this figure is entered by hand'

/**
 * The kinds one entry writes to every plan of the organisation that scores them (writeInput's
 * sharedTargets). The form picks its words for REASON_NEEDED by this: a shared figure may be held by
 * another plan, any other figure only by this one.
 */
export const SHARED_KINDS = ['cleanliness', 'event_cost', 'profit_gate']

/**
 * INCPLAN.3 — a base rise or a debt milestone entered by mistake is withdrawn by a new row whose value
 * is `{ withdrawn: true }` (always with a reason). It is the latest row, so it reads as not delivered /
 * not confirmed everywhere.
 */
export const WITHDRAWABLE_KINDS = ['base_rise', 'debt_milestone']
export const isWithdrawn = (row) => row?.value?.withdrawn === true

/** writeInput's 422 when a withdrawal comes without a reason. */
export const WITHDRAW_REASON_NEEDED = 'Say why it is withdrawn'

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
/** '2027-01' or '2027-01-01' → 'January 2027' (as the plan page's monthLabel). */
export const monthWords = (m) => `${MONTH_NAMES[Number(String(m).slice(5, 7)) - 1]} ${String(m).slice(0, 4)}`

/**
 * writeInput's 422 when an entry would change the pay of a locked month. Only the latest locked month
 * reopens, so the words say to reopen back to it: 'Reopen the months back to November 2026 first'.
 */
export const reopenFirst = (month) => `Reopen the months back to ${monthWords(month)} first`

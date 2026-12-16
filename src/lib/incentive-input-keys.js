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

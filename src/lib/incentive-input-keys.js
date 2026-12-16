// INCPLAN.2 — the pieces of the entered-figures store that the server and the plan page's forms
// share: how one figure is keyed, and the inputs route's words when a figure already held is sent
// without a reason. Pure: no imports, so client components can use it too.

/** The key one entered figure is held under: `kind|location_id|period`, an empty studio for none. */
export function inputKey(kind, locationId, period) {
  return `${kind}|${locationId ?? ''}|${period}`
}

/** writeInput's 422 when a figure already held (on any plan it goes to) is sent without a reason. */
export const REASON_NEEDED = 'Say why the figure changed'

/**
 * The kinds one entry writes to every plan of the organisation that scores them (writeInput's
 * sharedTargets). The form picks its words for REASON_NEEDED by this: a shared figure may be held by
 * another plan, any other figure only by this one.
 */
export const SHARED_KINDS = ['cleanliness', 'event_cost', 'profit_gate']

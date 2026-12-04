// MCPAGENT.2 — every job kind. A new kind module is added here once, and its
// key is added to the CHECK on agent_jobs.kind in a migration (jobs.test.js
// compares this list to the latest migration that sets the CHECK).

import todaysClasses from './todays-classes.js'
import salesBrief from './sales-brief.js'
import businessBrief from './business-brief.js'

/** @type {ReadonlyArray<ReturnType<typeof import('./define-job-kind.js').defineJobKind>>} */
export const JOB_KINDS = Object.freeze([
  todaysClasses,
  salesBrief,
  businessBrief,
])

export const JOB_KIND_KEYS = Object.freeze(JOB_KINDS.map((kind) => kind.key))

/**
 * BIZBRIEF.1 — the web permission a reader of this kind's brief must hold at
 * the studio on top of Contacts, or null. A key that names no kind in code has
 * none: nothing runs for it, and what it once stored is judged on Contacts.
 * @param {string | null | undefined} key
 * @returns {string | null}
 */
export function kindReaderPermission(key) {
  return JOB_KINDS.find((kind) => kind.key === key)?.readerPermission ?? null
}

/** The kind with this key, or `undefined`. */
export function jobKind(key) {
  return JOB_KINDS.find((kind) => kind.key === key)
}

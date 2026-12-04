// MCPWRITES.1 — turn the `{ status, body, kind }` answer of the shared
// time-off functions (src/lib/time-off-request.js, the web routes' own code)
// into a tool result. Not a tool (tests/agent-tools-guard.test.js NOT_TOOLS).
//
// A rule's refusal carries the CRM's own sentence and becomes a ToolRefusal
// the client can explain. A failed read or write (5xx), and a 400 whose text
// came from the database (`kind: 'raw'`), is a failed call: logged, generic to
// the client, never passed on. One 5xx is different: leave recorded for a
// colleague that exists as PENDING but could not be approved
// (`kind: 'recorded_pending'`). Something WAS written, so it is a conflict
// that says exactly that and names the request, never a clean failure the
// client would retry into a duplicate.

import { ToolRefusal } from './registry.js'

const CODE_BY_STATUS = { 403: 'forbidden', 404: 'not_found', 409: 'conflict' }

/**
 * @param {{ status: number, body: object, kind?: string }} result
 * @param {string} what for the thrown error, e.g. 'Failed to file the request'
 * @returns {object} the body of a 2xx answer
 */
export function timeOffBody(result, what) {
  const { status, body, kind } = result
  if (status >= 200 && status < 300) return body
  if (kind === 'recorded_pending') {
    const id = body?.data?.id
    throw new ToolRefusal('conflict', `${body.error}${id ? ` The pending request is ${id}.` : ''}`)
  }
  if (kind === 'raw' || status >= 500) throw new Error(`${what}: ${body?.error || status}`)
  throw new ToolRefusal(CODE_BY_STATUS[status] || 'invalid_input', body?.error || 'The request was refused.')
}

/** A time_off_requests row as a tool shows it (never the embedded profile row). */
export function timeOffRow(r) {
  return {
    id: r.id,
    profile_id: r.profile_id,
    type: r.type,
    status: r.status,
    start: r.start_date,
    end: r.end_date,
    days: r.total_days ?? null,
  }
}

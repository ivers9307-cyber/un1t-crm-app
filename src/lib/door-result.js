// DOORMODE.1 — what the door says after a scan or a tap. One answer per
// outcome, each with words and a tone (the tone picks a colour AND an icon;
// the title says it in text, so colour is never the only signal). Pure.
//
// A request that got no answer is never a success: it is 'queued' when the
// device kept it to send later, else 'failed'.

export const PAY_LABEL = {
  paid: 'Paid',
  free: 'Free',
  added: 'Added by host',
  refunded: 'Refunded',
  none: 'No payment recorded',
  pending: 'Not paid',
  cancelled: 'Cancelled',
}
export const PAY_TONE = { paid: 'ok', free: 'plain', added: 'plain', refunded: 'bad', none: 'plain', pending: 'bad', cancelled: 'bad' }

const R = (kind, tone, title, detail = null) => ({ kind, tone, title, detail })

/**
 * @param {{ status?: number, json?: object, network?: boolean, queued?: boolean, name?: string|null, at?: string|null }} outcome
 *   `at` is when an earlier check-in was made, already written in the studio's zone
 * @returns {{ kind: string, tone: 'ok'|'warn'|'bad', title: string, detail: string|null }}
 */
export function doorResult({ status = 0, json = null, network = false, queued = false, server = false, name = null, at = null } = {}) {
  if (queued) {
    // `server`: the request arrived and the server could not take it (5xx, 408, 429).
    const why = server ? 'The server could not take it just now: it will be sent again.' : 'No connection: it will send when the signal is back.'
    return R('queued', 'warn', 'Checked in — waiting to send', name ? `${name}. ${why}` : why)
  }
  if (server) return R('failed', 'bad', 'Could not check in', 'The server could not take it just now. Try again.')
  if (network) return R('failed', 'bad', 'Could not check in', 'No connection. Try again.')
  const data = json?.data || {}
  const who = data.name || name || null
  if (status >= 200 && status < 300 && json?.success !== false) {
    if (data.already_checked_in) return R('already', 'warn', 'Already checked in', [who, at ? `at ${at}` : null].filter(Boolean).join(' · ') || null)
    return R('checked_in', 'ok', who ? `${who} checked in` : 'Checked in')
  }
  const code = json?.code
  if (code === 'not_a_ticket' || code === 'bad_token') return R('not_a_ticket', 'bad', 'Not a ticket for this event')
  if (code === 'view_as') return R('view_as', 'bad', 'Not checked in', json?.error || 'Check-in is not available while viewing as a host.')
  if (code === 'not_checkable') {
    if (json?.status === 'pending_payment') return R('not_paid', 'bad', 'Not paid', who ? `${who}: this entry has not been paid for.` : 'This entry has not been paid for.')
    if (json?.status === 'cancelled') return R('cancelled', 'bad', 'Cancelled', who ? `${who}: this entry was cancelled.` : 'This entry was cancelled.')
    return R('refused', 'bad', 'Not checked in', json?.error || 'This entry cannot be checked in.')
  }
  if (status === 404) return R('not_found', 'bad', 'Not found', 'Nobody on this event matches that.')
  if (status === 401) return R('failed', 'bad', 'Could not check in', 'You are signed out. Sign in again.')
  if (status >= 400 && status < 500) return R('refused', 'bad', 'Not checked in', json?.error || 'That could not be checked in.')
  return R('failed', 'bad', 'Could not check in', 'Something went wrong. Try again.')
}

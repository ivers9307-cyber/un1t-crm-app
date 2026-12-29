// APPROVALSQ.4 — what a team-and-money card does when a person presses Approve
// or Decline on /approvals. Each entry calls the SAME route, with the same body,
// as the page that decides the item today; no route changes behaviour. The
// route's own error text is returned untouched so the card can show it.
//
// Result = { ok, error?, data?, status }. status 0 means no answer arrived.

import { withStudio } from '@/lib/approvals/studio-request'

const GENERIC_ERROR = 'Something went wrong. Please try again.'
const NETWORK_ERROR = 'Network error. Please try again.'

// `item` is the item the request is about: its studio (if it has one) goes out as
// x-active-location (APPROVALSQ.6), so the route judges it at that studio.
async function call(item, url, { method = 'POST', body, cache } = {}) {
  let res
  try {
    res = await fetch(url, withStudio(item, {
      method,
      ...(cache ? { cache } : {}),
      ...(body !== undefined ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
    }))
  } catch {
    return { ok: false, error: NETWORK_ERROR, status: 0 }
  }
  let json
  try {
    json = await res.json()
  } catch {
    return { ok: false, error: GENERIC_ERROR, status: res.status }
  }
  if (!res.ok || json?.success === false) {
    return { ok: false, error: json?.error || `Failed (HTTP ${res.status})`, data: json?.data, body: json, status: res.status }
  }
  // `body` is the whole answer: time-off approve puts `clashes` and a swap
  // conflict puts `code` + `conflicts` beside `data`, not inside it.
  return { ok: true, data: json?.data, body: json, status: res.status }
}

const orNull = (s) => (typeof s === 'string' && s.trim() ? s.trim() : null)

export const TEAM_ACTIONS = {
  fte_expenses: {
    approveLabel: 'Approve',
    declineLabel: 'Decline',
    reasonLabel: 'Reason for declining',
    reasonRequired: true,
    approve: (item) => call(item, `/api/expenses/${item.id}/approve`),
    decline: (item, reason) => call(item, `/api/expenses/${item.id}/decline`, { body: { reason: orNull(reason) } }),
    approvedText: 'Approved. It goes to the accountant queue.',
    declinedText: 'Declined. They can submit a new claim.',
    pageLabel: 'Expenses',
  },
  time_off_cancellations: {
    approveLabel: 'Cancel their leave',
    declineLabel: 'Keep their leave',
    approveConfirm: 'Cancel this approved leave?',
    reasonLabel: 'Note to them (optional)',
    reasonRequired: false,
    approve: (item) => call(item, `/api/schedule/time-off/${item.id}/cancel-request`, { body: { decision: 'approve', note: null } }),
    decline: (item, reason) => call(item, `/api/schedule/time-off/${item.id}/cancel-request`, { body: { decision: 'reject', note: orNull(reason) } }),
    approvedText: 'Leave cancelled. Any holiday days go back to their allowance.',
    declinedText: 'Kept. Their leave stays approved.',
    pageLabel: 'Time Off',
  },
  contractor_invoices: {
    approveLabel: 'Approve',
    declineLabel: 'Decline',
    reasonLabel: 'Reason for the contractor',
    reasonRequired: true,
    approve: (item) => call(item, `/api/invoices/${item.id}/approve`),
    // CONTRINV.1 — a third answer: approved, but with nothing sent to accounts.
    other: {
      label: 'Already paid',
      confirm: 'Mark this invoice as already paid? The contractor is told it is approved, and nothing goes to accounts or Xero.',
      run: (item) => call(item, `/api/invoices/${item.id}/already-paid`),
      doneText: 'Marked as already paid. No bill was sent to Xero.',
    },
    decline: (item, reason) => call(item, `/api/invoices/${item.id}/decline`, { body: { reason: orNull(reason) } }),
    approvedText: 'Approved. It goes to the accountant queue.',
    declinedText: 'Declined. The contractor has been told.',
    approvedTextWithWarnings: 'Approved.',
    declinedTextWithWarnings: 'Declined.',
    pageLabel: 'Invoices',
  },
  time_off: {
    approveLabel: 'Approve',
    declineLabel: 'Reject',
    reasonLabel: 'Note to them (optional)',
    reasonRequired: false,
    approve: (item) => call(item, `/api/schedule/time-off/${item.id}`, { method: 'PUT', body: { status: 'approved' } }),
    decline: (item, reason) => call(item, `/api/schedule/time-off/${item.id}`, { method: 'PUT', body: { status: 'rejected', review_note: orNull(reason) } }),
    approvedText: 'Approved.',
    declinedText: 'Rejected.',
    pageLabel: 'Time Off',
  },
  location_excuses: {
    approveLabel: 'Excuse them',
    declineLabel: 'They will use location',
    reasonRequired: false,
    declineConfirm: 'Press Confirm only when you have talked and they agreed. Their app then asks for location again.',
    approve: (item) => call(item, `/api/schedule/location-excuses/${item.id}`, { body: { decision: 'excuse' } }),
    decline: (item) => call(item, `/api/schedule/location-excuses/${item.id}`, { body: { decision: 'close' } }),
    approvedText: 'Excused. They clock in by hand from now on.',
    declinedText: 'Closed. Their app asks for location again.',
  },
  shift_swaps: {
    approveLabel: 'Approve',
    declineLabel: 'Reject',
    reasonLabel: 'Note to them (optional)',
    reasonRequired: false,
    approve: (item) => call(item, `/api/schedule/swaps/${item.id}`, { method: 'PUT', body: { status: 'approved' } }),
    decline: (item, reason) => call(item, `/api/schedule/swaps/${item.id}`, { method: 'PUT', body: { status: 'rejected', review_note: orNull(reason) } }),
    approvedText: 'Approved. The roster is updated.',
    declinedText: 'Rejected.',
    pageLabel: 'Swaps',
  },
}

// Follow-up helpers the three extra-step cards use.
export function loadInvoiceRosterCheck(item) {
  return call(item, `/api/invoices/${item.id}`, { method: 'GET', cache: 'no-store' })
}

export function unassignLeaveClashes(item, assignmentIds) {
  return call(item, `/api/schedule/time-off/${item.id}/unassign-clashes`, { body: { assignment_ids: assignmentIds } })
}

// The same approval, re-sent after the person has seen the conflicts.
export function approveSwapAnyway(item) {
  return call(item, `/api/schedule/swaps/${item.id}`, { method: 'PUT', body: { status: 'approved', confirm_conflicts: true } })
}

export const TEAM_LINK_ONLY_KEYS = ['invoices_queue', 'rosters', 'issues', 'hyrox_sessions']

export function isDecidableInPlace(providerKey) {
  return Object.prototype.hasOwnProperty.call(TEAM_ACTIONS, providerKey)
}

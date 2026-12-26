// NOTIF.3 — tests for the push data.type → mobile-route mapping.
// Pure (runs under vitest's node env like the other mobile/lib tests).
// Routes must point at screens that actually exist under mobile/app/;
// deep links only fire when the payload carries the entity id — a
// missing id falls back to the relevant inbox/list.

import { describe, it, expect } from 'vitest'
import { routeForNotification, teamApprovalRoute } from './notification-nav'

describe('routeForNotification', () => {
  it('deep-links when the payload carries the entity id', () => {
    expect(routeForNotification({ type: 'task_reminder', task_id: 't1' })).toBe('/tasks/t1')
    expect(routeForNotification({ type: 'booking_reminder', booking_id: 'b1' })).toBe('/bookings/b1')
    expect(routeForNotification({ type: 'lead_new', contact_id: 'c1' })).toBe('/contacts/c1')
    expect(routeForNotification({ type: 'whatsapp_inbound', conversation_id: 'w1' })).toBe('/whatsapp/w1')
    expect(routeForNotification({ type: 'whatsapp_agent_handoff', conversation_id: 'w2' })).toBe('/whatsapp/w2')
    expect(routeForNotification({ type: 'instagram_inbound', conversation_id: 'i1' })).toBe('/instagram/i1')
    expect(routeForNotification({ type: 'instagram_agent_handoff', conversation_id: 'i2' })).toBe('/instagram/i2')
    // EMAIL-INBOUND-PUSH.1 — inbound ticket mail opens the ticket thread.
    expect(routeForNotification({ type: 'email_inbound', ticket_id: 'e1' })).toBe('/email/e1')
    // AGENT-ACTIVITY.1 — "X is chatting with Mia" opens the right channel thread.
    expect(routeForNotification({ type: 'agent_activity', conversation_id: 'w3', channel: 'whatsapp' })).toBe('/whatsapp/w3')
    expect(routeForNotification({ type: 'agent_activity', conversation_id: 'i3', channel: 'instagram' })).toBe('/instagram/i3')
    expect(routeForNotification({ type: 'invoice_approved', invoice_id: 'inv1' })).toBe('/invoices/inv1')
    expect(routeForNotification({ type: 'invoice_declined', invoice_id: 'inv2' })).toBe('/invoices/inv2')
    expect(routeForNotification({ type: 'expense_approved', claim_id: 'e1' })).toBe('/expenses/e1')
    expect(routeForNotification({ type: 'expense_declined', claim_id: 'e2' })).toBe('/expenses/e2')
    expect(routeForNotification({ type: 'contract_issued', contract_id: 'k1' })).toBe('/contracts/k1')
    expect(routeForNotification({ type: 'issue_submitted', issue_id: 'is1' })).toBe('/issues/inbox/is1')
    expect(routeForNotification({ type: 'issue_resolved', issue_id: 'is2' })).toBe('/issues/is2')
    // SALEALERT.1 — a new sale opens the buyer's contact.
    expect(routeForNotification({ type: 'sale_new', contact_id: 'c2' })).toBe('/contacts/c2')
    // TRIALHAND.1 — a paid trial waiting on a person opens the buyer's contact
    // (the Paid trials tab itself is web only).
    expect(routeForNotification({ type: 'trial_needs_hand', contact_id: 'c3' })).toBe('/contacts/c3')
  })

  it('falls back to the relevant list when the id is missing', () => {
    expect(routeForNotification({ type: 'task_reminder' })).toBe('/tasks')
    expect(routeForNotification({ type: 'booking_reminder' })).toBe('/(tabs)/bookings')
    expect(routeForNotification({ type: 'lead_new' })).toBe('/contacts')
    expect(routeForNotification({ type: 'sale_new' })).toBe('/contacts')
    expect(routeForNotification({ type: 'trial_needs_hand' })).toBe('/contacts')
    expect(routeForNotification({ type: 'whatsapp_inbound' })).toBe('/(tabs)/whatsapp')
    expect(routeForNotification({ type: 'instagram_inbound' })).toBe('/(tabs)/whatsapp')
    expect(routeForNotification({ type: 'email_inbound' })).toBe('/(tabs)/email')
    expect(routeForNotification({ type: 'invoice_approved' })).toBe('/(tabs)/invoices')
    expect(routeForNotification({ type: 'expense_declined' })).toBe('/(tabs)/expenses')
    expect(routeForNotification({ type: 'contract_issued' })).toBe('/contracts')
    expect(routeForNotification({ type: 'issue_submitted' })).toBe('/issues/inbox')
    expect(routeForNotification({ type: 'issue_resolved' })).toBe('/issues')
  })

  // APPROVALS-STUDIO.1 — team decision types land on the Everything-else tab;
  // customer approvals (agent_request) land on the Customers tab.
  it('routes manager decision-queue types to the approvals inbox team tab', () => {
    for (const type of ['swap_open', 'swap_awaiting', 'time_off_inbound', 'expense_submitted']) {
      expect(routeForNotification({ type })).toBe('/approvals?tab=team')
    }
  })

  it('routes customer approval pushes to the Customers tab', () => {
    expect(routeForNotification({ type: 'agent_request', request_id: 'r9' })).toBe('/approvals?tab=customers&focus=r9')
    expect(routeForNotification({ type: 'agent_request' })).toBe('/approvals')
  })

  it('appends ?focus= for decision-queue types when the payload carries the entity id', () => {
    expect(routeForNotification({ type: 'swap_open', swap_id: 's1' })).toBe('/approvals?tab=team&focus=s1')
    expect(routeForNotification({ type: 'swap_awaiting', swap_id: 's2' })).toBe('/approvals?tab=team&focus=s2')
    expect(routeForNotification({ type: 'time_off_inbound', request_id: 'r1' })).toBe('/approvals?tab=team&focus=r1')
    expect(routeForNotification({ type: 'expense_submitted', claim_id: 'c1' })).toBe('/approvals?tab=team&focus=c1')
    // Unsafe id shapes are dropped rather than built into the URL.
    expect(routeForNotification({ type: 'swap_open', swap_id: 'a?b=c' })).toBe('/approvals?tab=team')
    expect(routeForNotification({ type: 'time_off_inbound', request_id: 42 })).toBe('/approvals?tab=team')
  })

  it('routes staff swap types to the Dashboard tab (swap cards live there)', () => {
    for (const type of ['swap_inbound', 'swap_claimed', 'swap_accepted', 'swap_withdrawn', 'swap_declined']) {
      expect(routeForNotification({ type, swap_id: 's1' })).toBe('/(tabs)/dashboard')
    }
  })

  // RUNWAY.1
  it('opens the unready week in Manage mode for a roster-runway alert', () => {
    expect(routeForNotification({ type: 'roster_runway', location_id: 'l1', week_start: '2026-09-28', severity: 'amber' }))
      .toBe('/(tabs)/schedule?date=2026-09-28&view=manage')
    expect(routeForNotification({ type: 'roster_runway' })).toBe('/(tabs)/schedule?view=manage')
    expect(routeForNotification({ type: 'roster_runway', week_start: '28 Sep' })).toBe('/(tabs)/schedule?view=manage')
  })

  // CROSSGAP.1
  it('opens Manage mode on the clash day for a "coach double-booked from the other studio" notice (CROSSGAP.1)', () => {
    expect(routeForNotification({ type: 'shift_clash', block_date: '2026-12-21', location_id: 'loc-1' }))
      .toBe('/(tabs)/schedule?date=2026-12-21&view=manage')
    expect(routeForNotification({ type: 'shift_clash', block_date: 'soon' })).toBe('/(tabs)/schedule?view=manage')
  })

  // AVAIL.2 — manager: a coach changed when they can't work (AVAIL.1a's
  // notice). The phone has no per-coach availability view, so the tap opens
  // the roster they build. Before this it was an unknown type: a dead tap.
  it('opens Manage mode for an availability change', () => {
    expect(routeForNotification({ type: 'availability_changed', profile_id: 'p1', change_id: 'c1' })).toBe('/(tabs)/schedule?view=manage')
    expect(routeForNotification({ type: 'availability_changed' })).toBe('/(tabs)/schedule?view=manage')
  })

  // AVAIL.3 — the one-time notice to a coach whose Unavailable requests moved
  // into availability: the tap opens their own My availability.
  it('opens My availability for the "your unavailable days have moved" notice', () => {
    expect(routeForNotification({ type: 'availability_moved' })).toBe('/schedule/availability')
  })

  // COVERLOOP.2 — the server has sent this type with "Tap to take it" since
  // ROSTER-FIX.8d and the tap went nowhere (undefined = unknown type). The
  // "Open swaps you can take" card is on the Dashboard tab.
  it('routes the open-pool broadcast to the Dashboard tab, where the Claim button is', () => {
    expect(routeForNotification({ type: 'swap_open_pool', swap_id: 's1', block_date: '2026-09-24' })).toBe('/(tabs)/dashboard')
    expect(routeForNotification({ type: 'swap_open_pool' })).toBe('/(tabs)/dashboard')
  })

  // No payload field rides into the route, so a malformed one cannot build a
  // junk URL: the bare tab, exactly, whatever the ids and dates look like.
  it('a malformed open-pool payload still lands on the bare Dashboard tab', () => {
    expect(routeForNotification({ type: 'swap_open_pool', swap_id: 'a?b=c', block_date: 'next week' })).toBe('/(tabs)/dashboard')
    expect(routeForNotification({ type: 'swap_open_pool', swap_id: 42, block_date: null })).toBe('/(tabs)/dashboard')
  })

  it('routes schedule-affecting types to the schedule tab', () => {
    for (const type of ['swap_decision', 'time_off_decision', 'schedule_published', 'schedule_updated', 'shift_adjusted']) {
      expect(routeForNotification({ type })).toBe('/(tabs)/schedule')
    }
  })

  it('REPLACE.1b — an offer opens the Dashboard (Claim is there); "taken" opens Manage mode on that day', () => {
    expect(routeForNotification({ type: 'shift_offer', offer_id: 'o1', block_date: '2026-09-29' })).toBe('/(tabs)/dashboard')
    expect(routeForNotification({ type: 'shift_offer_taken', offer_id: 'o1', block_date: '2026-09-29' })).toBe('/(tabs)/schedule?date=2026-09-29&view=manage')
    expect(routeForNotification({ type: 'shift_offer_taken', block_date: 'nope' })).toBe('/(tabs)/schedule?view=manage')
  })

  it('appends ?date= for roster types when the payload carries the affected date', () => {
    expect(routeForNotification({ type: 'schedule_published', start_date: '2026-07-06', end_date: '2026-07-12' }))
      .toBe('/(tabs)/schedule?date=2026-07-06')
    expect(routeForNotification({ type: 'schedule_updated', start_date: '2026-07-13', end_date: '2026-07-19' }))
      .toBe('/(tabs)/schedule?date=2026-07-13')
    expect(routeForNotification({ type: 'shift_adjusted', assignment_id: 'a1', block_date: '2026-07-10' }))
      .toBe('/(tabs)/schedule?date=2026-07-10')
    expect(routeForNotification({ type: 'swap_decision', swap_id: 's1', status: 'approved', block_date: '2026-07-08' }))
      .toBe('/(tabs)/schedule?date=2026-07-08')
    expect(routeForNotification({ type: 'time_off_decision', request_id: 'r1', status: 'approved', start_date: '2026-07-20' }))
      .toBe('/(tabs)/schedule?date=2026-07-20')
    // Malformed dates fall back to the bare tab rather than a junk URL.
    expect(routeForNotification({ type: 'schedule_published', start_date: 'next week' })).toBe('/(tabs)/schedule')
    expect(routeForNotification({ type: 'shift_adjusted', block_date: '2026-7-1' })).toBe('/(tabs)/schedule')
    expect(routeForNotification({ type: 'swap_decision', swap_id: 's1', block_date: null })).toBe('/(tabs)/schedule')
    // Older payloads without the date still land on the schedule tab.
    expect(routeForNotification({ type: 'time_off_decision', request_id: 'r1' })).toBe('/(tabs)/schedule')
  })

  // LEAVECANCEL.1 — an owner is told a manager asked to cancel approved leave.
  // It is decided on the web (the push says so) and the phone's approvals list
  // deliberately has no card for it, so the tap must NOT go to /approvals
  // (an empty list) and must not be `undefined` (a dead tap, logged as an
  // unhandled type). It lands on the Schedule tab, on the leave's first week.
  it('time_off_cancel_request lands on the Schedule tab at the leave\'s week, never on the approvals inbox', () => {
    expect(routeForNotification({ type: 'time_off_cancel_request', request_id: 'r1', start_date: '2026-10-05' })).toBe('/(tabs)/schedule?date=2026-10-05')
    expect(routeForNotification({ type: 'time_off_cancel_request', request_id: 'r1' })).toBe('/(tabs)/schedule')
    expect(routeForNotification({ type: 'time_off_cancel_request', start_date: '../approvals' })).toBe('/(tabs)/schedule')
    expect(routeForNotification({ type: 'swap_decision', swap_id: 's1' })).toBe('/(tabs)/schedule')
  })

  // SHIFTREMIND.1
  it('opens the shift day for a shift reminder', () => {
    expect(routeForNotification({ type: 'shift_reminder', assignment_id: 'a1', block_date: '2026-09-22', lead_minutes: 600 }))
      .toBe('/(tabs)/schedule?date=2026-09-22')
    expect(routeForNotification({ type: 'shift_reminder' })).toBe('/(tabs)/schedule')
    expect(routeForNotification({ type: 'shift_reminder', block_date: 'tomorrow' })).toBe('/(tabs)/schedule')
  })

  it('routes WhatsApp health/template alerts to the WhatsApp tab', () => {
    for (const type of ['wa_quality', 'number_health', 'flow_health', 'template_status']) {
      expect(routeForNotification({ type })).toBe('/(tabs)/whatsapp')
    }
  })

  it('routes checklist types', () => {
    expect(routeForNotification({ type: 'checklist_overdue', instance_id: 'x' })).toBe('/checklists/today')
    // No manager checklist surface on mobile — the Dashboard tab shows the
    // studio dashboard (HOME-LOC.7 moved it off Home).
    expect(routeForNotification({ type: 'checklist_compliance', instance_id: 'x' })).toBe('/(tabs)/dashboard')
  })

  // SHELLYALERTS.3 — key rejected / offline / power fault all open Smart plugs.
  it('routes Shelly alerts to the Smart plugs screen', () => {
    for (const kind of ['key_rejected', 'offline', 'fault']) {
      expect(routeForNotification({ type: 'shelly_alert', kind, device_id: 'x' })).toBe('/shelly')
    }
  })

  it('deliberately does not navigate for the admin delivery test', () => {
    expect(routeForNotification({ type: 'admin_test_push' })).toBe(null)
  })

  it('marks unknown types as undefined so the caller can log them', () => {
    expect(routeForNotification({ type: 'some_future_type' })).toBe(undefined)
  })

  it('returns null for missing/blank payloads', () => {
    expect(routeForNotification(null)).toBe(null)
    expect(routeForNotification({})).toBe(null)
  })
})

// MCPAGENT.4 — "a brief is ready" opens that brief, at the brief's own studio.
describe('brief_ready', () => {
  const RUN = '0a0a0a0a-0000-4000-8000-0000000000c1'
  const STUDIO = '0b0b0b0b-0000-4000-8000-000000000001'

  it('opens the brief with its studio when both ids are safe', () => {
    expect(routeForNotification({ type: 'brief_ready', run_id: RUN, location_id: STUDIO })).toBe(`/briefs/${RUN}?location=${STUDIO}`)
  })

  it('opens the brief alone when only the run id is safe', () => {
    expect(routeForNotification({ type: 'brief_ready', run_id: RUN })).toBe(`/briefs/${RUN}`)
    expect(routeForNotification({ type: 'brief_ready', run_id: RUN, location_id: 'a&b=c' })).toBe(`/briefs/${RUN}`)
    expect(routeForNotification({ type: 'brief_ready', run_id: RUN, location_id: 7 })).toBe(`/briefs/${RUN}`)
  })

  it.each([[undefined], [null], [42], [''], ['a?b=c'], ['../contacts'], ['a b'], ['a/b']])(
    'a run id of %j routes to the list, never to a built path',
    (run_id) => {
      expect(routeForNotification({ type: 'brief_ready', run_id, location_id: STUDIO })).toBe('/briefs')
    },
  )

  it('a type this bundle does not know still falls through without throwing', () => {
    expect(routeForNotification({ type: 'brief_ready_v2', run_id: RUN })).toBeUndefined()
  })
})

// COVERLOOP.2 — the Studio tab's pending rows open the same place the pushes do.
describe('teamApprovalRoute', () => {
  it('focuses the approval when the id is safe to put in a URL', () => {
    expect(teamApprovalRoute('0a0a0a0a-0000-4000-8000-000000000000')).toBe('/approvals?tab=team&focus=0a0a0a0a-0000-4000-8000-000000000000')
  })
  it.each([[undefined], [null], [42], [''], ['a?b=c'], ['a b']])('falls back to the bare team tab for %j', (id) => {
    expect(teamApprovalRoute(id)).toBe('/approvals?tab=team')
  })
})

// CONTRINV.1 — a contractor invoice nobody has decided rings again every week.
//
// The first push is waiting-notice.js's, once per invoice and only within three
// days of it arriving. After that nothing rang: seven invoices sat for up to
// four months. This asks again, once per studio per calendar week, while any
// invoice there has waited a week or more. One push for the pile, never one
// each, and it carries counts only: no name and no amount on a lock screen.
//
// Runs on the agent-followups job beside the first notice.

import { sendPushToRolesAtLocationOnce } from '@/lib/push-dedup'
import { pushOutcome } from '@/lib/push-outcome'
import { getLocationZones, isoWeekKeyIn, DEFAULT_TZ } from '@/lib/location-time'
import { inStaffPushHours } from '@/lib/staff-push-hours'
import { SWEPT_APPROVALS } from './waiting-notice'

const DAY_MS = 24 * 60 * 60_000
export const REMIND_AFTER_MS = 7 * DAY_MS
const PAGE = 1_000 // PostgREST's own cap

/** Throws when a read fails: the job reports the arm and tries next tick. */
export async function sendInvoiceReminders(db, { nowMs = Date.now() } = {}) {
  const out = { reminded: 0, failed: 0 }
  const studios = new Map()
  const before = new Date(nowMs - REMIND_AFTER_MS).toISOString()
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .from('contractor_invoices')
      .select('id, location_id, submitted_at')
      .eq('status', 'submitted')
      .lte('submitted_at', before)
      .order('submitted_at', { ascending: true })
      .order('id', { ascending: true })
      .range(from, from + PAGE - 1)
    if (error) throw error
    for (const row of data || []) {
      const s = studios.get(row.location_id)
      if (s) s.count++
      else studios.set(row.location_id, { count: 1, oldestMs: Date.parse(row.submitted_at) })
    }
    if ((data || []).length < PAGE) break
  }
  if (!studios.size) return out

  const zones = await getLocationZones(db, [...studios.keys()], { nowMs })
  for (const [locationId, { count, oldestMs }] of studios) {
    const zone = zones.get(locationId) ?? DEFAULT_TZ
    if (!inStaffPushHours(nowMs, zone)) continue
    const days = Math.floor((nowMs - oldestMs) / DAY_MS)
    const result = await sendPushToRolesAtLocationOnce(
      db,
      `approval_reminder:contractor_invoices:${locationId}:${isoWeekKeyIn(nowMs, zone)}`,
      locationId,
      SWEPT_APPROVALS.contractor_invoices.roles,
      {
        title: 'Contractor invoices still waiting',
        body: count === 1
          ? `1 contractor invoice has waited ${days} days for you to approve or decline it.`
          : `${count} contractor invoices are waiting for you to approve or decline them. The oldest has waited ${days} days.`,
        data: { type: 'agent_request' },
        list: { title: 'Contractor invoices still waiting', body: 'Open Approvals to approve or decline them.' },
      },
      { locationScoped: true },
    )
    const outcome = pushOutcome(result)
    if (outcome === 'delivered') out.reminded++
    else if (outcome === 'failed') out.failed++
  }
  return out
}

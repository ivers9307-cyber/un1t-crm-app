// EQUIP-MAINT.1 — presentation helpers shared by the maintenance tabs.
import { formatRecordDay } from '@/lib/record-time'

// The Tag tone for each status.
export const STATUS_TONE = Object.freeze({
  in_service: 'mint',
  out_of_service: 'rose',
  retired: 'neutral',
})

export const STATUS_LABEL = Object.freeze({
  in_service: 'In service',
  out_of_service: 'Out of service',
  retired: 'Retired',
})

/** Human text for an interval in weeks. */
export function formatInterval(weeks) {
  if (weeks === 1) return 'Weekly'
  if (weeks === 2) return 'Fortnightly'
  if (weeks === 13) return 'Quarterly'
  if (weeks === 26) return 'Every 6 months'
  if (weeks === 52) return 'Annually'
  return `Every ${weeks} weeks`
}

export const WEEKDAYS = Object.freeze([
  { value: 0, label: 'Sunday' },
  { value: 1, label: 'Monday' },
  { value: 2, label: 'Tuesday' },
  { value: 3, label: 'Wednesday' },
  { value: 4, label: 'Thursday' },
  { value: 5, label: 'Friday' },
  { value: 6, label: 'Saturday' },
])

export const INTERVAL_OPTIONS = Object.freeze([1, 2, 4, 8, 13, 26, 52])

/** A calendar day ("2026-07-25") written out. Never re-zoned. */
export const day = (value) => formatRecordDay(value, null)

// Months in a Glofox billing interval ("6 months", "1 month", "1 year"), for
// normalising a price to a monthly figure; null when the interval cannot be read.
//
// The conversion (the unit ladder) is the shared one, in shared/studio-kpi-math.js,
// so the scorecard and the member record price a plan the same way. This file exists
// for one difference: that function counts an interval it cannot read as monthly
// (so a price is still counted), while the daily member record must say "unknown".
// So this decides only whether the interval is readable (a string with a count above
// zero and a unit) and hands everything readable to the shared function.
import { intervalMonths as sharedIntervalMonths } from '@shared/studio-kpi-math'

export function intervalMonths(interval) {
  if (typeof interval !== 'string') return null
  const m = /(\d+)\s*(day|week|month|year)/i.exec(interval)
  if (!m) return null
  const n = Number(m[1])
  if (!Number.isFinite(n) || n <= 0) return null
  return sharedIntervalMonths(interval)
}

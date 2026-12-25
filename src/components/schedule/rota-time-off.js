import { Ban, CalendarOff, CircleEllipsis, Palmtree, ThermometerSun, Wallet } from 'lucide-react'
import { timeOffLeaveLabel } from '@shared/time-off'

// LEAVE.2 — every leave type gets its own label (timeOffLeaveLabel) and
// icon. Unpaid and "other" were missing, so approved unpaid/other leave
// fell back to the `unavailable` entry and read "Unavailable".
export const TIME_OFF_CONFIG = {
  holiday:     { label: timeOffLeaveLabel('holiday'),     icon: Palmtree },
  sick:        { label: timeOffLeaveLabel('sick'),        icon: ThermometerSun },
  unpaid:      { label: timeOffLeaveLabel('unpaid'),      icon: Wallet },
  other:       { label: timeOffLeaveLabel('other'),       icon: CircleEllipsis },
  unavailable: { label: timeOffLeaveLabel('unavailable'), icon: Ban },
}
// Unknown legacy type: neutral, and labelled "Time off" rather than claiming
// to be any particular kind of leave.
export const TIME_OFF_FALLBACK = { label: timeOffLeaveLabel(null), icon: CalendarOff }

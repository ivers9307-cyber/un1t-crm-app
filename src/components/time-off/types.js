import { Palmtree, ThermometerSun, Ban, Wallet, CircleEllipsis } from 'lucide-react'

// All five time-off types (mig 283). The page draws every type that can land in
// the table, including legacy or unknown values through FALLBACK_TYPE.
export const TYPE_CONFIG = {
  holiday:     { label: 'Holiday',      icon: Palmtree },
  sick:        { label: 'Sick Leave',   icon: ThermometerSun },
  unpaid:      { label: 'Unpaid Leave', icon: Wallet },
  other:       { label: 'Other',        icon: CircleEllipsis },
  unavailable: { label: 'Unavailable',  icon: Ban },
}

export const FALLBACK_TYPE = { label: 'Time off', icon: CircleEllipsis }

export const STATUS_TAGS = {
  pending:   { label: 'Pending',   tone: 'apricot' },
  approved:  { label: 'Approved',  tone: 'mint' },
  rejected:  { label: 'Rejected',  tone: 'rose' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
  // LEAVE.2 — derived, not stored: pending past its end_date.
  expired:   { label: 'Expired',   tone: 'neutral' },
}

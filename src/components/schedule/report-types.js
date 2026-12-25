import { CalendarOff, Clock, Euro, TrendingUp, Users } from 'lucide-react'

export const REPORT_TYPES = [
  { key: 'staff_hours',     label: 'Staff Hours Worked',    icon: Clock,       description: 'Total hours worked per staff member with daily breakdown' },
  { key: 'staff_cost',      label: 'Staff Cost Breakdown',  icon: Euro,        description: 'Labour costs by staff member based on hourly rates (€)' },
  { key: 'time_off_summary',label: 'Time Off Summary',      icon: CalendarOff, description: 'Holiday, sick, and unavailability summary by staff' },
  { key: 'roster_coverage', label: 'Roster Coverage',       icon: Users,       description: 'Daily shift coverage and staff availability overview' },
  { key: 'utilisation',     label: 'Staff Utilisation',     icon: TrendingUp,  description: 'Actual against contracted hours: who is over or under used' },
]

// ROSTER-FIX.5 — 'daily' and 'fortnightly' were each supported by two of the
// three layers (table CHECK, POST schema, this list) and missing from the
// third, so Fortnightly was offered here and rejected by the API. Mig 601
// settles all three on this set.
export const FREQ_OPTIONS = [
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'fortnightly', label: 'Fortnightly' },
  { value: 'monthly', label: 'Monthly' },
]

// RUNWAY.1 — the Today page's roster-runway chip. One per studio whose next
// week is not ready (shared/roster-runway.js decides). Apricot inside 10
// days, rose inside 5. Links straight to that week on the manager calendar, which
// reads ?view= and ?week= on mount (ScheduleCalendar.jsx).
//
// Server-renderable: no state, no effects. The caller decides WHO sees it
// (managers at that studio only); this component only draws what it is given.

import { AlertTile } from '@/components/dashboard/Report'
import { rosterRunwayHeadline, rosterRunwayDetail } from '@shared/roster-runway'

export default function RosterRunwayChip({ runway, locationName = '' }) {
  if (!runway) return null
  return (
    <AlertTile
      href={`/schedule?view=week&week=${runway.weekStart}`}
      tone={runway.severity === 'red' ? 'rose' : 'apricot'}
      title={rosterRunwayHeadline(runway, { locationName })}
      detail={rosterRunwayDetail(runway)}
      data-testid="roster-runway-chip"
      data-severity={runway.severity}
    />
  )
}

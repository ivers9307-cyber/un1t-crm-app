// /schedule/attendance — owner/manager/master-only attendance report.
//
// Auto-stamped from the mobile geofence check-in (mig 463 + the
// /api/attendance/geofence-checkin route), plus manual entry. This page
// is a read-only monitoring view; not visible to staff (gated by
// attendance_reports permission, default off for staff + head_coach).
// Historical rows may carry source='unifi_access'/'protect' from the
// UniFi pipelines removed 2026-07-31 — see docs/staff-attendance.md.

import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import ScheduleTabs from '@/components/ScheduleTabs'
import AttendanceReportClient from '@/components/AttendanceReportClient'
import { PageHeader } from '@/components/ui'
import { zoneOfLocation } from '@/lib/location-time'

export const dynamic = 'force-dynamic'

export default async function AttendanceReportPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  if (!hasPermission(user, 'attendance_reports')) redirect('/')

  return (
    <div className="max-w-7xl px-4 py-5 md:px-8">
      {/* SCHED.9 — Schedule tab strip follows onto every sibling page.
          This URL itself is unchanged (live cron-email consumers with no
          in-repo link — see the header comment above). */}
      <ScheduleTabs user={user} />
      <PageHeader
        title="Attendance"
        context={(
          <p className="max-w-prose">
            Arrivals come from the staff app: the first time a coach&apos;s phone
            enters the studio area before a shift. On time means that arrival was
            within 60 seconds of the start the coach was given: a manager&apos;s
            adjusted start if there is one (marked &ldquo;adjusted&rdquo;), else the
            rostered start. &ldquo;On site&rdquo; means
            the coach was already in from a back-to-back shift. Pending means the
            shift is still in progress with no arrival yet. No-show means the shift
            ended with no arrival recorded. Arrivals never change paid hours.
          </p>
        )}
      />
      <AttendanceReportClient activeLocationName={user.activeLocation?.name || ''} timeZone={zoneOfLocation(user.activeLocation)} />
    </div>
  )
}

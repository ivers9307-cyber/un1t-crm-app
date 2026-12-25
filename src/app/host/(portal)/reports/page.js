// /host/reports — EVENTREPORTS.1. A host's own event reports: abandoned
// checkouts, revenue by source, sell-through against the last event, no-show
// rate and repeat attendees.
//
// Only the signed-in host's own events are read (loadHostReportScope fences on
// host_id), and only counts and money are shown: no name or address. The
// event-to-member report is staff only and is never built here: a host sees
// what people gave that host, never the organisation's contact or membership
// facts.

import Link from 'next/link'
import { redirect } from 'next/navigation'
import { getCurrentHost } from '@/lib/host-auth'
import { createServerClient } from '@/lib/supabase'
import { loadHostReportScope, buildEventReports } from '@/lib/event-reports-load'
import { REPORT_PERIODS, periodOf } from '@/lib/event-reports'
import EventReportsView from '@/components/EventReportsView'
import { logWarn } from '@/lib/log'
import {
  HOST_H1, HOST_HINT, HOST_META, HOST_PANEL, HOST_SECTION, HOST_CHOICE, HOST_CHOICE_ON, HOST_TH, HOST_TR, HOST_TD,
} from '@/components/host/host-ui'

export const dynamic = 'force-dynamic'

const KIT = {
  panel: HOST_PANEL,
  title: HOST_SECTION,
  hint: HOST_HINT,
  meta: HOST_META,
  figure: 'text-xl font-semibold text-host-text tabular-nums',
  tile: 'rounded-xl border border-host-border bg-host-panel px-4 py-3',
  th: HOST_TH,
  tr: HOST_TR,
  td: `${HOST_TD} align-top`,
}

export default async function HostReportsPage(props) {
  const searchParams = await props.searchParams
  const session = await getCurrentHost()
  if (!session) redirect('/host/login')

  const period = periodOf(typeof searchParams?.period === 'string' ? searchParams.period : null)
  const db = createServerClient()
  let reports = null
  try {
    const scope = await loadHostReportScope(db, session.host.id)
    // No `members`: the event-to-member report is never made for a host.
    if (scope.ok) reports = await buildEventReports(db, { scope, period: period.key })
  } catch (e) {
    logWarn('host-reports', 'reports failed', { err: e })
  }

  return (
    <>
      <h1 className={HOST_H1}>Reports</h1>
      <p className={`${HOST_META} mt-2`}>
        Your events dated in the chosen period, and every upcoming event.
        {reports ? ` ${reports.event_count} ${reports.event_count === 1 ? 'event' : 'events'}.` : ''}
      </p>
      <div className="flex flex-wrap items-center gap-2 mt-4 mb-6">
        {REPORT_PERIODS.map((p) => (
          <Link key={p.key} href={`/host/reports?period=${p.key}`} aria-current={p.key === period.key ? 'true' : undefined}
                className={p.key === period.key ? HOST_CHOICE_ON : HOST_CHOICE}>{p.label}</Link>
        ))}
      </div>
      {reports
        ? <EventReportsView reports={reports} kit={KIT} scope="host" />
        : <p className={HOST_HINT}>Reports are unavailable right now.</p>}
    </>
  )
}

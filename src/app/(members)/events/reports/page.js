// /events/reports — EVENTREPORTS.1. Six reports over the events of the active
// studio: abandoned checkouts, revenue by source, sell-through against the
// last event, no-show rate, repeat attendees and event-to-member.
//
// WHO. Manager+ holding `races` AT the active studio (staffReportAccess: the
// gate of the event stats route). The studio's own events are always covered;
// the organisation's hosts' events are added for an admin role at the studio,
// as on /events. MONEY (abandoned value, revenue by source) is for an admin
// role at the studio only, the gate event money already has
// (/api/hosts/[id]/revenue): a head coach gets the page without those two
// cards, and race_payments is not read for them. The
// event-to-member report reads contacts and memberships, so it is drawn only
// for someone who also holds Contacts at the studio; anyone else simply does
// not get that card.
//
// A server page with link filters (?show=, ?period=), like the Upcoming/Past
// tabs on /events: there is no API route. Every read is on the service role
// and fenced in src/lib/event-reports-load.js. Only counts and money reach
// this page: no name, email or contact id.

import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { createServerClient } from '@/lib/supabase'
import { getCurrentUser } from '@/lib/auth'
import { cardClasses } from '@/components/ui'
import { staffReportAccess, loadStaffReportScope, buildEventReports } from '@/lib/event-reports-load'
import { REPORT_PERIODS, periodOf } from '@/lib/event-reports'
import EventReportsView from '@/components/EventReportsView'
import { logWarn } from '@/lib/log'

export const dynamic = 'force-dynamic'

const KIT = {
  panel: cardClasses({ padding: 'md' }),
  title: 'text-sm font-semibold text-un1t-text',
  hint: 'text-xs text-un1t-subtle',
  meta: 'text-xs text-un1t-subtle',
  figure: 'text-xl font-semibold text-un1t-text tabular-nums',
  tile: 'rounded-lg border border-un1t-border px-4 py-3',
  th: 'py-2 px-3 text-xs font-medium uppercase tracking-wide text-un1t-muted border-b border-un1t-border',
  tr: 'border-b border-un1t-border last:border-0',
  td: 'py-2 px-3 text-un1t-text align-top',
}
const CHOICE = 'text-xs px-3 py-1.5 rounded-md border border-un1t-border text-un1t-subtle hover:text-un1t-text hover:bg-un1t-border/40'
const CHOICE_ON = 'text-xs px-3 py-1.5 rounded-md border border-un1t-text bg-un1t-text text-un1t-bg font-medium'

export default async function EventReportsPage(props) {
  const searchParams = await props.searchParams
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  const access = staffReportAccess(user)
  if (!access.allowed) redirect('/')

  const period = periodOf(typeof searchParams?.period === 'string' ? searchParams.period : null)
  const db = createServerClient()
  const scope = await loadStaffReportScope(db, { studioId: access.studioId, hosted: access.hosted })

  // `show` is 'all', 'studio' or one of the hosts this person may see. An id
  // that is not on that list is 'all': a filter never widens what is read.
  const hosts = scope.ok ? scope.hosts : []
  const rawShow = typeof searchParams?.show === 'string' ? searchParams.show : 'all'
  const show = rawShow === 'studio' || hosts.some((h) => h.id === rawShow) ? rawShow : 'all'

  let reports = null
  if (scope.ok) {
    try {
      reports = await buildEventReports(db, {
        scope, filter: show, period: period.key, money: access.money === true,
        members: access.members ? { studioId: access.studioId } : null,
      })
    } catch (e) {
      logWarn('event-reports', 'reports failed', { err: e })
    }
  }

  const href = (next) => {
    const q = new URLSearchParams()
    const s = next.show ?? show
    const p = next.period ?? period.key
    if (s !== 'all') q.set('show', s)
    q.set('period', p)
    return `/events/reports?${q.toString()}`
  }
  const showChoices = [
    { id: 'all', label: 'All' },
    { id: 'studio', label: 'Studio' },
    ...hosts.map((h) => ({ id: h.id, label: h.name })),
  ]

  return (
    <div className="p-8 max-w-5xl">
      <Link href="/events" className="inline-flex items-center gap-1.5 text-sm text-un1t-subtle hover:text-un1t-text mb-3">
        <ArrowLeft size={14} /> Back to Events
      </Link>
      <h2 className="text-2xl font-bold text-un1t-text">Event reports</h2>
      <p className="text-sm text-un1t-subtle mt-1 mb-5">
        {user.activeLocation?.name ? `${user.activeLocation.name}. ` : ''}
        Events dated in the chosen period, and every upcoming event.
        {reports ? ` ${reports.event_count} ${reports.event_count === 1 ? 'event' : 'events'}.` : ''}
      </p>

      <div className="flex flex-wrap items-center gap-2 mb-3">
        {REPORT_PERIODS.map((p) => (
          <Link key={p.key} href={href({ period: p.key })} aria-current={p.key === period.key ? 'true' : undefined}
                className={p.key === period.key ? CHOICE_ON : CHOICE}>{p.label}</Link>
        ))}
      </div>
      {hosts.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 mb-6">
          {showChoices.map((c) => (
            <Link key={c.id} href={href({ show: c.id })} aria-current={c.id === show ? 'true' : undefined}
                  className={c.id === show ? CHOICE_ON : CHOICE}>{c.label}</Link>
          ))}
        </div>
      )}

      {reports
        ? <EventReportsView reports={reports} kit={KIT} scope="staff" />
        : <p className="text-sm text-un1t-subtle mt-6">The reports are unavailable right now.</p>}
    </div>
  )
}

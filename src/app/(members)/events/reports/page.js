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
import { cardClasses, PageHeader } from '@/components/ui'
import { chipClasses } from '@/components/field-classes'
import { staffReportAccess, loadStaffReportScope, buildEventReports } from '@/lib/event-reports-load'
import { REPORT_PERIODS, periodOf } from '@/lib/event-reports'
import EventReportsView from '@/components/EventReportsView'
import { logWarn } from '@/lib/log'

export const dynamic = 'force-dynamic'

const KIT = {
  panel: cardClasses({ padding: 'md' }),
  title: 'text-base font-semibold text-un1t-text green:text-lg green:font-bold',
  hint: 'max-w-prose text-sm text-un1t-subtle',
  meta: 'text-sm text-un1t-subtle',
  figure: 'text-2xl font-bold text-un1t-text tabular-nums',
  tile: 'min-w-0',
  th: 'whitespace-nowrap py-2 pr-4 text-sm font-medium text-un1t-subtle border-b border-un1t-border last:pr-0',
  tr: 'border-b border-un1t-border last:border-0',
  td: 'py-2.5 pr-4 text-un1t-text align-top last:pr-0',
}

const CHOICES = '-mx-4 mb-2 flex gap-2 overflow-x-auto px-4 py-1 md:mx-0 md:flex-wrap md:px-0'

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
    <div className="max-w-6xl px-4 py-5 md:px-8">
      <Link href="/events" className="mb-2 inline-flex min-h-[44px] items-center gap-1.5 text-sm text-un1t-subtle hover:text-un1t-text md:min-h-0">
        <ArrowLeft size={16} aria-hidden="true" /> Back to events
      </Link>
      <PageHeader
        title="Event reports"
        context={(
          <>
            {user.activeLocation?.name ? `${user.activeLocation.name}. ` : ''}
            Events dated in the chosen period, and every upcoming event.
            {reports ? ` ${reports.event_count} ${reports.event_count === 1 ? 'event' : 'events'}.` : ''}
          </>
        )}
      />

      <nav aria-label="Period" className={CHOICES}>
        {REPORT_PERIODS.map((p) => (
          <Link key={p.key} href={href({ period: p.key })} aria-current={p.key === period.key ? 'true' : undefined}
                className={chipClasses(p.key === period.key)}>{p.label}</Link>
        ))}
      </nav>
      {hosts.length > 0 && (
        <nav aria-label="Whose events" className={CHOICES}>
          {showChoices.map((c) => (
            <Link key={c.id} href={href({ show: c.id })} aria-current={c.id === show ? 'true' : undefined}
                  className={chipClasses(c.id === show)}>{c.label}</Link>
          ))}
        </nav>
      )}

      <div className="mt-5">
      {reports
        ? <EventReportsView reports={reports} kit={KIT} scope="staff" />
        : <p role="alert" className="rounded-lg bg-tone-rose p-3 text-sm text-tone-rose-ink">The reports are unavailable right now. Reload the page to try again.</p>}
      </div>
    </div>
  )
}

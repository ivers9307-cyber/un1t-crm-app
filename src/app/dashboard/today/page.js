// /dashboard/today — Personal dashboard. Web mirror of the mobile
// PersonalDashboard. Same data fetched from shared/dashboard-data.js.
//
// TODAY-FEED.1 made this the gym's front door: a permission-filtered
// "Needs attention" triage feed rendering above the personal roster,
// each row deep-linking into its full surface.
//
// HOME.3 replaced the count-level rows for approvals / email /
// unified inbox with assembleHomeQueue's item-level merged queue (src/
// lib/home-queue.js) — one row per approval / ticket / conversation,
// not one row per source count. The today-feed rows that are NOT queue
// sources (today's bookings, churn watch, tasks due, low-fill classes)
// still render, in their own block below the queue (QUEUE_MIGRATED_IDS
// names the ids the queue owns; everything else renders).
//
// Permission: dashboard_personal (cross-platform).

import { redirect } from 'next/navigation'
import Link from 'next/link'
import { getCurrentUser, getUserLocationIds, hasRoleAtLocation } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { createServerClient } from '@/lib/supabase'
import {
  fetchPersonalDashboardData,
  fetchIncompletePayProfiles,
  fetchPendingRosterApprovalsCount,
} from '@shared/dashboard-data'
import { buildMonthMatrix } from '@shared/roster-month'
import { MANAGER_ROLES } from '@/lib/schemas'
import { fetchStaffingGapsThisWeek, staffingGapsHeadline, staffingGapsBreakdown } from '@/lib/roster-staffing'
import { fetchRosterRunways } from '@/lib/roster-runway-data'
import RosterRunwayChip from '@/components/dashboard/RosterRunwayChip'
import { fetchTodayFeed } from '@/lib/today-feed-data'
import { assembleHomeQueue, queueCountLabel, groupQueueRows } from '@/lib/home-queue'
import { todayStrIn, zoneOfLocation } from '@/lib/location-time'
import { relativeTime } from '@/lib/mail/conversation-display'
import { formatRecordDay } from '@/lib/record-time'
import { AlertTile, Aside, Notice, Quiet, Row, Rows, Section } from '@/components/dashboard/Report'
import MonthRoster from '@/components/dashboard/MonthRoster'
import MyRequests from '@/components/dashboard/MyRequests'
import SwapActions from '@/components/dashboard/SwapActions'
import OfferedShifts from '@/components/dashboard/OfferedShifts'
import HandoverNotes from '@/components/dashboard/HandoverNotes'
import { listHandovers } from '@/lib/shift-handovers'
import OnWithYouToday from '@/components/dashboard/OnWithYouToday'

// HOME.3's assembleHomeQueue (src/lib/home-queue.js) covers approvals
// (which already folds in the issues + invoices-queue approval
// providers) and the unified inbox (which already covers whatsapp) at
// item level, so the matching today-feed rows would just duplicate the
// queue above — these four ids are the ones the queue now owns.
//
// R2 (HOME.3 review rider) — this used to be SECONDARY_FEED_IDS, an
// ALLOWLIST of the four ids that still render below the queue
// ('bookings', 'churn', 'tasks', 'lowfill'). That silently drops any
// today-feed source added later: shared/today-feed.js's assembler
// gains a 9th row id, nobody remembers to add it here, and it renders
// nowhere — present in feedRows, invisible on the page. Inverted to a
// DENYLIST of what the queue owns: a future non-migrated source is
// VISIBLE by default because it simply isn't in this list, no edit
// needed. Same constant also passed as fetchTodayFeed's `skip` option
// below (R1) — the two are intentionally the same list, since "what the
// queue already computed" is one fact, not two.
const QUEUE_MIGRATED_IDS = ['approvals', 'issues', 'invoices', 'whatsapp']

// One line of context under a feed row: the detail string (e.g. the
// churn delta) followed by up to three item labels.
function feedSubtitle(row) {
  const items = (row.items || []).map((it) => {
    const note = /^\d{4}-\d{2}-\d{2}$/.test(it.sublabel || '') ? formatRecordDay(it.sublabel) : it.sublabel
    return note ? `${it.label} (${note})` : it.label
  })
  return [row.detail, ...items].filter(Boolean).join(' · ') || undefined
}

// host_events is the one org-wide approval provider (see home-queue.js) —
// flag it in the subtitle so it doesn't read as local to the active
// studio.
function queueRowSubtitle(row) {
  if (!row.orgWide) return row.subtitle || undefined
  return row.subtitle ? `${row.subtitle} · org-wide` : 'org-wide'
}

function QueueRows({ rows }) {
  return (
    <Rows>
      {rows.map((row) => (
        <Row
          key={`${row.source}-${row.id}`}
          title={row.title}
          subtitle={queueRowSubtitle(row)}
          end={relativeTime(row.occurredAt)}
          href={row.href}
        />
      ))}
    </Rows>
  )
}

const DAY_MONTH = { day: 'numeric', month: 'long' }
const LINK = 'inline-flex min-h-[44px] items-center text-sm font-semibold text-un1t-accent hover:underline md:min-h-0'
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export const dynamic = 'force-dynamic'

// TODAYTZ.1 — "today" is a DUBLIN calendar day, never the server's.
// This page used to build it from a local `isoDate` helper over the current
// instant, and Vercel runs in UTC: between midnight and 01:00 Dublin during
// BST the server is still on yesterday's date, so the month grid highlighted
// the wrong cell and SwapActions' "on with you today" listed yesterday's
// shifts. todayStrIn(zone) is the house helper for a business today
// (CLAUDE.md); the zone is the active studio's (TZ.11a).

export default async function PersonalDashboardPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')

  // Permission gate — toggle is honoured for every role including owner.
  if (!hasPermission(user, 'dashboard_personal')) redirect('/dashboard')

  // TZ.11a — the ACTIVE studio's today (its row carries timezone).
  const zone = zoneOfLocation(user.activeLocation)
  const todayIso = todayStrIn(zone)

  const db = createServerClient()
  // TODAY-FEED.1 / HOME.3 — the triage feed and the item-level queue
  // fetch in parallel with the personal data; both gate per-source
  // internally and never throw. fetchTodayFeed is still needed for the
  // rows that are NOT home-queue sources (bookings/churn/tasks/lowfill);
  // its approvals/issues/invoices/whatsapp rows are no longer rendered,
  // since assembleHomeQueue now covers those same sources at item level
  // — R1 (HOME.3 review rider) passes `skip: QUEUE_MIGRATED_IDS` so
  // fetchTodayFeed doesn't bother COMPUTING them either (previously
  // getPendingApprovalsCount fired once here and once more inside
  // assembleHomeQueue, every page load).
  const [res, feedRows, queue, handover] = await Promise.all([
    // A4 REVENUEMTD.1 — the same studio today as the month grid, so "This
    // week" never lags a day behind it between 00:00 and 01:00 local.
    fetchPersonalDashboardData(db, user.id, user.activeLocation?.id, { todayIso }),
    fetchTodayFeed(db, user, user.activeLocation?.id, { skip: QUEUE_MIGRATED_IDS, zone }),
    assembleHomeQueue(db, user),
    // HANDOVER.1 — sent with the page. A failed read is null: HandoverNotes
    // reads again in the browser and says so if that fails too.
    user.activeLocation?.id
      ? listHandovers(db, user, user.activeLocation.id).then((r) => r.data || null).catch(() => null)
      : null,
  ])
  if (!res.success) {
    return (
      <Notice tone="rose" role="alert">Failed to load dashboard: {res.error}. Refresh the page to try again.</Notice>
    )
  }

  const secondaryFeedRows = feedRows.filter((row) => !QUEUE_MIGRATED_IDS.includes(row.id))
  const queueGroups = groupQueueRows(queue.rows, queue.counts)
  const queueDegraded = Boolean(queue.degraded && queue.degraded.length)
  const queueEmpty = queue.total === 0 && !queueDegraded
  // FU-COSMETICS (c) — registry-internal degradation: queue.total came
  // from getPendingApprovalsCount's own query path (a provider's
  // .countPending()), independent of the .fetchPending() path that
  // materialises queue.rows (src/lib/approvals/registry.js) — so the two
  // can disagree when only one of a provider's two query paths fails.
  // total > 0 with rows.length === 0 means the header would otherwise
  // show a confident "N+" over what renders as nothing at all (queueGroups
  // is null below 3 sources, and the flat-list branch has zero rows to
  // show) — indistinguishable from a broken page. queueCountLabel already
  // drops the "+" for this exact case; this adds the explanation.
  const queueRowsDelayed = queue.rows.length === 0 && queue.total > 0

  const {
    weekShifts, weekStartIso, weekEndIso,
    nextWeekShifts, nextWeekStartIso, nextWeekEndIso,
    shiftsThisWeek, hoursThisWeek,
    myPostedSwaps, myPendingTimeOff, unreadInbox,
    monthShifts, monthStartIso, monthEndIso,
    shiftsThisMonth, hoursThisMonth,
  } = res.data

  // Roster v2 phases 2 + 3 + 5 — manager / owner alerts.
  // Master sees these chips across all assigned locations.
  const isManager = user.role === 'master' || MANAGER_ROLES.includes(user.role)
  // Owner-only chip: pending roster approvals. Master counts as owner
  // for approval purposes; otherwise the user is "owner-somewhere"
  // if any of their per-location assignments has role='owner'.
  const ownerLocationIds = user.role === 'master'
    ? (user.locations || []).map(l => l.id)
    : Object.entries(user.rolesByLocation || {})
        .filter(([, role]) => role === 'owner')
        .map(([id]) => id)
  const isOwnerSomewhere = ownerLocationIds.length > 0

  // RUNWAY.1 — studios where THIS user can publish a roster (the gate on
  // POST /api/schedule/rosters). Deliberately not `locIds` below, which is
  // every studio the user belongs to: whether next week is published is
  // manager information, and hasRoleAtLocation judges the role AT that studio,
  // not the active one. Started here and awaited after the block below so the
  // two reads overlap. A failed read shows NO chip: an alert must never claim
  // a problem it could not read.
  const runwayLocations = (user.locations || []).filter((l) => hasRoleAtLocation(user, l.id, MANAGER_ROLES))
  const runwayPromise = runwayLocations.length > 0
    ? fetchRosterRunways(db, runwayLocations.map((l) => l.id)).catch(() => ({ success: false }))
    : Promise.resolve({ success: false })

  // ROSTERVIS.1 — empty AND below-minimum shifts. This chip used to count only
  // shifts with zero coaches, so a shift at 1 of 2 never raised it.
  let staffingGaps = { empty: 0, short: 0, total: 0 }
  let incompletePay = { count: 0, sample: [] }
  let pendingApprovals = 0
  if (isManager || isOwnerSomewhere) {
    const locIds = user.role === 'master'
      ? (user.locations || []).map(l => l.id)
      : getUserLocationIds(user)
    const [staffingGapsRes, payRes, approvalsRes] = await Promise.all([
      fetchStaffingGapsThisWeek(db, locIds),
      fetchIncompletePayProfiles(db, locIds),
      isOwnerSomewhere ? fetchPendingRosterApprovalsCount(db, ownerLocationIds) : Promise.resolve({ success: true, data: { count: 0 } }),
    ])
    if (staffingGapsRes.success) staffingGaps = staffingGapsRes.data
    if (payRes.success) incompletePay = payRes.data
    if (approvalsRes.success) pendingApprovals = approvalsRes.data.count
  }

  const runwayRes = await runwayPromise
  const rosterRunways = runwayRes.success
    ? runwayLocations
        .map((l) => ({ id: l.id, name: l.name, runway: runwayRes.data.byLocation[l.id] }))
        .filter((r) => r.runway)
    : []

  // Show the per-shift location chip only when the user is assigned
  // to 2+ locations — otherwise it's redundant clutter for staff
  // who only ever work at one gym.
  const showLocation = (user.locations || []).length > 1

  // A manager's phone shows what needs them before their own roster; anyone
  // else's shows the roster first. Wide screens show both side by side.
  const attentionFirst = isManager || isOwnerSomewhere
  const hasAlerts = pendingApprovals > 0 || rosterRunways.length > 0 || (isManager && (staffingGaps.total > 0 || incompletePay.count > 0))

  const attention = (
    <Aside key="attention" className="lg:col-start-2 lg:row-span-2 lg:row-start-1">
      {/* HOME.3: one row per approval, email or conversation, each a link into
          its own page. Always drawn, so an empty queue reads as a confirmed
          "all clear" and not as a missing section. */}
      <Section title="Needs attention" count={queueCountLabel(queue.total, queue.rows.length)} line={false}>
        {queue.counts.mail === null && (
          // EMAIL-TICKET-CLEANUP.2: a failed mailbox read is "we don't know",
          // never a confident zero.
          <Quiet className="!py-1">Email unavailable right now</Quiet>
        )}
        {queueRowsDelayed && <Quiet className="!py-1">Some sources may be delayed</Quiet>}
        {queueEmpty ? (
          <p className="rounded-xl bg-un1t-bg px-4 py-4 text-sm text-un1t-subtle">Nothing needs your attention</p>
        ) : queueGroups ? (
          // Three or more sources: a heading each, with its own true count.
          <div className="space-y-5 pt-1">
            {queueGroups.map((group) => (
              <Section
                key={group.key}
                as="h3"
                title={group.label}
                count={group.count}
                action={<Link href={group.href} className={LINK}>View all</Link>}
              >
                <QueueRows rows={group.rows} />
              </Section>
            ))}
          </div>
        ) : queue.rows.length > 0 ? (
          <div className="border-t border-un1t-border"><QueueRows rows={queue.rows} /></div>
        ) : null}
      </Section>

      {/* TODAY-FEED.1: every feed row the queue does not own. */}
      {secondaryFeedRows.length > 0 && (
        <Section title="Also today" count={secondaryFeedRows.length}>
          <Rows>
            {secondaryFeedRows.map((row) => (
              <Row
                key={row.id}
                title={row.label}
                subtitle={feedSubtitle(row)}
                end={<span className="text-xl font-bold tabular-nums text-un1t-text">{row.count}</span>}
                href={row.href}
              />
            ))}
          </Rows>
        </Section>
      )}

      <OnWithYouToday locationId={user.activeLocation?.id} todayIso={todayIso} currentProfileId={user.id} />
    </Aside>
  )

  const roster = (
    <div key="roster" className="min-w-0 space-y-9 lg:col-start-1">
      <MonthRoster
        weeks={buildMonthMatrix(monthStartIso, monthEndIso, monthShifts, todayIso)}
        monthLabel={`${formatRecordDay(monthStartIso, zone, DAY_MONTH)} to ${formatRecordDay(monthEndIso, zone, DAY_MONTH)}`}
        monthSummary={`${plural(shiftsThisMonth, 'shift')}, ${plural(hoursThisMonth, 'hour')}`}
        weekPanels={[
          { title: 'This week', startIso: weekStartIso, endIso: weekEndIso, shifts: weekShifts },
          { title: 'Next week', startIso: nextWeekStartIso, endIso: nextWeekEndIso, shifts: nextWeekShifts },
        ]}
        todayIso={todayIso}
        showLocation={showLocation}
        employmentType={user.employment_type}
      />

      <div className="grid gap-x-9 gap-y-8 [grid-template-columns:repeat(auto-fill,minmax(min(100%,340px),1fr))]">
        {/* CT-P3b: accept or decline a swap offered to you, claim an open one.
            Draws nothing when there is none. */}
        <SwapActions locationId={user.activeLocation?.id} />
        {/* REPLACE.1b: shifts a manager offered to the team that I could take. */}
        <OfferedShifts locationId={user.activeLocation?.id} />
        <MyRequests postedSwaps={myPostedSwaps || []} timeOff={myPendingTimeOff} zone={zone} />
      </div>
    </div>
  )

  return (
    <>
      <div className="mb-5">
        <h2 className="text-xl font-bold text-un1t-text green:text-2xl">
          {formatRecordDay(todayIso, zone, { weekday: 'long', day: 'numeric', month: 'long' })}
        </h2>
        <p className="text-sm text-un1t-subtle [&>a]:inline-block [&>a]:underline [&>a]:underline-offset-4 max-md:[&>a]:py-3">
          <Link href="/schedule">{plural(hoursThisWeek, 'hour')} on {plural(shiftsThisWeek, 'shift')} this week</Link>
          {', '}
          {unreadInbox > 0
            ? <Link href="/communications">{plural(unreadInbox, 'unread message')}</Link>
            : 'no unread messages'}
        </p>
      </div>

      {/* HANDOVER.1: what the last people on left, above everything else on
          every screen size. Draws nothing when there is none. */}
      <HandoverNotes key={user.activeLocation?.id} locationId={user.activeLocation?.id} initial={handover} className="mb-8" />

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_300px] lg:grid-rows-[auto_1fr] lg:gap-x-9">
        {/* Most urgent first: a roster waiting for approval keeps staff from
            seeing their shifts. */}
        {hasAlerts && <div className="grid content-start gap-2.5 [grid-template-columns:repeat(auto-fit,minmax(min(100%,330px),1fr))] lg:col-start-1 lg:row-start-1">
          {isOwnerSomewhere && pendingApprovals > 0 && (
            <AlertTile
              href="/schedule/approvals"
              tone="plum"
              title={`${plural(pendingApprovals, 'roster')} waiting for approval`}
              detail={`Manager-submitted draft${pendingApprovals === 1 ? '' : 's'} over budget. Staff can't see their shifts until you approve.`}
            />
          )}
          {/* ROSTERVIS.1: rose while any shift has no coach at all, apricot when
              every gap is a below-minimum one. */}
          {isManager && staffingGaps.total > 0 && (
            <AlertTile
              href="/schedule"
              tone={staffingGaps.empty > 0 ? 'rose' : 'apricot'}
              title={staffingGapsHeadline(staffingGaps)}
              detail={staffingGapsBreakdown(staffingGaps)}
            />
          )}
          {/* RUNWAY.1: one per studio this user can publish at; the studio is
              named only when the user has more than one. */}
          {rosterRunways.map((r) => (
            <RosterRunwayChip key={r.id} runway={r.runway} locationName={showLocation ? r.name : ''} />
          ))}
          {isManager && incompletePay.count > 0 && (
            <AlertTile
              href="/settings/staff"
              title={`${plural(incompletePay.count, 'staff member')} missing pay data`}
              detail={`${incompletePay.sample.slice(0, 3).map(p => p.name).join(', ')}${incompletePay.count > 3 ? ` and ${incompletePay.count - 3} more` : ''}. Without a rate or contracted hours, their shifts cost €0 in the budget panel.`}
            />
          )}
        </div>}
        {attentionFirst ? [attention, roster] : [roster, attention]}
      </div>
    </>
  )
}

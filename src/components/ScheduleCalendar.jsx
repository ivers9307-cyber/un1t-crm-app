'use client'

// Roster v2 phase 2 — calendar now reads from /api/schedule/blocks
// (block-shaped data with nested shift_assignments) instead of the
// legacy flat /api/schedule/shifts. Each block renders as a single
// NEUTRAL card: time, assigned coaches, template name (ROSTERLOOK.1; see
// schedule/ShiftCard). Colour means staffing only: empty future blocks get a
// red dashed "Needs coach", below-minimum ones an amber "1 of 2"
// (ROSTERVIS.1). The toolbar says whether the period is published.
//
// (Historical: public.shifts was kept in sync via the mig 068/069
// bidirectional triggers during cutover; the table + triggers were
// dropped in mig 238 — every reader is on shift_blocks +
// shift_assignments now.)
//
// Writes:
//   - Assign coach: POST /api/schedule/blocks/[id]/assignments
//   - Remove coach: DELETE /api/schedule/assignments/[id]
//   - Remove block: DELETE /api/schedule/blocks/[id]   (rare)
// Copy-week / copy-month / publish hit /api/schedule/shifts/* — these
// now write the block/assignment model directly (RETIRE-SHIFTS-MIRROR.5b).
// Swap requests POST the shift_assignment id as requester_shift_id
// (RETIRE-SHIFTS-MIRROR.5c). The legacy public.shifts mirror is gone (mig 238).

import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { useRouter, usePathname, useSearchParams } from 'next/navigation'
import { MANAGER_ROLES, ADMIN_ROLES } from '@/lib/schemas'
// REPLACE.1a — the toast after a replace.
import { replaceResponseOutcome } from '@/lib/shift-replace'
// ROSTER-FIX.6c — getMonday / addDays / formatDate were re-implemented here,
// byte-for-byte, beside the lib copies this file already imported from. One
// definition now: a change to the local-day rule cannot land on the server
// and miss the calendar.
import { addDays, formatDate, getMonday, liveAssignments, getMonthStart, monthStartForWeek, spendMonthForView, weekStartForMonth, periodsOverlap, periodCovers } from '@/lib/roster'
// ROSTERVIS.1 — one staffing answer (empty / short / ok) and one publication
// answer for every surface; see the module header.
import { countStaffingGaps, futureBlockStaffing, periodPublicationStatus } from '@/lib/roster-staffing'
// ROSTER-FIX.4 — the server refuses a publish that would leave two published
// rosters over the same days. `overlapping_roster` is a code, not copy; the
// sentence it becomes is shared with the approvals queue so one refusal reads
// the same wherever the operator meets it.
import { OVERLAP_ERROR, overlapMessage } from '@/lib/roster-overlap-message'
import { publishedSummaryLine } from '@/lib/publish-summary'
// ROSTERROLE.1 — the role at the ROSTER's studio, the same answer the route
// reaches for with hasRoleAtLocation. `@/lib/auth` cannot enter a client
// bundle, so the two checks share this pure module instead of a second copy.
import { hasRoleAtLocation } from '@/lib/role-at-location'
// ROSTER-FIX.6c — this file had its own copy of this flattener
// (flattenBlocksToShifts), which is now the exported lib one; see the note on
// it for which of the two behaviours survived the merge.
import { blocksToShiftRows } from '@/lib/roster-summary'
import { copyResultToast } from '@/lib/roster-copy'
import RosterSummaryPanel from './RosterSummaryPanel'
import ScheduleErrorBanner from './schedule/ScheduleErrorBanner'
import SchedulePartialLoadNote, {
  STAFF_UNAVAILABLE_MESSAGE, TEMPLATES_UNAVAILABLE_MESSAGE,
} from './schedule/SchedulePartialLoadNote'
import RosterChangeLogDrawer from './schedule/RosterChangeLogDrawer'
import ClassCoachPreviewDialog from './schedule/ClassCoachPreviewDialog'
// REPLACE.1b — "Offer to team" in the block dialog.
import { useShiftOffers } from './schedule/useShiftOffers'
import { offerPostResultText } from '@shared/offer-to-team'
import { clashAnywayText as clashAnyway } from '@shared/studio-travel'
import { publishedRosterIdsIn } from '@/lib/roster-compare-format'
import PublicationStatusChip from './schedule/PublicationStatusChip'
// ROSTER-FIX.6a — the six-endpoint fan-out, its error handling and its
// request-ordering guard live in the hook now; see its header for why.
import { useScheduleData, EDIT_REFRESH_SLICES } from './schedule/useScheduleData'
import { useWeekCost } from './schedule/useWeekCost'
import { useDraftRosters } from './schedule/useDraftRosters'
// ROSTERLOOK.1 — the toolbar row, and the pure model that says what is on it.
import RosterToolbar from './schedule/RosterToolbar'
import EmptyWeekCopy from './schedule/EmptyWeekCopy'
import StaffingGapsBanner from './schedule/StaffingGapsBanner'
import WeeklyHoursNotice from './schedule/WeeklyHoursNotice'
import MonthGrid from './schedule/MonthGrid'
import WeekGrid from './schedule/WeekGrid'
import BulkAssignBar from './schedule/BulkAssignBar'
import RotaToast from './schedule/RotaToast'
import GridAddShiftModal from './schedule/GridAddShiftModal'
import CopyRosterModal from './schedule/CopyRosterModal'
import AssignCoachModal from './schedule/AssignCoachModal'
import CreateBlockModal from './schedule/CreateBlockModal'
import PublishRosterModal from './schedule/PublishRosterModal'
import SwapModal from './schedule/SwapModal'
import BlockDetailModal from './schedule/BlockDetailModal'
import { DAY_LABELS } from './schedule/rota-days'
import { useConfirm, anywayQuestion } from './schedule/useConfirm'
import { Loading } from '@/components/ui'
import { formatTimeRange12h } from '@/lib/schedule-overlap'
import { blockEditNoticeText } from '@/lib/block-edit'
import { rosterToolbarModel, emptyWeekCopyPrompt, fillUsualResultToast, templatesHaveUsualCoaches } from '@/lib/roster-card-model'
// GRID.1 — the Coaches layout: the coach-by-day grid, its read, and its pure model.
import RosterGrid from './schedule/RosterGrid'
import { useRosterGrid, browserStorage } from './schedule/useRosterGrid'
import { buildRosterGrid, gridAddOptions, loadRosterLayout, saveRosterLayout, DEFAULT_ROSTER_LAYOUT } from '@/lib/roster-grid-model'

// ROSTER-FIX.6a-8 — how long a success/warning toast stays up. Errors never
// expire; see the effect that consumes this.
const TOAST_TTL_MS = 6000
const canManage = (role) => MANAGER_ROLES.includes(role)

// Inverse of formatDate — parse a YYYY-MM-DD URL param into a local
// Date at midnight. Critical for SCHEDULE-PERSIST.1: `new Date('2026-
// 05-20')` parses as UTC midnight which becomes 01:00 Sunday in BST
// — the wrong day. We split the string and use the (y, m, d) ctor
// which is timezone-naive.
function parseLocalDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null
  const [y, m, d] = s.split('-').map(Number)
  const dt = new Date(y, m - 1, d)
  return Number.isNaN(dt.getTime()) ? null : dt
}

function addMonths(date, months) {
  const d = new Date(date)
  d.setMonth(d.getMonth() + months)
  return d
}

function getMonthGridRange(monthStart) {
  const start = getMonday(monthStart)
  const end = addDays(start, 41)
  return { start, end }
}

// ROSTERROLE.1 — publishing over budget without an approval is an OWNER
// decision, judged at the roster's studio (the route uses the same set).
const OWNER_ROLES = ['owner']

// SLOTREMOVAL.1 — a deleted slot is remembered (shift_block_removals), so the
// nightly schedule and roster copies no longer bring it back. Say so, say how
// to undo it, and point a "never on this day" intent at the template.
const DELETE_SLOT_TEXT =
  'Any assigned coaches are removed too.\n\n' +
  "The nightly schedule won't recreate this slot, and copying a roster won't add it back. " +
  'To restore it, use Add Slot on this day and pick the same template.\n\n' +
  'If this shift should stop running every week, deactivate its template in Manage templates instead.'

// ROSTERLOOK.1 — `onOpenDayOverview(dateStr, headerEl)`: a manager's day
// header asks the parent to open the Studio Overview for that day, and hands
// over its own element so the dialog can give focus back to it (Safari does
// not focus a clicked button, so the opener cannot be inferred). Optional:
// rendered alone (every test but one) the headers are plain, not dead buttons.
export default function ScheduleCalendar({ user, onRangeChange, onDataChange, focusShift, onOpenDayOverview }) {
  const { ask, dialog: confirmDialog } = useConfirm()
  // SCHEDULE-PERSIST.1 — week / month / view persisted in the URL so
  // refresh keeps the operator's position. Before this, the state
  // initialised from `new Date()` on every mount, so a page refresh
  // bounced back to "this week". URL params (`?view=...&week=...&
  // month=...`) also enable bookmarking and link-sharing — managers
  // can paste "look at this week's staffing" links to colleagues.
  //
  // Reads on mount, writes on every state change via router.replace
  // (no history entries so back-button doesn't have to undo N week
  // clicks). Both date params are normalised at parse time —
  // weekStart snaps to its Monday, monthStart snaps to its first.
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()

  const [weekStart, setWeekStart] = useState(() => {
    const parsed = parseLocalDate(searchParams.get('week'))
    return getMonday(parsed || new Date())
  })
  const [monthStart, setMonthStart] = useState(() => {
    const parsed = parseLocalDate(searchParams.get('month'))
    return getMonthStart(parsed || new Date())
  })
  const [viewType, setViewType] = useState(() => {
    const v = searchParams.get('view')
    return v === 'month' || v === 'week' ? v : 'week'
  })

  // Mirror state → URL whenever the operator navigates / switches
  // view. Uses window.location.search (not the searchParams hook) to
  // build off the current URL because including searchParams in the
  // dep array would re-fire this effect every time `router.replace`
  // updates the URL, creating a churn loop. window.location.search is
  // safe inside useEffect (client-only). Preserves any unrelated query
  // params (defensive — the /schedule route doesn't have any today).
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    params.set('view', viewType)
    params.set('week', formatDate(weekStart))
    params.set('month', formatDate(monthStart))
    router.replace(`${pathname}?${params.toString()}`, { scroll: false })
  }, [viewType, weekStart, monthStart, pathname, router])

  // Mig 125: notify parent (ScheduleTabs) of the visible date range
  // so the StudioOverviewDialog beside us can re-fetch its per-day demand
  // summary. Fires every time the operator switches week / month or
  // navigates date. Uses formatDate(YYYY-MM-DD) for the wire shape.
  useEffect(() => {
    if (typeof onRangeChange !== 'function') return
    const innerStart = viewType === 'month' ? getMonthGridRange(monthStart).start : weekStart
    const innerEnd   = viewType === 'month' ? getMonthGridRange(monthStart).end   : addDays(weekStart, 6)
    onRangeChange({
      from: formatDate(innerStart),
      to:   formatDate(innerEnd),
      viewType,
    })
  }, [weekStart, monthStart, viewType, onRangeChange])

  const [viewMode, setViewMode] = useState('all') // 'my' or 'all'
  // GRID.1 — Days (the day-column cards, the default) or Coaches (the coach-by-
  // day grid, managers in week view). Per viewer, per browser, in localStorage;
  // every access is inside loadRosterLayout/saveRosterLayout's try/catch. Read
  // AFTER mount, not in the useState initialiser: the server render has no
  // storage, and a different first client render is a hydration mismatch. The
  // cost is one Days paint before the grid on a reload (a browser check).
  const [rosterLayout, setRosterLayout] = useState(DEFAULT_ROSTER_LAYOUT)
  useEffect(() => { setRosterLayout(loadRosterLayout(browserStorage(), user.id)) }, [user.id])
  const chooseRosterLayout = useCallback((next) => {
    setRosterLayout(next)
    saveRosterLayout(browserStorage(), user.id, next)
  }, [user.id])
  const [assignTarget, setAssignTarget] = useState(null) // { block } when picking a coach
  // GRIDEDIT.1 — { profileId, name, date } while picking a shift from the grid.
  const [gridAdd, setGridAdd] = useState(null)
  const [gridAdding, setGridAdding] = useState(false)
  const [replaceTarget, setReplaceTarget] = useState(null) // REPLACE.1a — { block, assignment }
  const [createTarget, setCreateTarget] = useState(null) // { date } when adding an ad-hoc block
  const [publishing, setPublishing] = useState(false)
  const [copying, setCopying] = useState(false)
  // COPYMODES.1 — { period: 'week'|'month', sourceLabel, targetLabel, source, target }
  // while the operator is choosing Exact copy vs From templates.
  const [copyModal, setCopyModal] = useState(null)
  const [swapModal, setSwapModal] = useState(null) // legacy shift-shaped row to swap
  const [publishModal, setPublishModal] = useState(null) // { week, month: {start,end,label}, defaultScope }
  // CHANGELOG.1 — { start, end, label } while the "Changes since publish"
  // drawer is open. The period is captured at click time so the drawer keeps
  // describing the period it was opened for.
  const [changeLog, setChangeLog] = useState(null)
  // CLASSCOACH.1 — { weekStart, label } while the class coach preview is open.
  const [classCoachWeek, setClassCoachWeek] = useState(null)
  // Where focus goes back to when the drawer closes. Safari and Firefox on
  // macOS do not focus a button on click, so Modal's own "where did focus come
  // from" reads <body> there and needs to be told.
  const changeLogTriggerRef = useRef(null)
  // SCHEDULE-PUBLISH-GUARD.1 — roster edits made since the last publish.
  // Drives the "you have unpublished changes" exit guard below.
  //
  // ROSTER-FIX.6a — this was one boolean for the whole screen, so editing
  // next week and then publishing THIS week cleared it and the operator
  // walked away from real unpublished changes with no warning; equally, a
  // published week kept nagging because an unrelated month was dirty. It is
  // now a set of 'YYYY-MM-DD..YYYY-MM-DD' period keys: an edit marks the
  // visible period, a publish clears every period it fully covers, and the
  // exit guard fires only when the period ON SCREEN is dirty.
  const [dirtyPeriods, setDirtyPeriods] = useState(() => new Set())
  // Block detail modal — clicking on a block card opens a popout
  // listing every assignment with edit affordances (override times,
  // remove, etc.). Replaces the cramped inline pencil/X icons.
  const [blockDetail, setBlockDetail] = useState(null) // shift_block row

  // ROSTER-FIX.6b-7 — where focus goes when a dialog closes and the control
  // that opened it no longer exists. Two flows do that: Add-coach is clicked
  // INSIDE the block-detail dialog (which then hides), and the swap icon
  // closes that dialog outright. Without somewhere real to land, the operator
  // is dropped on document.body and has to Tab from the top of the page.
  const calendarRef = useRef(null)

  // BULK-ASSIGN.1 — multi-select mode for staffing a week's worth
  // of recurring shifts in one go. Toggle button in the header
  // flips clicks into selection-toggle behaviour; floating action
  // bar at the bottom takes a coach + posts /bulk-assign.
  const [selectMode, setSelectMode] = useState(false)
  const [selectedBlockIds, setSelectedBlockIds] = useState(new Set())
  const [bulkAssignBusy, setBulkAssignBusy] = useState(false)
  const [bulkAssignProfile, setBulkAssignProfile] = useState('')
  // ROSTER-FIX.6a — this started life as the bulk-assign toast; it is now the
  // one place every mutation on this screen reports success or failure, so a
  // dropped request can no longer vanish into a discarded promise.
  const [toast, setToast] = useState(null) // { id, kind, message }
  // ROSTER-FIX.6a-8 — a monotonic id per toast. Without it, two identical
  // failures in a row wrote the same object shape into state: React saw no
  // change worth remounting, so the second click looked like it had done
  // nothing at all. The id keys the container, so every report is a fresh node
  // even when the sentence is identical.
  const toastSeq = useRef(0)
  // Single-flight guard for the destructive actions in the block detail modal
  // (remove coach, delete slot). Double-clicking either used to fire two
  // DELETEs, the second 404ing into an alert about a row that was already gone.
  const [rowBusy, setRowBusy] = useState(false)
  // REPLACE.1a review 3 — `sticky`: a non-error toast that asks the manager
  // to do something (ring the coaches) stays until dismissed, like an error.
  function showToast(message, kind = 'error', { sticky = false } = {}) {
    setToast({ id: ++toastSeq.current, kind, message, sticky })
  }

  // ROSTER-FIX.6a-8 — success and warning toasts expire on their own; an
  // error stays until the operator dismisses it, because a failed mutation is
  // something they still have to act on and a toast that vanishes is a
  // discarded error with extra steps. Keying the effect on the toast id means
  // a replacement toast cancels the outgoing one's timer, and unmount clears
  // it, so a late timer can never blank a newer message.
  useEffect(() => {
    if (!toast || toast.kind === 'error' || toast.sticky) return undefined
    const timer = setTimeout(() => {
      setToast((current) => (current && current.id === toast.id ? null : current))
    }, TOAST_TTL_MS)
    return () => clearTimeout(timer)
  }, [toast])

  function toggleBlockSelection(blockId) {
    setSelectedBlockIds((prev) => {
      const next = new Set(prev)
      if (next.has(blockId)) next.delete(blockId)
      else next.add(blockId)
      return next
    })
  }

  function exitSelectMode() {
    setSelectMode(false)
    setSelectedBlockIds(new Set())
    setBulkAssignProfile('')
  }

  async function bulkAssign() {
    if (!bulkAssignProfile || selectedBlockIds.size === 0) return
    setBulkAssignBusy(true)
    setToast(null)
    const post = async (blockIds, extra = {}) => {
      const res = await fetch('/api/schedule/blocks/bulk-assign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ block_ids: blockIds, profile_id: bulkAssignProfile, ...extra }),
      })
      const j = await res.json().catch(() => ({}))
      return res.ok && j.success ? j : { failed: j.error || 'Bulk assign failed' }
    }
    try {
      let j = await post([...selectedBlockIds])
      if (j.failed) {
        showToast(j.failed)
        return
      }
      // CROSSGAP.1 — shifts that clash with the coach's other shifts (or leave
      // too little time between studios) were held: ask, then send just those.
      const held = j.skipped.filter((s) => s.reason === 'clash')
      if (held.length > 0 && await ask(anywayQuestion(clashAnyway(held.map((s) => s.message), 'Assign'), 'Assign'))) {
        const again = await post(held.map((s) => s.block_id), { confirm_clashes: true })
        if (!again.failed) {
          j = {
            ...j,
            assigned: [...j.assigned, ...again.assigned],
            skipped: [...j.skipped.filter((s) => s.reason !== 'clash'), ...again.skipped],
            warnings: [...new Set([...j.warnings, ...again.warnings])],
          }
        } else {
          j = { ...j, warnings: [...j.warnings, again.failed] }
        }
      }
      const parts = [`${j.assigned.length} assigned`]
      if (j.skipped.length > 0) {
        // Group skipped by reason for a compact summary.
        const counts = j.skipped.reduce((acc, s) => {
          acc[s.reason] = (acc[s.reason] || 0) + 1
          return acc
        }, {})
        const skippedSummary = Object.entries(counts).map(([k, v]) => `${v} ${k.replace(/_/g, ' ')}`).join(', ')
        parts.push(`${j.skipped.length} skipped (${skippedSummary})`)
      }
      const message = parts.join(' · ')
      // Through showToast so this toast gets an id and an expiry like the rest.
      showToast(
        j.warnings.length > 0 ? `${message}. ${j.warnings.join('. ')}` : message,
        j.warnings.length > 0 ? 'warning' : 'success'
      )
      exitSelectMode()
      await refreshAfterMutation()
    } catch {
      // ROSTER-FIX.6a — a raw TypeError ("Failed to fetch") told the operator
      // nothing actionable; say what happened and what to do.
      showToast('Network error, please try again')
    } finally {
      setBulkAssignBusy(false)
    }
  }

  const locationId = user.activeLocation?.id
  const isManager = canManage(user.role)
  // CONTRACTVIS.1 (Richard, 27 Sep) — a colleague's contracted hours are for
  // owner / manager / master at THIS studio only, judged AT the calendar's
  // studio (hasRoleAtLocation, as SCHEDROLES does) rather than by user.role:
  // the two agree while the calendar only shows the active studio, but the
  // per-studio check survives a studio switcher and a user.role that fell back
  // to a role held elsewhere. It gates the staff read's include=contract, the
  // week-cost read, the Weekly hours notice and the FTE bars; the servers
  // enforce the same rule on their own.
  const canSeeContract = hasRoleAtLocation(user, locationId, ADMIN_ROLES)
  const todayStr = formatDate(new Date())

  // A phone shows one day of the week: the one chosen, else today, else Monday.
  const [phoneDay, setPhoneDay] = useState(null)
  const weekDates = Array.from({ length: 7 }, (_, i) => formatDate(addDays(weekStart, i)))
  const shownPhoneDay = [phoneDay, todayStr].find((d) => weekDates.includes(d)) || weekDates[0]

  const weekEnd = addDays(weekStart, 6)
  const weekLabel = `${weekStart.toLocaleDateString('en-IE', { day: 'numeric', month: 'short' })} – ${weekEnd.toLocaleDateString('en-IE', { day: 'numeric', month: 'short', year: 'numeric' })}`
  const monthGrid = getMonthGridRange(monthStart)
  const monthLabel = monthStart.toLocaleDateString('en-IE', { month: 'long', year: 'numeric' })

  // ROSTER-FIX.6a — the period the operator is looking at, in the same shape
  // the publish modal submits (week bounds, or calendar-month bounds, NOT the
  // month grid, which bleeds into the neighbouring months). One key format,
  // 'YYYY-MM-DD..YYYY-MM-DD', so a publish can clear exactly what it covered.
  const visibleMonthEnd = useMemo(
    () => new Date(monthStart.getFullYear(), monthStart.getMonth() + 1, 0),
    [monthStart]
  )
  const visiblePeriodKey = useMemo(() => (
    viewType === 'month'
      ? `${formatDate(monthStart)}..${formatDate(visibleMonthEnd)}`
      : `${formatDate(weekStart)}..${formatDate(addDays(weekStart, 6))}`
  ), [viewType, weekStart, monthStart, visibleMonthEnd])
  // ROSTER-FIX.6a — warn on any INTERSECTION, not on an exact key match. Edit
  // in week view, switch to Month, and the visible key changes from the week
  // to the month while the unpublished edits stay on screen; exact equality
  // dropped the warning on that switch (and on the reverse), which was a
  // regression against the old screen-wide boolean. The asymmetry with
  // clearDirtyPeriodsCoveredBy below is deliberate and is spelled out beside
  // the two predicates in @/lib/roster: you warn on any overlap, you only
  // clear what a publish FULLY covered.
  const isVisiblePeriodDirty = useMemo(
    () => [...dirtyPeriods].some((key) => periodsOverlap(key, visiblePeriodKey)),
    [dirtyPeriods, visiblePeriodKey]
  )

  // A publish clears every dirty period it FULLY covers. Publishing the month
  // therefore clears the weeks inside it; publishing one week leaves a dirty
  // month alone, because the rest of that month is still unpublished.
  const clearDirtyPeriodsCoveredBy = useCallback((periodStart, periodEnd) => {
    const publishedKey = `${periodStart}..${periodEnd}`
    setDirtyPeriods((prev) => new Set([...prev].filter((key) => !periodCovers(publishedKey, key))))
  }, [])

  // ROSTER-FIX.6a — the fan-out, its try/catch and its request-ordering
  // guard now live in useScheduleData. Nothing else about the shapes changed.
  // REPORTS.2 — contractor spend follows the period in view: Month view's
  // month, or in Week view the month holding most of the visible week. It
  // used to stay on `monthStart`, which Week view never moves, so paging
  // weeks into the next month kept showing the last month you had viewed.
  const spendMonth = spendMonthForView({ viewType, weekStart, monthStart })
  const rangeStart = formatDate(viewType === 'month' ? monthGrid.start : weekStart)
  const rangeEnd = formatDate(viewType === 'month' ? monthGrid.end : weekEnd)
  const {
    blocks, templates, staff, timeOff, holidays, contractorSpend, availability,
    loading, initialLoading, refreshing, error, showingStaleData, partialErrors, successCount, refresh: fetchData,
  } = useScheduleData({
    locationId,
    startDate: rangeStart,
    endDate: rangeEnd,
    spendReferenceDate: formatDate(spendMonth.monthStart),
    // ROSTERLOAD.1 (review B1) — the spend route is manager-only, and `staff`
    // and `reception` both reach this calendar. Asking anyway got a 403 on
    // every coach's load, which on main blanked the whole roster. Same gate
    // useWeekCost is enabled on, below.
    canReadSpend: isManager,
    // AVAIL.1 — manager-only, same gate as spend (the route is MANAGER_ROLES at the studio).
    canReadAvailability: isManager,
    canReadContract: canSeeContract,
  })
  // ROSTERLOAD.1 — a side read can fail now without failing the roster, so
  // the actions that depend on it must not offer an empty list as if it were
  // the truth. A slice the hook KEPT from an earlier load of the same scope is
  // still usable; only a cleared one disables anything.
  const staffUnavailable = partialErrors?.staff && !partialErrors.staff.kept ? STAFF_UNAVAILABLE_MESSAGE : null
  const templatesUnavailable = partialErrors?.templates && !partialErrors.templates.kept ? TEMPLATES_UNAVAILABLE_MESSAGE : null
  // The shifts of the dates on screen never arrived: no part of the page may read as an empty rota.
  const rosterMissing = Boolean(error) && !showingStaleData
  const leaveMissing = Boolean(partialErrors?.timeOff && !partialErrors.timeOff.kept)
  // GRID.1 — the Coaches grid's own "availability not shown" note (CANDIDATES.1
  // removed the picker's use of this flag; the grid still needs it).
  const availabilityMissing = Boolean(partialErrors?.availability && !partialErrors.availability.kept)
  // ROSTER-FIX.6c — its own hook, not a seventh slice of the fan-out above: a
  // summary panel must not be able to take the roster down with it. See its
  // header. Owner/manager/master-gated on the client too (CONTRACTVIS.1): a
  // coach's calendar never fires a request the route would answer 403, and a
  // head coach's never asks for contract-measured hours the route withholds.
  const { weekCost, refreshWeekCost } = useWeekCost({
    locationId,
    weekStart: formatDate(weekStart),
    enabled: canSeeContract,
  })
  // ROSTERVIS.1 — drafts awaiting approval, for the publication chip. Manager
  // only: a coach's feed is published-only, so there is nothing to tell them.
  const { draftRosters, refreshDraftRosters } = useDraftRosters({ locationId, enabled: isManager })
  // GRID.1 — the grid's own read, made only while the grid is on screen. Its
  // own hook, like useWeekCost: the grid failing must never take the roster
  // down. Leave, availability and bank holidays are NOT re-read: this calendar
  // already holds them for exactly this week (the week view's range), and the
  // availability overlay applies the Days view's own per-day rule
  // (dayAvailabilityRules, todayIso) so the two layouts cannot disagree.
  const showCoachGrid = isManager && viewType === 'week' && rosterLayout === 'coaches'
  const { grid: gridData, gridError, gridLoading, refreshGrid } = useRosterGrid({
    locationId, weekStart: formatDate(weekStart), enabled: showCoachGrid,
  })
  const rosterGridModel = useMemo(
    () => (gridData ? buildRosterGrid({ weekStart: formatDate(weekStart), grid: gridData, timeOff, availability, todayIso: todayStr }) : null),
    [gridData, weekStart, timeOff, availability, todayStr],
  )
  // Dismissed separately from the hook's own state so the operator can clear a
  // banner without it reappearing until the next failure.
  //
  // 🔴 KEYED ON THE MESSAGE, NOT ON `error`'s IDENTITY, and the difference is
  // the whole feature. refresh() sets error to null and then back again on
  // EVERY cycle, so `[error]` re-armed the dismissal twice per refresh — the
  // operator cleared the banner, a background refresh they never asked for ran,
  // and the identical banner returned carrying no new information. The comment
  // above has always described the intent; the dependency did not deliver it.
  // Found because a test had to wait for the refreshes to settle before
  // dismissing, which is the shape of a test working around a product bug.
  //
  // A DIFFERENT failure still re-raises, because that is new information. So
  // does an explicit Retry: the operator asked, and they are owed the outcome
  // even when it is the same words. A successful load clears `error` outright,
  // so the banner goes on its own and there is nothing to re-arm.
  const [errorDismissed, setErrorDismissed] = useState(false)
  // What was on screen when they dismissed. Both halves are needed: the
  // message, so a DIFFERENT failure still speaks up, and the success count, so
  // the same message after a load that WORKED counts as new rather than as the
  // same old thing. Without the count, a failure dismissed this morning would
  // silence an identical failure this afternoon.
  const dismissedAt = useRef({ message: null, successCount: -1 })
  useEffect(() => {
    // A null between refreshes is not a new failure — it is refresh() clearing
    // the slot on its way to setting it again, and treating it as one is what
    // re-armed the dismissal twice per cycle.
    if (!error) return
    const seen = dismissedAt.current
    if (error === seen.message && successCount === seen.successCount) return
    setErrorDismissed(false)
  }, [error, successCount])
  const dismissError = useCallback(() => {
    dismissedAt.current = { message: error, successCount }
    setErrorDismissed(true)
  }, [error, successCount])
  const retryLoad = useCallback(() => {
    // The operator asked for this one, so its outcome is owed to them even if
    // the words come back identical.
    dismissedAt.current = { message: null, successCount: -1 }
    setErrorDismissed(false)
    fetchData()
  }, [fetchData])

  // OVERVIEW-REFRESH.1 — call this from mutation handlers (assign,
  // unassign, create, delete, bulk-assign, publish, copy-week, etc.)
  // instead of fetchData() directly. It refetches the calendar AND
  // bumps the parent's dataVersion counter so StudioOverviewStrip
  // refetches in lockstep. We deliberately don't put this in fetchData
  // itself because fetchData also runs on navigation (week / month /
  // date change) — and the overview strip already refetches on those
  // via its own `range` dep, so an extra bump there would just cause
  // a redundant overview fetch.
  const refreshAfterMutation = useCallback(async (opts = {}) => {
    // ROTAREFRESH.1 — an edit re-reads the shifts and what follows them
    // (contractor spend), not the templates, coaches, holidays, leave and
    // availability it cannot change. The grid stays on screen meanwhile.
    await fetchData({ only: EDIT_REFRESH_SLICES })
    // ROSTER-FIX.6c — the hours panel used to be derived from `blocks`, so it
    // moved on its own. It is a separate fetch now and has to be told.
    refreshWeekCost()
    // GRID.1 — the grid is a separate read too; it must follow every edit.
    // A no-op while the grid is not on screen (useRosterGrid's `enabled`).
    refreshGrid()
    // ROSTERVIS.1 — a publish can create (or an approval elsewhere clear) a
    // draft; re-read so the header chip follows.
    refreshDraftRosters()
    onDataChange?.()
    // Every edit marks the VISIBLE period dirty so the exit guard fires until
    // the operator publishes that period. Publish opts out (markDirty: false)
    // and clears the periods it covered.
    if (opts.markDirty !== false) {
      setDirtyPeriods((prev) => new Set(prev).add(visiblePeriodKey))
    }
  }, [fetchData, refreshWeekCost, refreshGrid, refreshDraftRosters, onDataChange, visiblePeriodKey])

  // ROSTER-FIX.6a — switching location swaps the whole roster out from under
  // the guard; the old location's unpublished edits are no longer reachable
  // from this screen, so keeping them dirty only produces a confusing prompt.
  useEffect(() => { setDirtyPeriods(new Set()) }, [locationId])

  // SCHEDULE-PUBLISH-GUARD.1 — warn before leaving with unpublished roster
  // changes. beforeunload covers tab close / refresh / external navigation;
  // the capture-phase click handler covers in-app link clicks (App Router
  // has no built-in route-change block).
  useEffect(() => {
    if (!isVisiblePeriodDirty) return undefined
    let leaving = false
    const onBeforeUnload = (e) => { e.preventDefault(); e.returnValue = '' }
    const onClickCapture = (e) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const a = e.target?.closest?.('a[href]')
      if (!a || a.target === '_blank' || a.hasAttribute('download')) return
      const href = a.getAttribute('href')
      if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:')) return
      let url
      try { url = new URL(href, window.location.origin) } catch { return }
      if (url.origin !== window.location.origin || url.pathname === window.location.pathname) return
      // The link waits for the answer; "yes" presses it again.
      if (leaving) return
      e.preventDefault()
      e.stopPropagation()
      ask({
        title: 'Leave without publishing?', text: 'You have unpublished roster changes.',
        confirmLabel: 'Leave page', cancelLabel: 'Stay here',
      }).then((yes) => {
        if (!yes) return
        if (!a.isConnected) { router.push(url.pathname + url.search + url.hash); return }
        leaving = true
        a.click()
        leaving = false
      })
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    document.addEventListener('click', onClickCapture, true)
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload)
      document.removeEventListener('click', onClickCapture, true)
    }
  }, [isVisiblePeriodDirty, ask, router])

  // Filter staff to those assigned to this location
  const locationStaff = staff.filter(s =>
    s.active && (s.profile_locations || []).some(pl => pl.location_id === locationId)
  )

  // Group blocks by day for the week view. "My" view filters to
  // blocks where the user has an assignment.
  const blocksByDay = DAY_LABELS.map((_, i) => {
    const date = formatDate(addDays(weekStart, i))
    const dayBlocks = blocks
      .filter(b => b.block_date === date)
      .filter(b => {
        if (viewMode === 'all') return true
        return liveAssignments(b.shift_assignments).some(a => a.profile_id === user.id)
      })
      .sort((a, b) => (a.start_time || '').localeCompare(b.start_time || ''))
    return dayBlocks
  })

  // Legacy-shape shifts for the swap-request modal. flatShifts[].id is the
  // shift_assignment id, which is exactly what POST /api/schedule/swaps wants
  // as requester_shift_id (RETIRE-SHIFTS-MIRROR.5c). The payroll calculator was
  // the other consumer until ROSTER-FIX.6c moved it to the server.
  const flatShifts = blocksToShiftRows(blocks)

  // Staffing-gap count for the publish toolbar — surfaces "you still have
  // shifts without enough coaches" as a friction signal before publishing.
  // ROSTERVIS.1 — below-minimum shifts count as well as empty ones.
  const staffingGapsThisWeek = countStaffingGaps(blocks, {
    from: formatDate(weekStart),
    to: formatDate(weekEnd),
    todayIso: todayStr,
  })
  // The same empty shifts, for the "No coach yet" row of the Coaches view.
  const uncoveredThisWeek = !showCoachGrid ? [] : blocks
    .filter((b) => weekDates.includes(b.block_date) && futureBlockStaffing(b, todayStr)?.status === 'empty')
    .sort((a, b) => String(a.start_time).localeCompare(String(b.start_time)))
    .map((b) => ({ block_id: b.id, date: b.block_date, time: formatTimeRange12h(b.start_time, b.end_time), name: b.shift_templates?.name || 'Shift' }))
  // COPYEMPTY.1 — an empty week (this one or later) offers "Copy last week"
  // as a card on the week itself; the More menu keeps the same action.
  const showEmptyWeekCopy = emptyWeekCopyPrompt(blocks, {
    isManager,
    viewType,
    // ROTAREFRESH.1 — only the first load of a week hides it; a save's
    // background refresh keeps the card (and the grid) on screen.
    loading: initialLoading,
    failed: Boolean(error),
    from: formatDate(weekStart),
    to: formatDate(weekEnd),
    thisWeekStart: formatDate(getMonday(new Date())),
  })

  // ROSTERVIS.1 — is the period on screen published? Week view: the week.
  // Month view: the calendar month (not the 6-week grid), the same bounds the
  // publish modal's month scope uses.
  const visiblePeriodStart = viewType === 'month' ? formatDate(monthStart) : formatDate(weekStart)
  const visiblePeriodEnd = viewType === 'month' ? formatDate(visibleMonthEnd) : formatDate(weekEnd)
  // REPLACE.1b — the open "Offer to team" offers on screen, keyed by shift
  // (managers only; a coach never asks).
  const offers = useShiftOffers({ locationId, startDate: visiblePeriodStart, endDate: visiblePeriodEnd, enabled: isManager })

  // CHANGELOG.1 — what the publication chip calls. Named, so the chip can move
  // (it lives in its own component) and carry one prop with it. A plain
  // function, not useCallback: the period strings derive from Date objects the
  // React Compiler cannot prove immutable, so a manual memo here is refused by
  // react-hooks/preserve-manual-memoization. The compiler memoises it itself.
  const openChangeLog = () => {
    setChangeLog({
      start: visiblePeriodStart,
      end: visiblePeriodEnd,
      label: viewType === 'month' ? monthLabel : weekLabel,
      // SNAPSHOT.1 — the published rosters this period's shifts sit on, for
      // the dialog's Published vs now view. Read from the blocks already held.
      rosterIds: publishedRosterIdsIn(blocks, visiblePeriodStart, visiblePeriodEnd),
    })
  }
  const publication = periodPublicationStatus({
    blocks,
    periodStart: visiblePeriodStart,
    periodEnd: visiblePeriodEnd,
    draftRosters,
  })

  // SCHEDULE-MULTI-COACH.1 — assign N coaches in one round-trip. The
  // server returns per-coach outcomes; surface skipped reasons + any
  // time-off warnings in a single alert rather than burying them.
  async function handleAssignCoaches(blockId, profileIds) {
    const post = async (ids, extra = {}) => {
      const res = await fetch(`/api/schedule/blocks/${blockId}/assignments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profile_ids: ids, ...extra }),
      })
      const data = await res.json().catch(() => ({}))
      return res.ok && data.success ? data : { failed: data.error || 'Failed to assign coaches' }
    }
    try {
      let data = await post(profileIds)
      if (data.failed) {
        showToast(data.failed)
        return { ok: false }
      }
      // CROSSGAP.1 — the clear coaches went on; a coach who clashes with
      // another shift that day (here or at the other studio) was held. Ask,
      // then send just those with confirm_clashes.
      const held = (data.skipped || []).filter((s) => s.reason === 'clash')
      if (held.length > 0 && await ask(anywayQuestion(clashAnyway(held.map((s) => s.message), 'Assign'), 'Assign'))) {
        const again = await post(held.map((s) => s.profile_id), { confirm_clashes: true })
        data = again.failed
          ? { ...data, warnings: [...(data.warnings || []), again.failed] }
          : {
            ...data,
            assigned: [...(data.assigned || []), ...(again.assigned || [])],
            skipped: [...data.skipped.filter((s) => s.reason !== 'clash'), ...(again.skipped || [])],
            warnings: [...new Set([...(data.warnings || []), ...(again.warnings || [])])],
          }
      }
      const lines = []
      if (data.warnings?.length > 0) lines.push(...data.warnings)
      if (data.skipped?.length > 0) {
        const REASONS = {
          already_assigned: 'already on this block',
          at_capacity: 'block is at capacity',
          not_at_location: 'not on the staff of this studio',
          clash: 'on another shift too close to this one',
        }
        for (const s of data.skipped) {
          const coach = staff.find((c) => c.id === s.profile_id)
          const name = coach?.full_name || s.profile_id
          lines.push(`${name}: skipped (${REASONS[s.reason] || s.reason})`)
        }
      }
      if (lines.length > 0) {
        const n = data.assigned?.length ?? 0
        showToast(`Assigned ${n} coach${n === 1 ? '' : 'es'}. ${lines.join('. ')}`, 'warning')
      }
      setAssignTarget(null)
      refreshAfterMutation()
      // REPLACE.1b — a filled shift's offer drops out of the list at once (the
      // manage view filters on still-needed live; the sweep closes it within
      // five minutes); re-read so the dialog's offer line goes.
      offers.reload()
      // GRIDEDIT.1 — the grid's Add says what happened; a warning toast above
      // already did when something was skipped.
      return { ok: true, warned: lines.length > 0, assigned: data.assigned?.length ?? 0 }
    } catch {
      showToast('Network error, please try again')
      return { ok: false }
    }
  }

  // GRIDEDIT.1 — the Coaches grid's "Add": one coach onto one of the day's
  // shifts, through the same POST the assign dialog uses.
  async function handleGridAdd(blockId) {
    const target = gridAdd
    if (!target || gridAdding) return
    setGridAdding(true)
    try {
      const result = await handleAssignCoaches(blockId, [target.profileId])
      if (!result?.ok) return
      setGridAdd(null)
      if (!result.warned && result.assigned > 0) {
        const opt = gridAddOptions(blocks, { profileId: target.profileId, date: target.date }).find((o) => o.block_id === blockId)
        showToast(`Added ${target.name}${opt ? ` to ${opt.name}, ${opt.time}` : ''}.`, 'success')
      }
    } finally {
      setGridAdding(false)
    }
  }

  // REPLACE.1a — hand one coach's shift to another in one action. A clash
  // (leave, another shift that day) asks first, in the server's sentences,
  // and resends with confirm_conflicts. Words: replaceResponseOutcome.
  async function handleReplaceCoach(assignment, profileId, { confirmConflicts = false } = {}) {
    const toName = locationStaff.find((s) => s.id === profileId)?.full_name
    let res
    let data
    try {
      res = await fetch(`/api/schedule/assignments/${assignment.id}/replace`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profile_id: profileId, ...(confirmConflicts ? { confirm_conflicts: true } : {}) }),
      })
      data = await res.json().catch(() => ({}))
    } catch {
      showToast('Network error, please try again')
      return
    }
    const outcome = replaceResponseOutcome(res.status, data, { fromName: assignment.profiles?.full_name, toName })
    if (outcome.kind === 'confirm') {
      if (await ask(anywayQuestion(`${outcome.message}\n\nReplace anyway?`, 'Replace'))) {
        await handleReplaceCoach(assignment, profileId, { confirmConflicts: true })
      }
      return
    }
    if (outcome.kind === 'error') {
      showToast(outcome.message)
      return
    }
    showToast(outcome.message, outcome.tone, { sticky: outcome.sticky === true })
    setReplaceTarget(null)
    refreshAfterMutation()
    offers.reload()
  }

  // REPLACE.1b — offer a shift to the team, or withdraw an open offer. The
  // words are shared/offer-to-team.js (the phone says the same).
  async function handleOfferBlock(block) {
    if (rowBusy) return
    setRowBusy(true)
    try {
      const res = await fetch(`/api/schedule/blocks/${block.id}/offer`, { method: 'POST' })
      const json = await res.json().catch(() => ({}))
      const out = offerPostResultText(res.status, json)
      showToast(out.text, out.tone)
      offers.reload()
    } catch {
      showToast('Network error, please try again')
    } finally {
      setRowBusy(false)
    }
  }
  async function handleWithdrawOffer(offer) {
    if (rowBusy) return
    if (!(await ask({ title: 'Withdraw this offer?', text: 'Coaches will no longer see it.', confirmLabel: 'Withdraw offer' }))) return
    setRowBusy(true)
    try {
      const res = await fetch(`/api/schedule/offers/${offer.id}`, { method: 'DELETE' })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) showToast(json.error || 'Could not withdraw the offer')
      else showToast('Offer withdrawn.', 'success')
      offers.reload()
    } catch {
      showToast('Network error, please try again')
    } finally {
      setRowBusy(false)
    }
  }

  // (handleUnassign was dead code — assignment-removal logic now lives
  // inline as the onUnassign={async ...} prop on BlockDetailModal further
  // down. Removed during CODEQUAL.1.)

  // Partial shift save — used by BlockDetailModal. payload is
  // { start, end, reason } where null on any field clears the
  // override and returns to the block default.
  async function handlePartialSave(assignmentId, payload, { confirmClashes = false } = {}) {
    let res
    let data
    try {
      res = await fetch(`/api/schedule/assignments/${assignmentId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          start_time_override: payload.start || null,
          end_time_override: payload.end || null,
          partial_reason: payload.reason || null,
          ...(confirmClashes ? { confirm_clashes: true } : {}),
        }),
      })
      data = await res.json().catch(() => ({}))
    } catch {
      // The row renders this string inline, so it must read as copy.
      return { ok: false, error: 'Network error, please try again' }
    }
    // CROSSGAP.1 — new hours that clash with another shift ask first.
    if (res.status === 409 && data.code === 'shift_clash' && !confirmClashes) {
      if (await ask(anywayQuestion(clashAnyway([data.error], 'Save'), 'Save'))) return handlePartialSave(assignmentId, payload, { confirmClashes: true })
      return { ok: false, error: 'Not saved: the new hours clash with another shift.' }
    }
    if (res.ok && data.success) {
      if (data.warnings?.length > 0) showToast(data.warnings.join(' '), 'warning')
      await refreshAfterMutation()
      // Re-pull the latest block from the freshly-fetched list so
      // the modal shows the updated override values without the
      // operator having to close and reopen.
      if (blockDetail?.id) {
        // fetchData mutates blocks state on next tick; we use a
        // closure-friendly pattern via setBlocks below.
      }
      return { ok: true }
    }
    return { ok: false, error: data.error || 'Failed to save partial shift' }
  }

  // BLOCKEDIT.1 — one shift's times, min/max and briefing. Returns
  // { ok } | { ok: false, error, code } for BlockEditForm to show inline;
  // a saved edit refreshes the calendar and says who will be told, and when.
  async function handleBlockEdit(blockId, payload) {
    let res
    let data
    try {
      res = await fetch(`/api/schedule/blocks/${blockId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      data = await res.json().catch(() => ({}))
    } catch {
      return { ok: false, error: 'Network error, please try again' }
    }
    if (res.ok && data.success) {
      await refreshAfterMutation()
      const told = blockEditNoticeText(data.notice)
      // Review fix 3 — 'too_late' asks the manager to ring the coaches: a warning, not a success.
      if (data.warning || data.notice?.when === 'too_late') showToast([data.warning, told].filter(Boolean).join(' '), 'warning')
      else showToast(told || 'Shift saved.', 'success')
      // Review fix 4 — the form lists any double-booking before it closes.
      return { ok: true, overlaps: data.overlaps || [] }
    }
    return { ok: false, error: data.message || data.error || 'Could not save this shift', code: data.error }
  }

  // CAL-UI-LOW.2 — "open the shift the Studio Overview just named".
  //
  // Two steps, because the block may not be loaded yet: navigate the
  // calendar to the period holding that date, then open the block-detail
  // dialog once the rows for that period are in hand.
  //
  // 🔴 The request is STATE, not a ref, and that is load-bearing. As a ref
  // it worked only when the target sat in a week the calendar was not
  // already showing — the resolver below would not re-run for a request
  // that changed nothing it depended on, and the overview strip's days are
  // BY CONSTRUCTION the days the calendar is showing, so the common case
  // (the shift is right there in this week) silently did nothing. The
  // integration test passed anyway, because its fixture day was two weeks
  // out. A green test is not proof.
  //
  // Both updates are made in the same effect, so they land in one render:
  // the resolver never sees the request against the OLD range.
  //
  // The view type is left alone on purpose: an operator working in Month
  // view asked for a shift, not for a different calendar.
  const [pendingShift, setPendingShift] = useState(null)
  const lastFocusSeq = useRef(0)
  useEffect(() => {
    const seq = focusShift?.seq
    if (!seq || seq === lastFocusSeq.current) return
    lastFocusSeq.current = seq
    const target = parseLocalDate(focusShift.date)
    if (!target || !focusShift.blockId) return
    if (viewType === 'month') setMonthStart(getMonthStart(target))
    else setWeekStart(getMonday(target))
    // `since` is the load count at the moment of asking — see below.
    setPendingShift({ blockId: focusShift.blockId, date: focusShift.date, since: successCount })
  }, [focusShift, viewType, successCount])

  useEffect(() => {
    if (!pendingShift) return
    // The operator navigated somewhere else before the data landed — their
    // last action wins, and a dialog arriving late over a different week
    // would be worse than nothing.
    if (pendingShift.date < rangeStart || pendingShift.date > rangeEnd) {
      setPendingShift(null)
      return
    }
    const block = blocks.find((b) => b.id === pendingShift.blockId)
    if (block) {
      setPendingShift(null)
      // Multi-select turns block clicks into selection toggles; a request
      // to OPEN one is unambiguous, so leave that mode rather than open a
      // dialog the operator cannot act in.
      if (selectMode) exitSelectMode()
      setBlockDetail(block)
      return
    }
    // Not loaded yet, or gone. Only call it missing once a load has
    // SUCCEEDED since the request — resolving against `blocks` alone would
    // read the PREVIOUS range's rows, which are still in state for the
    // render between the date change and the fetch. A FAILED load leaves
    // the request standing for the next one, and the roster's own error
    // banner is already saying why.
    if (successCount > pendingShift.since) {
      setPendingShift(null)
      showToast('That shift is no longer on the roster — it may have been deleted or moved.')
    }
  }, [pendingShift, blocks, successCount, rangeStart, rangeEnd, selectMode])

  // Refresh the modal's view when blocks state changes (after a
  // save fired fetchData).
  useEffect(() => {
    if (!blockDetail) return
    const updated = blocks.find((b) => b.id === blockDetail.id)
    if (updated) setBlockDetail(updated)
    // If the block was deleted, close the modal.
    else setBlockDetail(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blocks])

  // (handleDeleteBlock was dead code — block-deletion logic now lives
  // inline as the onDeleteBlock={async () => ...} prop on BlockDetailModal.
  // Removed during CODEQUAL.1.)

  async function handleCreateBlock(date, templateId) {
    try {
      const res = await fetch('/api/schedule/blocks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          location_id: locationId,
          template_id: templateId,
          block_date: date,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.success) {
        showToast(data.error || 'Failed to add slot')
        return
      }
      setCreateTarget(null)
      refreshAfterMutation()
    } catch {
      showToast('Network error, please try again')
    }
  }

  // Phase 5 publish: opens the modal, which then calls
  // submitPublish({ force_over_budget }). The modal handles the
  // owner-confirms-over-budget retry flow itself.
  function handlePublishClick() {
    // Offer both scopes. Month uses the calendar-month bounds (1st → last
    // day) — the same window the contractor budget is measured over — not
    // the month-grid (which bleeds into adjacent months). In week view the
    // "month" option targets the month the visible week falls in, mirroring
    // the copy-last-month button.
    // ROSTER-FIX.6a-9 — monthStartForWeek, the SAME midweek rule the Month
    // toggle uses. getMonthStart(weekStart) took the month of the week's
    // MONDAY, so on the week of Mon 31 Aug 2026 the toggle said September
    // while this modal offered to publish August: two different answers to
    // "which month am I looking at" on one screen.
    const effMonthStart = viewType === 'month' ? monthStart : monthStartForWeek(weekStart)
    const effMonthEnd = new Date(effMonthStart.getFullYear(), effMonthStart.getMonth() + 1, 0)
    setPublishModal({
      week: {
        start: formatDate(weekStart),
        end: formatDate(weekEnd),
        label: `${formatDate(weekStart)} – ${formatDate(weekEnd)}`,
      },
      month: {
        start: formatDate(effMonthStart),
        end: formatDate(effMonthEnd),
        label: effMonthStart.toLocaleDateString('en-IE', { month: 'long', year: 'numeric' }),
      },
      defaultScope: viewType === 'month' ? 'month' : 'week',
    })
  }

  async function submitPublish({ periodStart, periodEnd, periodLabel, forceOverBudget }) {
    setPublishing(true)
    try {
      const res = await fetch('/api/schedule/rosters', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          location_id: locationId,
          period_start: periodStart,
          period_end: periodEnd,
          force_over_budget: !!forceOverBudget,
        }),
      })
      const data = await res.json().catch(() => ({}))
      // 409 with `over_budget_confirmation_required` is not a
      // real error — it's the modal's signal to show the
      // confirmation step. The modal will call us back with
      // forceOverBudget=true.
      if (!data.success && data.error === 'over_budget_confirmation_required') {
        return { confirmRequired: true, impact: data.impact }
      }
      if (!data.success && data.error === OVERLAP_ERROR) {
        const message = overlapMessage(data)
        showToast(message)
        return { error: message }
      }
      if (!res.ok || !data.success) {
        const message = data.error || 'Publish failed'
        showToast(message)
        return { error: message }
      }
      // RETIRE-SHIFTS-MIRROR.6 — POST /rosters now notifies the rostered
      // coaches itself (it knows which blocks were newly published), so the
      // old follow-up call to /api/schedule/shifts/publish is gone. That
      // endpoint was a redundant second flip + notify; it has been removed.
      // ROSTER-FIX.4 — a partial success (roster row written, block tagging
      // failed) comes back as 201 + warning; surface it instead of refreshing
      // silently as if everything landed.
      if (data.warning) showToast(data.warning, 'warning')
      // PUBLISH-CONFIRM.1 — the modal used to be closed HERE, which is why a
      // successful publish showed nothing and the modal's own "approval
      // requested" panel could never appear: the close beat it to the screen.
      // The modal now renders the outcome and closes itself when the operator
      // is done with it. A toast goes out too, so the confirmation survives
      // dismissing the modal.
      // Publish is the one mutation that should NOT re-arm the exit guard.
      // A real publish clears the period it covered; a needs-approval draft
      // stays dirty (it's still pending an owner's sign-off).
      refreshAfterMutation({ markDirty: false })
      if (!data.needs_approval) clearDirtyPeriodsCoveredBy(periodStart, periodEnd)
      if (data.needs_approval) {
        showToast('Approval requested. The roster is held in draft and the owners have been emailed.', 'success')
        return { needsApproval: true }
      }
      showToast(publishedSummaryLine(data.published_summary, periodLabel), 'success')
      return { published: true, impact: data.impact, summary: data.published_summary }
    } catch {
      // ROSTER-FIX.6a — without this the modal's Publish button spun on
      // `publishing` forever and the roster looked half-submitted.
      const message = 'Network error, the roster was not published. Please try again.'
      showToast(message)
      return { error: message }
    } finally {
      setPublishing(false)
    }
  }

  // COPYMODES.1 — both copy buttons open a chooser (Exact copy / From
  // templates) instead of a confirm(); the chosen mode is POSTed.
  function handleCopyWeek() {
    setCopyModal({ ...lastWeekCopyJob(), targetWasEmpty: false })
  }

  function handleCopyMonth() {
    // Both buttons are shown in week view too, so derive the
    // effective month from whichever primary state the operator is
    // working in. Without this, clicking "Copy Last Month" from
    // week view would target whatever monthStart was set to last
    // (possibly stale from an earlier month-view session).
    // ROSTER-FIX.6a-9 — same midweek rule as the toggle and the publish modal;
    // see handlePublishClick. On the week of Mon 31 Aug 2026 this used to copy
    // into August while the header said September.
    const effectiveMonthStart = viewType === 'month' ? monthStart : monthStartForWeek(weekStart)
    const prevMonthStart = addMonths(effectiveMonthStart, -1)
    setCopyModal({
      period: 'month',
      sourceLabel: prevMonthStart.toLocaleDateString('en-IE', { month: 'long', year: 'numeric' }),
      targetLabel: effectiveMonthStart.toLocaleDateString('en-IE', { month: 'long', year: 'numeric' }),
      source: formatDate(prevMonthStart),
      target: formatDate(effectiveMonthStart),
    })
  }

  // COPYEMPTY.1 — the empty-week card's buttons run the copy straight away
  // (no chooser): the card itself says what will be copied, and into where.
  function lastWeekCopyJob() {
    const prevWeekStart = addDays(weekStart, -7)
    return {
      period: 'week',
      sourceLabel: `the week of ${formatDate(prevWeekStart)}`,
      targetLabel: 'this week',
      source: formatDate(prevWeekStart),
      target: formatDate(weekStart),
      targetWasEmpty: true,
    }
  }

  async function runCopy(mode, jobOverride = null) {
    const job = jobOverride || copyModal
    if (!job || copying) return
    setCopyModal(null)
    setCopying(true)
    // copy-week / copy-month write shift_blocks + shift_assignments directly
    // (RETIRE-SHIFTS-MIRROR.5b); the legacy public.shifts table is gone.
    const isWeek = job.period === 'week'
    try {
      const res = await fetch(isWeek ? '/api/schedule/shifts/copy-week' : '/api/schedule/shifts/copy-month', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(isWeek
          ? { location_id: locationId, source_start: job.source, target_start: job.target, mode }
          : { location_id: locationId, source_month_start: job.source, target_month_start: job.target, mode }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.success) {
        showToast(data.error || (isWeek ? 'Failed to copy week' : 'Failed to copy month'))
        return
      }
      const result = copyResultToast({ period: job.period, mode, targetWasEmpty: job.targetWasEmpty === true, copied: data.copied, skipped: data.skipped, skippedRemoved: data.skipped_removed, skippedOnLeave: data.skipped_on_leave, skippedNotAtStudio: data.skipped_not_at_studio, skippedClash: data.skipped_clash, clashUnchecked: data.clash_unchecked === true })
      showToast(result.message, result.kind)
      refreshAfterMutation()
    } catch {
      showToast('Network error, please try again')
    } finally {
      // ROSTER-FIX.6a — setCopying(false) used to sit on the happy path, so a
      // thrown fetch left both copy buttons disabled until a full reload.
      setCopying(false)
    }
  }

  // USUALCOACH.1 — the empty-week card's third button: each template's usual
  // coaches onto this week's shifts (from today), skipping leave, cannot-work
  // days and clashes. Shares the copy's busy flag so the two never overlap.
  async function runFillUsual() {
    if (copying) return
    setCopying(true)
    try {
      const res = await fetch('/api/schedule/shifts/fill-usual', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ location_id: locationId, week_start: formatDate(weekStart) }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.success) {
        showToast(data.error || 'Could not fill the usual coaches')
        return
      }
      const result = fillUsualResultToast({ assigned: data.assigned, counts: data.counts })
      showToast(result.message, result.kind)
      refreshAfterMutation()
    } catch {
      showToast('Network error, please try again')
    } finally {
      setCopying(false)
    }
  }

  async function handleSwapRequest(shiftId, reason) {
    try {
      const res = await fetch('/api/schedule/swaps', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requester_shift_id: shiftId, reason }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.success) {
        showToast(data.error || 'Failed to submit swap request')
        return
      }
      setSwapModal(null)
      showToast('Swap request submitted, waiting for manager approval', 'success')
    } catch {
      showToast('Network error, please try again')
    }
  }

  // ROSTERLOOK.1 — the toolbar's handlers. Each is the inline onClick the old
  // header carried, given a name so RosterToolbar can call it. No behaviour
  // changed in the move.
  function showWeekView() {
    // ROSTER-FIX.6a — see weekStartForMonth: getMonday(monthStart)
    // used to land on the previous month whenever the 1st fell on
    // a weekend, and the next Month click then kept that month.
    if (viewType === 'month') setWeekStart(weekStartForMonth(monthStart, weekStart))
    setViewType('week')
  }
  function showMonthView() {
    // Midweek decides which month a straddling week belongs to.
    if (viewType === 'week') setMonthStart(monthStartForWeek(weekStart))
    setViewType('month')
  }
  function goPrevious() {
    if (viewType === 'month') setMonthStart(addMonths(monthStart, -1))
    else setWeekStart(addDays(weekStart, -7))
  }
  function goNext() {
    if (viewType === 'month') setMonthStart(addMonths(monthStart, 1))
    else setWeekStart(addDays(weekStart, 7))
  }
  function goToday() {
    const now = new Date()
    if (viewType === 'month') setMonthStart(getMonthStart(now))
    else setWeekStart(getMonday(now))
  }
  // BULK-ASSIGN.1 — multi-select mode toggle. Off by default so single-block
  // edits still work as before. On entry, the floating action bar at the
  // bottom of the page takes over until the operator hits Cancel or Assign.
  function toggleSelectMode() {
    if (selectMode) exitSelectMode()
    else setSelectMode(true)
  }

  // SCHEDULE-COPY-VISIBILITY.1 — both copy actions are offered regardless of
  // view (handleCopyMonth derives the target month from the effective view
  // state). SCHEDULE-TEMPLATES-SHORTCUT.1 — "Manage templates" is every
  // manager-class role's one-click path to /settings/shifts, which head_coach
  // could not otherwise reach. Both rules now live in rosterToolbarModel.
  // GRID.1 — a grid shift opens the block dialog a day card opens, or in
  // select mode toggles it, exactly as ShiftCard's onActivate does. Only this
  // studio's blocks can be opened: they are the ones this calendar holds.
  function openBlockFromGrid(blockId) {
    const block = blocks.find((b) => b.id === blockId)
    if (!block) return
    if (selectMode) toggleBlockSelection(block.id)
    else setBlockDetail(block)
  }

  const toolbarModel = rosterToolbarModel({
    isManager,
    viewType,
    selectMode,
    selectedCount: selectedBlockIds.size,
    copying,
    classCoaches: user.activeLocation?.membership_source === 'un1t_online',
  })

  // ROSTERVIS.1 — whether the period on screen is published. The
  // calendar never said; the only signal was an in-memory
  // unsaved-changes flag a reload drops. Derived from each block's
  // roster status plus the draft rosters awaiting approval.
  // Manager only (a coach's feed is published-only), and EMPTIED
  // while loading so a stale week's answer never sits under new
  // dates. The chip's live region itself stays mounted (CHANGELOG.1).
  // ROSTERLOOK.1 — built HERE and handed to the toolbar as its `statusChip`
  // slot, so the change-log state, the trigger ref and the drawer stay in this
  // file. Gated on isManager ONLY: PublicationStatusChip's role="status"
  // wrapper must stay mounted through loading and through a period with
  // nothing to say, both so a screen reader hears the status CHANGE and so the
  // toolbar's right-hand group does not jump rows while a week loads.
  const publicationChip = isManager ? (
    <PublicationStatusChip
      publication={initialLoading ? null : publication}
      viewType={viewType}
      onOpenChangeLog={openChangeLog}
      triggerRef={changeLogTriggerRef}
    />
  ) : null

  return (
    <div ref={calendarRef}>
      {/* ROSTERLOOK.1 — the visible "Schedule / <studio> — Staff roster" block
          is gone: the sidebar names the studio, two tab strips say "Schedule",
          and the tab title says both. Heading navigation keeps a landmark. */}
      <h2 className="sr-only">
        {user.activeLocation?.name ? `${user.activeLocation.name} staff roster` : 'Staff roster'}
      </h2>

      {/* ROSTERLOOK.1 — ONE toolbar row (was: eight buttons on two rows, then
          a separate week navigator). Gating lives in rosterToolbarModel; the
          handlers are the ones this file has always had. CAL-UI-LOW.1's
          wrapping rules moved into RosterToolbar with the markup. */}
      <RosterToolbar
        viewType={viewType}
        periodLabel={viewType === 'month' ? monthLabel : weekLabel}
        onPrev={goPrevious}
        onNext={goNext}
        onToday={goToday}
        statusChip={publicationChip}
        viewMode={viewMode}
        onViewMode={setViewMode}
        onViewType={(next) => (next === 'month' ? showMonthView() : showWeekView())}
        model={toolbarModel}
        onSelectToggle={toggleSelectMode}
        onCopyWeek={handleCopyWeek}
        onCopyMonth={handleCopyMonth}
        onClassCoaches={() => setClassCoachWeek({ weekStart: formatDate(weekStart), label: weekLabel })}
        onPublish={handlePublishClick}
        publishing={publishing}
        layout={rosterLayout}
        onLayout={chooseRosterLayout}
      />

      {/* ROSTER-FIX.6a — a failed load used to leave the screen on
          "Loading roster..." forever with nothing said. The banner names the
          failure, offers a retry, and can be dismissed.
          ROSTER-FIX.6a-9 — this was a hand-inlined copy of ScheduleErrorBanner,
          so the manager screens and this one could drift apart on the one thing
          they exist to do the same way. And when the hook keeps the last good
          data under the banner, SAY so: otherwise the grid quietly reads as
          the current week's roster. */}
      {error && !errorDismissed && (
        <ScheduleErrorBanner
          title="Could not load the roster"
          message={showingStaleData ? `${error} Showing the last data that loaded.` : error}
          onRetry={retryLoad}
          busy={loading}
          onDismiss={dismissError}
        />
      )}

      {/* ROSTERLOAD.1 — the roster loaded but a side read did not. Quieter
          than the banner above, and specific: an empty leave slice nobody
          mentions reads as "nobody is on leave". Held back while the roster
          banner is up, which already says the load failed, so a dead network
          is one red banner and not a red banner plus five amber lines.
          (review nit) Held back only while that banner is actually SHOWN:
          dismissing it must not take the note with it. */}
      {!(error && !errorDismissed) && (
        <SchedulePartialLoadNote
          partialErrors={partialErrors}
          isManager={isManager}
          onRetry={fetchData}
          busy={loading}
        />
      )}

      {/* Staffing-gaps summary — week view only, manager only.
          ROSTERVIS.1 — counts below-minimum shifts as well as empty ones; red
          while any shift has no coach, amber when every gap is a short one. */}
      {/* COPYEMPTY.1 — no coach on any shift this week: the copy is the next
          step, so it is the card's button (exact copy, no chooser). It stands
          in for the red gaps banner, which would only say the same thing. */}
      {showEmptyWeekCopy && (
        <EmptyWeekCopy
          copying={copying}
          onCopy={(mode) => runCopy(mode, lastWeekCopyJob())}
          onFillUsual={templatesHaveUsualCoaches(templates) ? runFillUsual : null}
        />
      )}

      {!initialLoading && !showEmptyWeekCopy && isManager && viewType === 'week' && staffingGapsThisWeek.total > 0 && (
        <StaffingGapsBanner gaps={staffingGapsThisWeek} />
      )}

      {/* Overtime warning panel.
          ROSTER-FIX.6c — the arithmetic ran HERE, over annual_salary /
          hourly_rate / overtime_rate fetched from /api/staff, to render a panel
          that prints no money at all. It comes off /api/schedule/week-cost now:
          hours in the payload, rates never leaving the server. The endpoint is
          scoped to one Mon-Sun week, which is what the caption underneath has
          always claimed — the browser version summed whatever range was loaded,
          so in month view it billed six weeks against a weekly contract. */}
      {!initialLoading && canSeeContract && <WeeklyHoursNotice weekCost={weekCost} weekLabel={weekLabel} />}

      {/* ROTAREFRESH.1 — a refresh of the week on screen keeps the grid (and
          the scroll position) and says so here; only a range with no roster
          loaded yet shows the loading line. The live region stays mounted so
          a screen reader hears it change. */}
      <div role="status" aria-live="polite" className="h-5 mb-1 text-xs text-un1t-subtle text-right">
        {refreshing ? 'Updating roster…' : ''}
      </div>

      {/* Calendar Grid */}
      {initialLoading ? (
        <Loading label="Loading roster..." />
      ) : viewType === 'month' ? (
        <MonthGrid
          rosterMissing={rosterMissing}
          gridStart={monthGrid.start}
          monthStart={monthStart}
          blocks={blocks}
          timeOff={timeOff}
          holidays={holidays}
          viewMode={viewMode}
          userId={user.id}
          isManager={isManager}
          todayStr={todayStr}
          onOpenWeek={(date) => {
            setWeekStart(getMonday(date))
            setViewType('week')
            setPhoneDay(formatDate(date))
          }}
        />
      ) : showCoachGrid ? (
        // ── COACHES VIEW (GRID.1) ──
        // One row per coach, seven day columns, every studio of the
        // organisation summed. Read-only: a shift here opens the same block
        // dialog the day cards open. Manager + week view only (showCoachGrid).
        // Layout (sticky column, scroll, 1280/390) is a browser check.
        <RosterGrid
          model={rosterGridModel}
          loading={gridLoading}
          error={gridError}
          onRetry={refreshGrid}
          onOpenBlock={openBlockFromGrid}
          canOpenBlock={(id) => blocks.some((b) => b.id === id)}
          selectMode={selectMode}
          selectedBlockIds={selectedBlockIds}
          onlyProfileId={viewMode === 'my' ? user.id : null}
          holidays={holidays}
          leaveMissing={leaveMissing}
          availabilityMissing={availabilityMissing}
          onAddShift={viewMode === 'my' ? null : setGridAdd}
          uncovered={viewMode === 'my' ? [] : uncoveredThisWeek}
          phoneDay={shownPhoneDay}
          onPhoneDay={setPhoneDay}
        />
      ) : (
        <WeekGrid
          rosterMissing={rosterMissing}
          weekStart={weekStart}
          blocks={blocks}
          blocksByDay={blocksByDay}
          timeOff={timeOff}
          availability={availability}
          staff={locationStaff}
          holidays={holidays}
          viewMode={viewMode}
          userId={user.id}
          isManager={isManager}
          todayStr={todayStr}
          selectMode={selectMode}
          selectedBlockIds={selectedBlockIds}
          onActivateBlock={(block) => {
            // BULK-ASSIGN.1 — in select mode, clicks toggle selection instead
            // of opening the detail modal.
            if (selectMode) toggleBlockSelection(block.id)
            else setBlockDetail(block)
          }}
          onAddSlot={(date) => setCreateTarget({ date })}
          onOpenDayOverview={onOpenDayOverview}
          phoneDay={shownPhoneDay}
          onPhoneDay={setPhoneDay}
        />
      )}

      {/* Roster v2 phase 4 — week + month summary. Manager-only. */}
      {/* Phase 6: passes `timeOff` so FTE utilisation is leave-aware. */}
      {/* SCHEDULE-SPEND-AGG.1: contractorSpend comes from a server-
          computed aggregate so head_coach sees real contractor totals +
          over-budget signals without being granted hourly_rate visibility.
          FTECOSTVIS.1: the FTE labour total is owner/manager/master only;
          the server leaves it out for a head coach. */}
      {/* ROSTER-FIX.6c: `staff` is the pay-free picker shape now, so no role
          gets rates here and the canSeePay prop had nothing left to gate. */}
      {!initialLoading && isManager && (
        <RosterSummaryPanel
          rosterMissing={rosterMissing}
          blocks={blocks}
          staff={locationStaff}
          weekStart={weekStart}
          monthStart={monthStart}
          location={user.activeLocation}
          timeOff={timeOff}
          contractorSpend={contractorSpend}
          contractorSpendUnavailable={Boolean(partialErrors?.contractorSpend && !partialErrors.contractorSpend.kept)}
          staffUnavailable={Boolean(staffUnavailable)}
          leaveMissing={leaveMissing}
          spendOtherMonthStart={spendMonth.straddles ? formatDate(spendMonth.otherMonthStart) : null}
          contractVisible={canSeeContract}
        />
      )}

      {/* Assign Coach Popover */}
      {assignTarget && (
        <AssignCoachModal
          block={assignTarget.block}
          staff={locationStaff}
          unavailableReason={staffUnavailable}
          onAssign={(profileIds) => handleAssignCoaches(assignTarget.block.id, profileIds)}
          onClose={() => setAssignTarget(null)}
          // ROSTER-FIX.6b-7 — the Add-coach button that opened this lives in
          // the block-detail dialog, which is unmounted while this one is up.
          restoreFocusRef={calendarRef}
        />
      )}

      {/* REPLACE.1a — the same picker (CANDIDATES.1's ranked list and its
          badges), one pick. */}
      {replaceTarget && (
        <AssignCoachModal
          mode="replace"
          replacing={replaceTarget.assignment}
          block={replaceTarget.block}
          staff={locationStaff}
          unavailableReason={staffUnavailable}
          onAssign={(ids) => handleReplaceCoach(replaceTarget.assignment, ids[0])}
          onClose={() => setReplaceTarget(null)}
          restoreFocusRef={calendarRef}
        />
      )}

      {/* Add Block (ad-hoc) Modal */}
      {createTarget && (
        <CreateBlockModal
          date={createTarget.date}
          templates={templates}
          unavailableReason={templatesUnavailable}
          onCreate={(templateId) => handleCreateBlock(createTarget.date, templateId)}
          onClose={() => setCreateTarget(null)}
        />
      )}

      {/* Block Detail Modal — opens on block-card click. Houses all
          per-assignment edits (partial-shift overrides, remove coach,
          self-swap-request) plus block-level actions (assign, delete).
          Hidden while the assign-coach modal is up so the operator
          isn't staring at a doubled overlay; re-renders automatically
          (with the new assignment baked in via the blocks-sync effect)
          once the assign-coach modal closes. */}
      {blockDetail && !assignTarget && !replaceTarget && (
        <BlockDetailModal
          // BLOCKEDIT.1 third check — keyed by the shift, so a deep link
          // (focusShift → pendingShift) that swaps the block while the edit
          // form is open REMOUNTS the dialog: the form's opened values belong
          // to the shift it was opened on, never the one that replaced it.
          key={blockDetail.id}
          block={blockDetail}
          user={user}
          isManager={isManager}
          onClose={() => setBlockDetail(null)}
          onAddCoach={() => setAssignTarget({ block: blockDetail })}
          // REPLACE.1a — hidden on a past day only; the route has the last
          // word on "started" (studio clock).
          onReplace={isManager && blockDetail.block_date >= todayStr
            ? (assignment) => setReplaceTarget({ block: blockDetail, assignment })
            : null}
          // REPLACE.1b — "Offer to team": the shared rule decides whether the
          // button shows; an open offer shows its state and Withdraw.
          offer={offers.byBlockId[blockDetail.id] ?? null}
          todayIso={todayStr}
          onOffer={() => handleOfferBlock(blockDetail)}
          onWithdrawOffer={(o) => handleWithdrawOffer(o)}
          busy={rowBusy}
          onUnassign={async (assignmentId) => {
            if (rowBusy) return
            if (!(await ask({ title: 'Remove this coach from the shift?', confirmLabel: 'Remove coach', danger: true }))) return
            setRowBusy(true)
            try {
              const res = await fetch(`/api/schedule/assignments/${assignmentId}`, { method: 'DELETE' })
              const data = await res.json().catch(() => ({}))
              if (!res.ok || !data.success) {
                showToast(data.error || 'Failed to remove')
                return
              }
              await refreshAfterMutation()
              offers.reload()
            } catch {
              showToast('Network error, please try again')
            } finally {
              setRowBusy(false)
            }
          }}
          onPartialSave={handlePartialSave}
          onEditBlock={handleBlockEdit}
          onDeleteBlock={async () => {
            if (rowBusy) return
            if (!(await ask({ title: 'Delete this shift slot?', text: DELETE_SLOT_TEXT, confirmLabel: 'Delete slot', danger: true }))) return
            setRowBusy(true)
            try {
              const res = await fetch(`/api/schedule/blocks/${blockDetail.id}`, { method: 'DELETE' })
              const data = await res.json().catch(() => ({}))
              if (!res.ok || !data.success) {
                showToast(data.error || 'Failed to delete')
                return
              }
              // SLOTREMOVAL.1 — the slot is gone either way; a warning means
              // it may come back overnight, which the manager needs to know.
              if (data.warning) showToast(data.warning, 'warning')
              setBlockDetail(null)
              refreshAfterMutation()
            } catch {
              showToast('Network error, please try again')
            } finally {
              setRowBusy(false)
            }
          }}
          onSwapRequest={(myAssignmentId) => {
            const shiftShape = flatShifts.find((fs) => fs.id === myAssignmentId)
            if (shiftShape) {
              setSwapModal(shiftShape)
              setBlockDetail(null)
            }
          }}
        />
      )}

      {/* Swap Request Modal */}
      {swapModal && (
        <SwapModal
          shift={swapModal}
          onSubmit={handleSwapRequest}
          onClose={() => setSwapModal(null)}
          // ROSTER-FIX.6b-7 — same shape: onSwapRequest closes the block-detail
          // dialog, so the swap icon is gone by the time this one closes.
          restoreFocusRef={calendarRef}
        />
      )}

      {/* GRIDEDIT.1 — pick one of the day's shifts for a coach (Coaches grid) */}
      {gridAdd && (
        <GridAddShiftModal
          target={gridAdd}
          options={gridAddOptions(blocks, { profileId: gridAdd.profileId, date: gridAdd.date })}
          busy={gridAdding}
          onChoose={handleGridAdd}
          onClose={() => setGridAdd(null)}
        />
      )}

      {/* COPYMODES.1 — Copy Last Week / Copy Last Month chooser */}
      {copyModal && (
        <CopyRosterModal
          job={copyModal}
          onChoose={runCopy}
          onClose={() => setCopyModal(null)}
        />
      )}

      {/* Publish Roster Modal — phase 5 */}
      {publishModal && (
        <PublishRosterModal
          locationId={locationId}
          isOwner={hasRoleAtLocation(user, locationId, OWNER_ROLES)}
          period={publishModal}
          onSubmit={submitPublish}
          onClose={() => setPublishModal(null)}
          publishing={publishing}
        />
      )}

      {classCoachWeek && (
        <ClassCoachPreviewDialog
          locationId={locationId}
          weekStart={classCoachWeek.weekStart}
          weekLabel={classCoachWeek.label}
          onClose={() => setClassCoachWeek(null)}
        />
      )}

      {/* CHANGELOG.1 — Changes since publish */}
      {changeLog && (
        <RosterChangeLogDrawer
          locationId={locationId}
          timeZone={user.activeLocation?.timezone ?? null}
          periodStart={changeLog.start}
          periodEnd={changeLog.end}
          periodLabel={changeLog.label}
          rosterIds={changeLog.rosterIds}
          restoreFocusRef={changeLogTriggerRef}
          onClose={() => setChangeLog(null)}
        />
      )}

      {/* BULK-ASSIGN.1 — floating action bar. Appears whenever
          select mode is on; coach picker becomes active once at
          least one block is selected. Sits fixed at the bottom of
          the viewport so the operator can keep clicking blocks to
          add/remove from the selection without losing the picker.
          Cancel exits select mode + clears selection. */}
      {selectMode && (
        <BulkAssignBar
          selectedCount={selectedBlockIds.size}
          staff={locationStaff}
          staffUnavailable={staffUnavailable}
          profileId={bulkAssignProfile}
          onProfile={setBulkAssignProfile}
          busy={bulkAssignBusy}
          onAssign={bulkAssign}
          onCancel={exitSelectMode}
          toast={toast}
        />
      )}
      {!selectMode && toast && <RotaToast key={toast.id} toast={toast} onDismiss={() => setToast(null)} />}
      {confirmDialog}
    </div>
  )
}

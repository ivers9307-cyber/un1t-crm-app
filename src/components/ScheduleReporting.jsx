'use client'

import { useState, useEffect, useCallback } from 'react'
import { Calendar, Check, FileText, Mail, Pause, Pencil, Play, Repeat, Trash2 } from 'lucide-react'
import { Button, EmptyState, Field, Loading, Tag } from '@/components/ui'
import { INPUT, chipClasses } from '@/components/field-classes'
import { fromJsDay, DAY_NAMES_MONDAY_FIRST } from '@/lib/report-schedule-days'
import { formatDate } from '@/lib/roster'
import { canViewReportType } from '@/lib/report-access'
import { canDownloadWrcPack } from '@/lib/wrc-pack-access'
import { formatEuroCell } from '@/lib/report-staff-table'
import { REPORT_TYPES } from './schedule/report-types'
import ReportResult, { StaffCostTable } from './schedule/ReportResult'
import ScheduleReportModal from './schedule/ScheduleReportModal'
import WrcPackCard from './schedule/WrcPackCard'
import { FOCUS, TOUCH } from './schedule/rota-styles'
// ROSTER-FIX.6a — one failure shape and one banner across the schedule
// screens, so no call site can quietly forget to check the response.
import ScheduleErrorBanner from './schedule/ScheduleErrorBanner'
import { readJson } from './schedule/useScheduleData'

function formatCurrency(val) {
  return formatEuroCell(val)
}

// ROSTER-FIX.6a — toISOString() on a LOCAL Date shifts to UTC, so under
// Dublin BST the default window opened and closed a day early: the operator's
// "last 7 days" quietly excluded today and included the day before last week.
// formatDate() reads the local calendar components, which is what the picker
// and the API both mean by a date.
function getDefaultDates() {
  const end = new Date()
  const start = new Date()
  start.setDate(start.getDate() - 6)
  return { start: formatDate(start), end: formatDate(end) }
}

export { StaffCostTable, WrcPackCard }

export default function ScheduleReporting({ user }) {
  const [view, setView] = useState('generate') // 'generate', 'history', 'scheduled'
  const [selectedReport, setSelectedReport] = useState(null)
  const [periodStart, setPeriodStart] = useState(getDefaultDates().start)
  const [periodEnd, setPeriodEnd] = useState(getDefaultDates().end)
  const [generating, setGenerating] = useState(false)
  const [reportResult, setReportResult] = useState(null)
  const [history, setHistory] = useState([])
  const [scheduledReports, setScheduledReports] = useState([])
  // { reportType } to create, { schedule } to edit (REPORTS.2).
  const [showScheduleModal, setShowScheduleModal] = useState(null)
  // REPORTS.2 — the schedule id awaiting a delete confirmation, and the id
  // whose pause/resume/delete request is in flight.
  const [confirmDeleteId, setConfirmDeleteId] = useState(null)
  const [busyScheduleId, setBusyScheduleId] = useState(null)
  const [loadingHistory, setLoadingHistory] = useState(false)
  // Until both lists have answered once, an empty list means "not known".
  const [listsLoaded, setListsLoaded] = useState(false)
  // ROSTER-FIX.6a — both loads and both writes discarded every failure, so a
  // refused read left the history and schedule lists silently empty (which
  // reads as "no reports yet") and a refused save looked like nothing
  // happened at all.
  //
  // ROSTER-FIX.6a-8 — one state serves the load AND generateReport, so the
  // banner's fixed "Something went wrong" title said nothing about which, and
  // its Retry always re-ran the LOAD - which succeeds, clearing the banner
  // while the report the operator asked for was never generated. Each failure
  // now carries { title, message, retry }.
  const [error, setError] = useState(null)

  const locationId = user.activeLocation?.id
  // WRCPACK.1 — the inspection pack is per ORGANISATION (every studio), owner
  // tier only; the route enforces the same rule.
  const organizationId = user.activeOrganization?.id || user.activeLocation?.organization_id || null
  const showWrcPack = canDownloadWrcPack(user, organizationId)
  // STAFFCOST.1 — Staff Cost shows pay rates, so its tile is hidden from head
  // coaches. Display only: the API refuses to generate, list or schedule it.
  const reportTypes = REPORT_TYPES.filter(rt => canViewReportType(user, locationId, rt.key))
  const resultType = reportResult?.report_type || selectedReport

  const loadReports = useCallback(async () => {
    setLoadingHistory(true)
    setError(null)
    try {
      const [historyRes, scheduledRes] = await Promise.all([
        readJson(`/api/schedule/reports?location_id=${locationId}`),
        readJson(`/api/schedule/reports/scheduled?location_id=${locationId}`),
      ])
      setHistory(historyRes.data || [])
      setScheduledReports(scheduledRes.data || [])
      setListsLoaded(true)
    } catch (e) {
      setError({ title: 'Could not load reports', message: e?.message || 'The request failed.', retry: true })
    } finally {
      setLoadingHistory(false)
    }
  }, [locationId])

  useEffect(() => { loadReports() }, [loadReports])

  async function generateReport() {
    if (!selectedReport) return
    setGenerating(true)
    setReportResult(null)
    setError(null)
    try {
      const res = await fetch('/api/schedule/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          report_type: selectedReport,
          period_start: periodStart,
          period_end: periodEnd,
          location_id: locationId,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.success) {
        setError({ title: 'Could not generate the report', message: data.error || 'The report was not generated.', retry: false })
        return
      }
      setReportResult(data.data)
      loadReports()
    } catch {
      setError({ title: 'Could not generate the report', message: 'Network error, please try again', retry: false })
    } finally {
      // The button used to stay on "Generating…" whenever the fetch threw.
      setGenerating(false)
    }
  }

  // REPORTS.2 — pause/resume (PATCH) and delete (DELETE deactivates).
  async function changeSchedule(sr, action) {
    setBusyScheduleId(sr.id)
    setError(null)
    try {
      const url = `/api/schedule/reports/scheduled?id=${encodeURIComponent(sr.id)}`
      if (action === 'delete') {
        await readJson(url, { method: 'DELETE' })
      } else {
        await readJson(url, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ paused: action === 'pause' }),
        })
      }
      setConfirmDeleteId(null)
      await loadReports()
    } catch (e) {
      const title = action === 'delete' ? 'Could not delete the schedule'
        : action === 'pause' ? 'Could not pause the schedule' : 'Could not resume the schedule'
      setError({ title, message: e?.message || 'The request failed.', retry: false })
    } finally {
      setBusyScheduleId(null)
    }
  }

  function viewHistoricReport(report) {
    setReportResult(report)
    setSelectedReport(report.report_type)
    setPeriodStart(report.period_start)
    setPeriodEnd(report.period_end)
    setView('generate')
  }

  const listCount = (list) => (listsLoaded ? ` (${list.length})` : '')
  const listsUnavailable = (
    <EmptyState
      tone="rose"
      icon={<FileText size={24} />}
      title="These reports could not be loaded"
      description="Nothing here has been lost. Try again in a moment."
      action={<Button variant="secondary" className={TOUCH} onClick={loadReports}>Try again</Button>}
    />
  )

  return (
    <div>
      <div className="mb-5">
        <h2 className="text-xl font-bold text-un1t-text">Reporting</h2>
        <p className="mt-0.5 text-sm text-un1t-subtle">{user.activeLocation?.name ? `${user.activeLocation.name}, ` : ''}schedule and labour reports</p>
      </div>

      {error && (
        <ScheduleErrorBanner
          title={error.title}
          message={error.message}
          onRetry={error.retry ? loadReports : undefined}
          busy={loadingHistory}
          onDismiss={() => setError(null)}
        />
      )}

      {/* Sub-tabs */}
      <div role="group" aria-label="Reporting views" className="mb-6 flex flex-wrap gap-2">
        {[
          { key: 'generate', label: 'Generate report', icon: Play },
          { key: 'history', label: `Report history${listCount(history)}`, icon: FileText },
          { key: 'scheduled', label: `Scheduled${listCount(scheduledReports)}`, icon: Repeat },
        ].map(t => (
          <button key={t.key} type="button" aria-pressed={view === t.key} onClick={() => setView(t.key)} className={chipClasses(view === t.key)}>
            <t.icon size={16} aria-hidden="true" /> {t.label}
          </button>
        ))}
      </div>

      {/* Generate Report view */}
      {view === 'generate' && (
        <div className="space-y-6">
          {/* One row per report, its description beside it. */}
          <div role="group" aria-label="Report" className="max-w-3xl divide-y divide-un1t-border border-y border-un1t-border">
            {reportTypes.map(rt => {
              const Icon = rt.icon
              const on = selectedReport === rt.key
              return (
                <button
                  key={rt.key}
                  type="button"
                  aria-pressed={on}
                  onClick={() => { setSelectedReport(rt.key); setReportResult(null) }}
                  className={`flex min-h-[52px] w-full items-center gap-3 px-3 py-2.5 text-left text-sm transition-colors ${FOCUS} ${on ? 'bg-un1t-control green:bg-un1t-selected' : 'hover:bg-un1t-surface'}`}
                >
                  <Icon size={18} className="shrink-0 text-un1t-subtle" aria-hidden="true" />
                  <span className="min-w-0 flex-1 md:flex md:items-baseline md:gap-4">
                    <span className="block shrink-0 font-semibold text-un1t-text md:w-52">{rt.label}</span>
                    <span className="block text-un1t-subtle">{rt.description}</span>
                  </span>
                  <Check size={18} className={`shrink-0 text-un1t-accent ${on ? '' : 'invisible'}`} aria-hidden="true" />
                </button>
              )
            })}
          </div>

          {/* Date range + generate */}
          {selectedReport && (
            <div className="flex flex-wrap items-end gap-3">
              <Field id="report-start" label="Start date" className="max-md:min-w-[8.5rem] max-md:flex-1">
                {(props) => <input {...props} type="date" value={periodStart} onChange={e => setPeriodStart(e.target.value)} className={`max-md:w-full ${INPUT}`} />}
              </Field>
              <Field id="report-end" label="End date" className="max-md:min-w-[8.5rem] max-md:flex-1">
                {(props) => <input {...props} type="date" value={periodEnd} onChange={e => setPeriodEnd(e.target.value)} className={`max-md:w-full ${INPUT}`} />}
              </Field>
              <Button icon={Play} className={TOUCH} onClick={generateReport} disabled={generating}>{generating ? 'Generating...' : 'Generate'}</Button>
              <Button variant="secondary" icon={Calendar} className={TOUCH} onClick={() => setShowScheduleModal({ reportType: selectedReport })}>Schedule</Button>
            </div>
          )}

          {/* Report Result */}
          {reportResult && (
            <ReportResult result={reportResult} resultType={resultType} />
          )}
        </div>
      )}

      {/* WRC inspection pack (WRCPACK.1) */}
      {view === 'generate' && showWrcPack && (
        <WrcPackCard organizationId={organizationId} />
      )}

      {/* Report History */}
      {view === 'history' && (
        <div>
          {loadingHistory ? (
            <Loading label="Loading report history…" />
          ) : !listsLoaded ? listsUnavailable : history.length === 0 ? (
            <EmptyState
              icon={<FileText size={24} />}
              title="No reports generated yet"
              description="Reports you generate, and scheduled ones that have run, are kept here."
            />
          ) : (
            <ul className="divide-y divide-un1t-border border-y border-un1t-border">
              {history.map(r => {
                const typeInfo = REPORT_TYPES.find(rt => rt.key === r.report_type) || { label: r.report_type, icon: FileText }
                const Icon = typeInfo.icon
                return (
                  <li key={r.id}>
                    <button
                      type="button"
                      onClick={() => viewHistoricReport(r)}
                      className={`flex min-h-[56px] w-full items-center gap-3 px-2 py-2.5 text-left text-sm transition-colors hover:bg-un1t-surface ${FOCUS}`}
                    >
                      <Icon size={18} className="shrink-0 text-un1t-subtle" aria-hidden="true" />
                      <span className="min-w-0 flex-1">
                        <span className="block font-semibold text-un1t-text">{r.report_name}</span>
                        <span className="block text-un1t-subtle">
                          {new Date(r.period_start + 'T00:00:00').toLocaleDateString('en-IE', { day: 'numeric', month: 'short' })} – {new Date(r.period_end + 'T00:00:00').toLocaleDateString('en-IE', { day: 'numeric', month: 'short', year: 'numeric' })}
                          <span className="mx-2">·</span>
                          Generated {new Date(r.created_at).toLocaleDateString('en-IE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </span>
                      {r.summary && (
                        <span className="shrink-0 text-right tabular-nums">
                          {r.summary.total_cost !== undefined && (
                            <span className="block font-semibold text-un1t-text">{formatCurrency(r.summary.total_cost)}</span>
                          )}
                          {r.summary.total_hours !== undefined && (
                            <span className="block text-un1t-subtle">{r.summary.total_hours} hrs</span>
                          )}
                        </span>
                      )}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}

      {/* Scheduled Reports */}
      {view === 'scheduled' && (
        <div>
          {!listsLoaded ? (loadingHistory ? <Loading label="Loading scheduled reports…" /> : listsUnavailable) : scheduledReports.length === 0 ? (
            <EmptyState
              icon={<Repeat size={24} />}
              title="No scheduled reports"
              description="Schedule reports from the Generate report tab"
            />
          ) : (
            <ul className="divide-y divide-un1t-border border-y border-un1t-border">
              {scheduledReports.map(sr => {
                const typeInfo = REPORT_TYPES.find(rt => rt.key === sr.report_type) || { label: sr.report_type, icon: FileText }
                const Icon = typeInfo.icon
                const busy = busyScheduleId === sr.id
                const recipientCount = (sr.email_recipients || []).length
                return (
                  <li key={sr.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 text-sm">
                    <Icon size={18} className="shrink-0 text-un1t-subtle" aria-hidden="true" />
                    <div className="min-w-0 flex-1 basis-60">
                      <div className="flex flex-wrap items-center gap-2 font-semibold text-un1t-text">
                        <span className="min-w-0 break-words">{sr.report_name}</span>
                        {sr.paused && <Tag tone="apricot">Paused</Tag>}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-un1t-subtle">
                        <span className="capitalize">{sr.frequency}</span>
                        {sr.day_of_week != null && <span>· {DAY_NAMES_MONDAY_FIRST[fromJsDay(sr.day_of_week)]}</span>}
                        {sr.day_of_month && <span>· Day {sr.day_of_month}</span>}
                        {sr.deliver_email && recipientCount > 0 && (
                          <span className="flex items-center gap-1">
                            <Mail size={14} aria-hidden="true" /> Email summary to {recipientCount} {recipientCount === 1 ? 'recipient' : 'recipients'}
                          </span>
                        )}
                        {!sr.deliver_email && <span>· Report history only</span>}
                      </div>
                      {sr.next_run_at && !sr.paused && (
                        <div className="text-un1t-subtle">
                          Next: {new Date(sr.next_run_at).toLocaleDateString('en-IE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                        </div>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {confirmDeleteId === sr.id ? (
                        <>
                          <span className="text-un1t-text">Delete this schedule?</span>
                          <Button variant="danger" size="sm" className={TOUCH} disabled={busy} onClick={() => changeSchedule(sr, 'delete')}>{busy ? 'Deleting…' : 'Delete'}</Button>
                          <Button variant="secondary" size="sm" className={TOUCH} disabled={busy} onClick={() => setConfirmDeleteId(null)}>Cancel</Button>
                        </>
                      ) : (
                        <>
                          <Button variant="secondary" size="sm" className={TOUCH} icon={sr.paused ? Play : Pause} disabled={busy} onClick={() => changeSchedule(sr, sr.paused ? 'resume' : 'pause')}>
                            {sr.paused ? 'Resume' : 'Pause'}
                          </Button>
                          <Button variant="secondary" size="sm" className={TOUCH} icon={Pencil} disabled={busy} onClick={() => setShowScheduleModal({ schedule: sr })}>Edit</Button>
                          <Button variant="ghost" size="sm" className={`${TOUCH} !text-un1t-danger`} icon={Trash2} disabled={busy} onClick={() => setConfirmDeleteId(sr.id)} aria-label={`Delete ${sr.report_name}`}>Delete</Button>
                        </>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}

      {/* Schedule Modal */}
      {showScheduleModal && (
        <ScheduleReportModal
          reportType={showScheduleModal.reportType}
          schedule={showScheduleModal.schedule}
          allowedReportTypes={reportTypes}
          locationId={locationId}
          onClose={() => setShowScheduleModal(null)}
          onSave={() => { setShowScheduleModal(null); loadReports() }}
        />
      )}
    </div>
  )
}

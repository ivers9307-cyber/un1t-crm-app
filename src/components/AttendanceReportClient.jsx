'use client'

// Attendance report — table view with date range + status filter +
// CSV export. Reads /api/attendance which already does the bucketing.
// ATTENDREPORT.1: the default window and the CSV come from
// src/lib/attendance-report.js (the route uses the same default); "Scheduled"
// is the start the coach was given (a manager's adjusted start, else the
// rostered one), which is what lateness is measured from. An adjusted end is
// shown beside it ("ends 23:00", "ends 00:30 next day"), since pending vs
// no-show is judged on it.
// ARRIVALFIX.1 — a row with no arrival offers "Enter" (and a hand-entered one
// "Edit"): a manager types the time the coach arrived, which is saved through
// PUT /api/attendance/arrival. ARRIVALFIX.2 — a phone (geofence) arrival
// offers "Edit" too; the dialog says the phone's own record is kept.

import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, CalendarX, Download, RefreshCw } from 'lucide-react'
import { todayStrIn } from '@/lib/location-time'
import { defaultAttendancePeriod, attendanceCsv } from '@/lib/attendance-report'
import { manualArrivalAction, isPhoneArrival } from '@/lib/manual-arrival'
import { Button, EmptyState, Field, Loading, Modal, Stat, Tag } from '@/components/ui'
import { INPUT } from './field-classes'
import { CARD_LINK, CARD_NOTE } from './approvals/card-styles'
import RecordTable from './requests/RecordTable'

const STATUS_META = {
  on_time:  { label: 'On time', tone: 'mint' },
  late:     { label: 'Late',    tone: 'apricot' },
  no_show:  { label: 'No-show', tone: 'rose' },
  pending:  { label: 'Pending', tone: 'neutral' },
}

const hhmm = (t) => (t || '').slice(0, 5)

export default function AttendanceReportClient({ activeLocationName, timeZone }) {
  // One studio day for both ends (the old `from` was the UTC day). TZ.8b:
  // `timeZone` is the active studio's (the page resolves it); the route's
  // default window is the same day.
  const [from, setFrom] = useState(() => defaultAttendancePeriod(todayStrIn(timeZone)).from)
  const [to, setTo]     = useState(() => defaultAttendancePeriod(todayStrIn(timeZone)).to)
  const [statusFilter, setStatusFilter] = useState('all') // all | on_time | late | no_show | pending
  const [profileFilter, setProfileFilter] = useState('') // free-text search by name
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(false)
  // ARRIVALFIX.1 — the row whose arrival is being entered, or null.
  const [arrivalRow, setArrivalRow] = useState(null)
  const [notice, setNotice] = useState(null)

  // Every load takes a number; only the latest one's answer (success or
  // failure) is shown, and only it ends `loading`. Without this a slow earlier
  // request could land after a fast later one and show window A's rows under
  // window B's dates.
  const requestSeq = useRef(0)

  async function load() {
    const id = ++requestSeq.current
    const isLatest = () => id === requestSeq.current
    setLoading(true); setError(null)
    try {
      const url = new URL('/api/attendance', window.location.origin)
      url.searchParams.set('from', from)
      url.searchParams.set('to', to)
      const res = await fetch(url.toString(), { cache: 'no-store' })
      const json = await res.json()
      if (!json.success) throw new Error(json.error || 'failed')
      if (isLatest()) setData(json)
    } catch (e) {
      if (!isLatest()) return
      // Drop the last window's rows: a failed load never shows old data.
      setData(null)
      setError(e.message || 'Network error')
    } finally {
      if (isLatest()) setLoading(false)
    }
  }

  // Initial + on-change load. `load` is defined in this component so
  // it's stable across renders; refiring only when the from/to window
  // changes is intentional. Excluding `load` from the deps avoids the
  // refire-loop that would happen if the linter auto-fix added it.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load() }, [from, to])

  const filtered = useMemo(() => {
    if (!data?.rows) return []
    let rows = data.rows
    if (statusFilter !== 'all') rows = rows.filter((r) => r.status === statusFilter)
    if (profileFilter.trim()) {
      const q = profileFilter.toLowerCase()
      rows = rows.filter((r) => r.profile_name.toLowerCase().includes(q))
    }
    return rows
  }, [data, statusFilter, profileFilter])

  function downloadCsv() {
    const blob = new Blob([attendanceCsv(filtered)], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `attendance_${from}_to_${to}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  const summary = data?.summary
  const columns = [
    {
      key: 'staff', header: 'Staff', lead: true,
      render: (r) => (
        <>
          <span className="font-medium max-md:font-semibold">{r.profile_name}</span>
          {r.profile_role && <span className="ml-2 text-sm font-normal text-un1t-subtle">{r.profile_role.replace('_', ' ')}</span>}
        </>
      ),
    },
    { key: 'date', header: 'Date', render: (r) => <span className="whitespace-nowrap">{r.block_date}</span> },
    {
      key: 'scheduled', header: 'Scheduled',
      render: (r) => (
        <>
          {hhmm(r.effective_start || r.scheduled_start)}
          {r.start_adjusted && (
            <span className="ml-1.5 text-un1t-subtle" title={`Rostered ${hhmm(r.scheduled_start)}`}>adjusted</span>
          )}
          {r.end_adjusted && (
            <span className="ml-1.5 text-un1t-subtle" title={`Rostered end ${hhmm(r.scheduled_end)}`}>
              {`ends ${hhmm(r.effective_end)}${r.end_next_day ? ' next day' : ''}`}
            </span>
          )}
        </>
      ),
    },
    {
      key: 'actual', header: 'Actual',
      render: (r) => {
        const action = manualArrivalAction(r)
        return (
          <>
            {r.actual_start ? hhmm(r.actual_start) : 'None'}
            {r.arrival_inferred && (
              <span className="ml-1.5 text-un1t-subtle" title="Already on site from an earlier shift">on site</span>
            )}
            {action && (
              <button
                type="button"
                onClick={() => { setNotice(null); setArrivalRow(r) }}
                className={`ml-2 ${CARD_LINK}`}
                aria-label={`${action === 'add' ? 'Enter arrival' : 'Edit arrival'} for ${r.profile_name} on ${r.block_date}`}
              >
                {action === 'add' ? 'Enter' : 'Edit'}
              </button>
            )}
          </>
        )
      },
    },
    {
      key: 'status', header: 'Status',
      render: (r) => <Tag tone={STATUS_META[r.status]?.tone || 'neutral'}>{STATUS_META[r.status]?.label || r.status}</Tag>,
    },
    { key: 'source', header: 'Source', render: (r) => (r.sources?.length ? <SourceTags sources={r.sources} /> : null) },
    {
      key: 'late', header: 'Minutes late', align: 'right',
      render: (r) => (r.minutes_late == null ? null : (r.minutes_late > 0 ? `+${r.minutes_late}` : r.minutes_late)),
    },
  ]

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-end gap-3">
        <Field id="attendance-from" label="From" className="max-md:min-w-0 max-md:flex-[1_1_130px]">
          {(p) => <input {...p} type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={`w-full ${INPUT}`} />}
        </Field>
        <Field id="attendance-to" label="To" className="max-md:min-w-0 max-md:flex-[1_1_130px]">
          {(p) => <input {...p} type="date" value={to} onChange={(e) => setTo(e.target.value)} className={`w-full ${INPUT}`} />}
        </Field>
        <Field id="attendance-status" label="Status" className="max-md:w-full">
          {(p) => (
            <select {...p} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={`w-full ${INPUT}`}>
              <option value="all">All</option>
              <option value="late">Late</option>
              <option value="on_time">On time</option>
              <option value="no_show">No-show</option>
              <option value="pending">Pending</option>
            </select>
          )}
        </Field>
        <Field id="attendance-search" label="Search staff" className="min-w-[200px] flex-1">
          {(p) => (
            <input {...p} type="search" value={profileFilter} onChange={(e) => setProfileFilter(e.target.value)} placeholder="Name…" className={`w-full ${INPUT}`} />
          )}
        </Field>
        <div className="flex gap-2 max-md:w-full max-md:[&>button]:flex-1">
          <Button type="button" variant="secondary" icon={RefreshCw} loading={loading} onClick={load}>Refresh</Button>
          <Button type="button" variant="secondary" icon={Download} disabled={!filtered.length} onClick={downloadCsv}>CSV</Button>
        </div>
      </div>

      {summary && (
        <div className="mb-6 grid grid-cols-2 gap-x-4 gap-y-5 md:grid-cols-5">
          <Stat label="Shifts" value={summary.total} />
          <Stat label="On time" value={summary.on_time} />
          <Stat label="Late" value={summary.late} />
          <Stat label="No-show" value={summary.no_show} danger={summary.no_show > 0} />
          <Stat label="Pending" value={summary.pending} />
        </div>
      )}

      {notice && <div role="status" className={`mb-4 ${CARD_NOTE.ok}`}>{notice}</div>}

      {data?.warnings?.includes('sources_unavailable') && (
        <div className={`mb-4 ${CARD_NOTE.warn}`}>
          Arrival sources could not be loaded, so some Source badges may be missing. Refresh to try again.
        </div>
      )}

      {error ? (
        <div role="alert">
          <EmptyState
            tone="rose"
            icon={<AlertTriangle size={24} />}
            title="The report did not load"
            description={error}
            action={<Button type="button" variant="secondary" onClick={load}>Try again</Button>}
          />
        </div>
      ) : filtered.length > 0 ? (
        <RecordTable columns={columns} rows={filtered} rowKey={(r) => r.assignment_id} />
      ) : loading ? (
        <Loading label="Loading attendance…" />
      ) : (
        <EmptyState icon={<CalendarX size={24} />} title="No shifts in this window." />
      )}

      {arrivalRow && (
        <ManualArrivalModal
          row={arrivalRow}
          onClose={() => setArrivalRow(null)}
          onSaved={(time) => {
            setNotice(`Arrival for ${arrivalRow.profile_name} on ${arrivalRow.block_date} saved as ${time}.`)
            setArrivalRow(null)
            load()
          }}
        />
      )}

      <p className="mt-4 text-sm text-un1t-subtle">
        Showing data for <strong>{activeLocationName || data?.location?.name || 'active location'}</strong>.
        Switch locations with the location picker to see other studios.
      </p>
    </div>
  )
}

// ARRIVALFIX.1 — enter the time a coach arrived, at the studio's clock, on the
// shift's own date. The server refuses a future time. ARRIVALFIX.2 — a phone
// arrival may be corrected; the dialog shows what the phone recorded.
function ManualArrivalModal({ row, onClose, onSaved }) {
  const [time, setTime] = useState(() => (row.actual_start || row.effective_start || row.scheduled_start || '').slice(0, 5))
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState(null)

  async function save(e) {
    e.preventDefault()
    if (saving) return
    setSaving(true); setErr(null)
    try {
      const res = await fetch('/api/attendance/arrival', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assignment_id: row.assignment_id, time }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        setErr(json.error || 'Could not save the arrival. Try again.')
        return
      }
      onSaved(time)
    } catch {
      setErr('Network error, the arrival was not saved. Try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal open onClose={onClose} title={row.actual_start ? 'Edit arrival' : 'Enter arrival'} size="sm">
      <form onSubmit={save} className="space-y-4">
        <p className="text-sm text-un1t-text">
          {row.profile_name}, {row.block_date}, shift starting {(row.effective_start || row.scheduled_start || '').slice(0, 5)}.
        </p>
        <Field id="manual-arrival-time" label="Arrived at" hint="Studio time. Shown on the report as a manual arrival.">
          {(p) => <input {...p} type="time" required value={time} onChange={(e) => setTime(e.target.value.slice(0, 5))} className={INPUT} />}
        </Field>
        {isPhoneArrival(row) && (
          <p className="text-sm text-un1t-subtle">
            The coach&apos;s phone recorded {row.actual_start.slice(0, 5)}. Saving replaces it on the report; the phone&apos;s own record is kept in the history.
          </p>
        )}
        {err && <p role="alert" className={CARD_NOTE.bad}>{err}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={saving} disabled={!time}>Save arrival</Button>
        </div>
      </form>
    </Modal>
  )
}

// P2.6 — Source tags per stamped shift. Geofence + manual are the
// live sources. `unifi_access` / `protect` are RETAINED DELIBERATELY:
// the UniFi attendance receivers were removed 2026-07-31, but historical
// staff_attendance_events rows still carry those source strings and must
// keep rendering as "Access"/"Face" rather than a raw slug.
const SOURCE_META = {
  unifi_access: { label: 'Access', title: 'Card tap (UniFi Access)' },
  protect:      { label: 'Face', title: 'Face match (UniFi Protect)' },
  manual:       { label: 'Manual', title: 'Manually entered' },
  self:         { label: 'By hand', title: 'They pressed “I’m here” in the app' },
  geofence:     { label: 'Geofence', title: 'Phone arrived at the gym (mobile geofence)' },
}

function SourceTags({ sources }) {
  return (
    <div className="flex flex-wrap gap-1 max-md:justify-end">
      {sources.map((s) => (
        <span key={s} title={SOURCE_META[s]?.title || s}><Tag tone="neutral">{SOURCE_META[s]?.label || s}</Tag></span>
      ))}
    </div>
  )
}

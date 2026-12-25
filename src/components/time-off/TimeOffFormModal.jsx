'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'
import { todayStrIn, zoneOfLocation } from '@/lib/location-time'
import { timeOffTypesFor, defaultTimeOffTypeFor, AVAILABILITY_INSTEAD } from '@shared/time-off'
import { Button, Field, Modal } from '@/components/ui'
// LEAVEDAYS.1 — what the form's "days requested" line says, and when.
import { LEAVE_PREVIEW_DEBOUNCE_MS, leavePreviewRequest, leavePreviewFrom, leavePreviewState, leaveDaysView } from '@/lib/leave-days-preview'
import { readJson } from '../schedule/useScheduleData'
import { INPUT, TEXT_LINK } from '../field-classes'
import { CARD_NOTE } from '../approvals/card-styles'
import { TYPE_CONFIG, FALLBACK_TYPE } from './types'

export default function TimeOffFormModal({ user, canRecordForOthers = false, allowance, onClose, onSubmit }) {
  // LEAVE.5 — an approver can record leave for a colleague (who phoned in
  // sick, say). '' = the viewer's own request.
  const [subjectId, setSubjectId] = useState('')
  const [staff, setStaff] = useState([])
  const [type, setType] = useState(() => defaultTimeOffTypeFor(user.employment_type))
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)

  const locationId = user.activeLocation?.id
  useEffect(() => {
    if (!canRecordForOthers || !locationId) return
    let live = true
    readJson(`/api/staff?fields=picker&location_id=${locationId}`)
      .then((res) => {
        if (!live) return
        const rows = Array.isArray(res.data) ? res.data : []
        setStaff(rows.filter((p) => p && p.id !== user.id && p.active !== false))
      })
      .catch(() => { /* the picker is optional; the own-request form still works */ })
    return () => { live = false }
  }, [canRecordForOthers, locationId, user.id])

  const subject = subjectId ? staff.find((p) => p.id === subjectId) || null : null
  const onBehalf = !!subject
  // TZ.8b — the earliest day you may ask for is the studio's today (the form
  // files at the active studio), not Dublin's.
  const studioToday = todayStrIn(zoneOfLocation(user.activeLocation))
  // LEAVE.3 — the menu follows the PERSON the leave is for. AVAIL.3: a
  // contractor has no types left ("unavailable" moved into availability), so
  // the form shows AVAILABILITY_INSTEAD in place of itself. The server
  // enforces the same rule.
  const employmentType = onBehalf ? subject.employment_type : user.employment_type
  const typeOptions = timeOffTypesFor(employmentType)
  const effectiveType = typeOptions.some((t) => t.value === type) ? type : defaultTimeOffTypeFor(employmentType)
  const nothingToRequest = typeOptions.length === 0

  const dirty = !!(startDate || endDate || reason.trim() || subjectId)

  const totalDays = startDate && endDate
    ? Math.max(1, Math.round((new Date(endDate) - new Date(startDate)) / (1000 * 60 * 60 * 24)) + 1)
    : 0

  // LEAVEDAYS.1 — `totalDays` above is a CALENDAR count. The server charges a
  // holiday in working days (no weekends, bank holidays or studio closures —
  // HOLIDAYLEAVE.1), so the line under the dates shows the server's number,
  // from the preview the phone already uses (LEAVEPHONE.1), and judges
  // "exceeds balance" on that alone. Asked for the studio this form POSTs to,
  // and only for a holiday: every other type IS charged in calendar days.
  // The days depend on the studio and the dates, not the person, so this is
  // right for an on-behalf request too; the preview's `clashes` are the
  // CALLER's own shifts and are never read here.
  const previewRequest = leavePreviewRequest({ type: effectiveType, startDate, endDate, locationId })
  const previewKey = previewRequest?.key || null
  const previewUrl = previewRequest?.url || null
  // { key, known, days } — only ever shown for the key it was asked with.
  const [previewResult, setPreviewResult] = useState(null)
  useEffect(() => {
    if (!previewUrl) return
    // Date inputs fire on every change: wait for a pause, and let only the
    // newest request speak. The abort covers the network; the flag covers a
    // body that arrives anyway.
    const controller = new AbortController()
    const timer = setTimeout(() => {
      readJson(previewUrl, { signal: controller.signal })
        .then((res) => leavePreviewFrom(res), () => leavePreviewFrom(null))
        .then((next) => {
          if (!controller.signal.aborted) setPreviewResult({ key: previewKey, ...next })
        })
    }, LEAVE_PREVIEW_DEBOUNCE_MS)
    return () => { clearTimeout(timer); controller.abort() }
  }, [previewKey, previewUrl])
  const daysView = leaveDaysView({
    calendarDays: totalDays, preview: leavePreviewState(previewRequest, previewResult),
    type: effectiveType, onBehalf, allowance, startDate, endDate,
  })

  async function handleSubmit(e) {
    e.preventDefault()
    if (nothingToRequest) return
    setError(null)
    setSaving(true)

    // ROSTER-FIX.6a — a thrown fetch used to leave the button on "Submitting…"
    // with the modal open and nothing said.
    try {
      const res = await fetch('/api/schedule/time-off', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: effectiveType,
          start_date: startDate,
          end_date: endDate,
          reason: reason || null,
          location_id: locationId,
          ...(onBehalf ? { profile_id: subject.id } : {}),
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.success) {
        setError(data.error || 'Failed to submit request')
        return
      }
      onSubmit(data)
    } catch {
      setError('Network error, please try again')
    } finally {
      setSaving(false)
    }
  }

  return (
    // ROSTER-FIX.6b — once any field is filled the backdrop stops dismissing:
    // this form is long enough that losing it to a stray click is a real cost.
    <Modal open onClose={onClose} title={onBehalf ? 'Record time off' : 'Request time off'} dismissOnBackdrop={!dirty}>
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && <div role="alert" className={CARD_NOTE.bad}>{error}</div>}

        {canRecordForOthers && staff.length > 0 && (
          <Field id="time-off-subject" label="For">
            {(p) => (
              <select {...p} value={subjectId} onChange={(e) => setSubjectId(e.target.value)} className={`w-full ${INPUT}`}>
                <option value="">Myself</option>
                {staff.map((s) => <option key={s.id} value={s.id}>{s.full_name}</option>)}
              </select>
            )}
          </Field>
        )}

        {nothingToRequest ? (
          <div role="note" className={CARD_NOTE.neutral}>
            {onBehalf ? AVAILABILITY_INSTEAD.onBehalf : (
              <>
                {AVAILABILITY_INSTEAD.message}{' '}
                <Link href="/schedule/availability" className={TEXT_LINK}>{AVAILABILITY_INSTEAD.action}</Link>
              </>
            )}
          </div>
        ) : (
          <>
            {/* The shared catalogue, gated by the employment type of the person
                the leave is for (LEAVE.3). */}
            <div role="group" aria-label="Type">
              <div aria-hidden="true" className="mb-1 text-sm font-medium text-un1t-text">Type</div>
              <div className="grid grid-cols-3 gap-2">
                {typeOptions.map(({ value, label }) => {
                  const Icon = (TYPE_CONFIG[value] || FALLBACK_TYPE).icon
                  const on = effectiveType === value
                  return (
                    <button
                      key={value}
                      type="button"
                      onClick={() => setType(value)}
                      aria-pressed={on}
                      className={`flex flex-col items-center gap-1.5 rounded-lg border p-3 text-sm text-un1t-text transition-colors ${
                        on ? 'border-un1t-accent bg-un1t-selected font-semibold' : 'border-un1t-border hover:border-un1t-muted'
                      }`}
                    >
                      <Icon size={18} aria-hidden="true" />
                      <span>{label}</span>
                    </button>
                  )
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field id="time-off-start" label="Start date" required>
                {(p) => (
                  <input
                    {...p}
                    type="date"
                    required
                    value={startDate}
                    onChange={(e) => {
                      setStartDate(e.target.value)
                      if (!endDate || e.target.value > endDate) setEndDate(e.target.value)
                    }}
                    min={onBehalf ? undefined : studioToday}
                    className={`w-full ${INPUT}`}
                  />
                )}
              </Field>
              <Field id="time-off-end" label="End date" required>
                {(p) => (
                  <input
                    {...p}
                    type="date"
                    required
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    min={startDate || (onBehalf ? undefined : studioToday)}
                    className={`w-full ${INPUT}`}
                  />
                )}
              </Field>
            </div>

            <div>
              {/* LEAVEDAYS.1 — the days line is the form's only warning before
                  submit, so it is a live region, and one that is ALWAYS mounted:
                  a region that arrives together with its content is not
                  announced. It sits inside this block rather than as its own
                  child of the form because the form is `space-y-4`, which would
                  give an empty region a 1rem gap of its own; the line carries
                  that gap itself (`mb-4`). "Counting days..." is aria-hidden so
                  each settled line is announced once, whole (aria-atomic), and
                  the wait before it is not. */}
              <div aria-live="polite" aria-atomic="true">
                {daysView && (
                  <div className="mb-4 text-sm text-un1t-subtle" aria-hidden={daysView.transient ? 'true' : undefined}>
                    {daysView.text}
                    {daysView.balance && (
                      <span className="ml-2">
                        · {daysView.balance}
                        {daysView.exceeds && <span className="ml-1 font-semibold text-un1t-danger">(exceeds balance)</span>}
                      </span>
                    )}
                    {daysView.hint && <div className="mt-1 text-sm text-un1t-subtle">{daysView.hint}</div>}
                    {daysView.note && <div className="mt-1 text-sm text-un1t-subtle">{daysView.note}</div>}
                  </div>
                )}
              </div>
              <Field id="time-off-reason" label="Reason (optional)">
                {(p) => (
                  <textarea
                    {...p}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    rows={2}
                    placeholder="e.g. Family holiday, doctor's appointment..."
                    className={`w-full resize-none ${INPUT}`}
                  />
                )}
              </Field>
            </div>

            <Button type="submit" disabled={!startDate || !endDate} loading={saving} className="w-full">
              {onBehalf ? 'Record time off' : 'Submit request'}
            </Button>
            <p className="text-center text-sm text-un1t-subtle">
              {onBehalf
                ? `Recorded as approved for ${subject.full_name}. They will be notified.`
                : 'Your request will be reviewed by a manager'}
            </p>
          </>
        )}
      </form>
    </Modal>
  )
}

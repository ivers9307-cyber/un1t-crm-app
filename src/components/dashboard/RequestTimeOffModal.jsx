'use client'

// RequestTimeOffModal — lightweight time-off request form for the Today dashboard.
// Mirrors the field set + validation from TimeOffManager.jsx without importing
// the whole manager. Uses POST /api/schedule/time-off.
// On success: calls onSuccess() so the parent can router.refresh() + show a
// confirmation.

import { useState } from 'react'
import { Button, Field, Modal } from '@/components/ui'
import { Notice } from '@/components/dashboard/Report'
import Link from 'next/link'
import { timeOffTypesFor, defaultTimeOffTypeFor, canRequestTimeOff, AVAILABILITY_INSTEAD } from '@shared/time-off'

const INPUT = 'min-h-[44px] w-full rounded-lg border border-un1t-border bg-un1t-bg px-3 py-2 text-sm text-un1t-text placeholder:text-un1t-subtle focus:outline-none focus:ring-2 focus:ring-un1t-accent'

function todayIso() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export default function RequestTimeOffModal({ open, onClose, onSuccess, employmentType }) {
  const today = todayIso()
  const typeOptions = timeOffTypesFor(employmentType)
  const defaultType = defaultTimeOffTypeFor(employmentType)
  const [type, setType]           = useState(defaultType)
  const [startDate, setStartDate] = useState(today)
  const [endDate, setEndDate]     = useState(today)
  const [reason, setReason]       = useState('')
  const [saving, setSaving]       = useState(false)
  const [error, setError]         = useState(null)

  function reset() {
    setType(defaultType)
    setStartDate(today)
    setEndDate(today)
    setReason('')
    setError(null)
    setSaving(false)
  }

  function handleClose() {
    reset()
    onClose?.()
  }

  async function handleSubmit(e) {
    e.preventDefault()
    if (!startDate || !endDate) {
      setError('Please select start and end dates.')
      return
    }
    if (endDate < startDate) {
      setError('End date cannot be before start date.')
      return
    }
    setError(null)
    setSaving(true)
    try {
      const res = await fetch('/api/schedule/time-off', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type,
          start_date: startDate,
          end_date:   endDate,
          reason:     reason.trim() || null,
        }),
      })
      const data = await res.json()
      if (!res.ok || !data.success) {
        setError(data.error || 'Could not submit request. Please try again.')
        setSaving(false)
        return
      }
      reset()
      onSuccess?.()
    } catch {
      setError('Network error. Please try again.')
      setSaving(false)
    }
  }

  // AVAIL.3 — nothing to request (a contractor): "unavailable" moved into My
  // availability, so say where to go instead of showing an empty form.
  if (!canRequestTimeOff(employmentType)) {
    return (
      <Modal
        open={open}
        onClose={handleClose}
        title={AVAILABILITY_INSTEAD.title}
        size="sm"
        footer={<Button type="button" variant="secondary" onClick={handleClose}>Close</Button>}
      >
        <p className="text-sm text-un1t-subtle">{AVAILABILITY_INSTEAD.message}</p>
        <Link href="/schedule/availability" className="mt-3 inline-block text-sm font-medium text-un1t-text underline">
          {AVAILABILITY_INSTEAD.action}
        </Link>
      </Modal>
    )
  }


  return (
    <Modal
      open={open}
      onClose={handleClose}
      title="Request time off"
      size="sm"
      footer={
        <>
          <Button type="button" variant="secondary" onClick={handleClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" form="time-off-form" variant="primary" loading={saving}>
            Submit request
          </Button>
        </>
      }
    >
      <form id="time-off-form" onSubmit={handleSubmit} className="space-y-4">
        {/* A dropdown when there is a choice; a line of words when only one type is allowed. */}
        {typeOptions.length > 1 ? (
          <Field id="tof-type" label="Type">
            {(control) => (
              <select {...control} value={type} onChange={(e) => setType(e.target.value)} disabled={saving} className={INPUT}>
                {typeOptions.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            )}
          </Field>
        ) : (
          <p className="text-sm text-un1t-subtle">
            Type: <span className="font-medium text-un1t-text">{typeOptions[0]?.label}</span>
          </p>
        )}

        <div className="grid grid-cols-2 gap-3">
          <Field id="tof-start" label="From">
            {(control) => (
              <input
                {...control}
                type="date"
                value={startDate}
                min={today}
                onChange={(e) => {
                  setStartDate(e.target.value)
                  if (endDate < e.target.value) setEndDate(e.target.value)
                }}
                disabled={saving}
                required
                className={INPUT}
              />
            )}
          </Field>
          <Field id="tof-end" label="To">
            {(control) => (
              <input
                {...control}
                type="date"
                value={endDate}
                min={startDate || today}
                onChange={(e) => setEndDate(e.target.value)}
                disabled={saving}
                required
                className={INPUT}
              />
            )}
          </Field>
        </div>

        <Field id="tof-reason" label="Reason (optional)">
          {(control) => (
            <textarea
              {...control}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              disabled={saving}
              rows={2}
              maxLength={500}
              placeholder="Any context for your manager…"
              className={`${INPUT} resize-none`}
            />
          )}
        </Field>

        {error && <Notice tone="rose" role="alert">{error}</Notice>}
      </form>
    </Modal>
  )
}

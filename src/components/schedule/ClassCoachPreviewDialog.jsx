'use client'

// CLASSCOACH.1 — the class coach preview: for the week on screen, which
// rostered coach would go on each un1t.online class. Read-only, opened from
// the roster toolbar's More menu (managers, un1t.online studios).

import { useCallback, useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import Modal from '@/components/ui/Modal'
import ScheduleErrorBanner from './ScheduleErrorBanner'

const LOAD_FAILED = 'Could not load the class coaches. Try again.'

// What is missing from a class, and its chip. A filled class needs no chip.
const CHIPS = {
  draft: { label: 'Not published', cls: 'bg-blue-500/10 text-blue-700' },
  partial: { label: 'Part of class', cls: 'bg-amber-500/10 text-amber-700' },
  none: { label: 'Nobody rostered', cls: 'bg-red-500/10 text-red-700' },
}

const dayLabel = (date) => {
  const d = new Date(`${date}T12:00:00Z`)
  const part = (opts) => d.toLocaleDateString('en-IE', { ...opts, timeZone: 'UTC' })
  return `${part({ weekday: 'long' })} ${part({ day: 'numeric' })} ${part({ month: 'long' })}`
}

function byDay(classes) {
  const days = new Map()
  for (const c of classes) days.set(c.date, [...(days.get(c.date) || []), c])
  return [...days]
}

// A partly covered class shows each coach's hours: that is what to fix.
const coachText = (c) => c.coaches
  .map((x) => (c.status === 'partial' ? `${x.name} (${x.shift_start}–${x.shift_end})` : x.name))
  .join(', ')

export default function ClassCoachPreviewDialog({ locationId, weekStart, weekLabel, onClose }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    fetch(`/api/schedule/class-coaches?location_id=${locationId}&start_date=${weekStart}`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((j) => {
        if (cancelled) return
        if (j.success) setData(j.data)
        else setError(j.error || LOAD_FAILED)
      })
      .catch(() => { if (!cancelled) setError(LOAD_FAILED) })
    return () => { cancelled = true }
  }, [locationId, weekStart, attempt])

  const retry = useCallback(() => {
    setError(null)
    setAttempt((n) => n + 1)
  }, [])

  return (
    <Modal open onClose={onClose} title={`Class coaches, ${weekLabel}`} size="lg">
      <p className="mb-4 text-sm text-un1t-subtle">
        The coach each class would get from this week&apos;s roster. This is a preview: nothing is sent to un1t.online.
      </p>
      {error ? (
        <ScheduleErrorBanner title="Could not load the preview" message={error} onRetry={retry} />
      ) : !data ? (
        <div role="status" className="inline-flex items-center gap-2 text-sm text-un1t-subtle">
          <Loader2 size={14} className="animate-spin" aria-hidden="true" /> Loading classes…
        </div>
      ) : data.summary.total === 0 ? (
        <p className="text-sm text-un1t-subtle">No classes on un1t.online this week.</p>
      ) : (
        <>
          <p className="mb-3 text-sm font-medium text-un1t-text">
            {`${data.summary.filled} of ${data.summary.total} classes have a coach on the published roster`}
          </p>
          <div className="space-y-4">
            {byDay(data.classes).map(([date, classes]) => (
              <section key={date} aria-label={dayLabel(date)}>
                <h3 className="mb-1 text-xs font-semibold text-un1t-subtle">{dayLabel(date)}</h3>
                <ul className="divide-y divide-un1t-border rounded-lg border border-un1t-border">
                  {classes.map((c) => (
                    <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm">
                      <span className="w-12 tabular-nums text-un1t-subtle">{c.start}</span>
                      <span className="w-28 font-medium text-un1t-text">{c.name}</span>
                      {/* min-w sends the names to their own line on a phone. */}
                      {c.coaches.length > 0 && <span className="min-w-[14rem] flex-1 text-un1t-text">{coachText(c)}</span>}
                      {CHIPS[c.status] && (
                        <span className={`ml-auto whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${CHIPS[c.status].cls}`}>
                          {CHIPS[c.status].label}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </>
      )}
    </Modal>
  )
}

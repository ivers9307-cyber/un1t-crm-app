'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Plus, Trash2 } from 'lucide-react'
import { Button, EmptyState, Field, Tag } from '@/components/ui'
import { INPUT } from '@/components/field-classes'
import FormSection from '@/components/FormSection'
import NoteStrip from '@/components/NoteStrip'
import { LIST } from '@/components/requests/row-styles'
import { useAsk } from '@/components/use-ask'
import { formatWeekdayShortDate } from '@/lib/dates'

const OFFLINE = 'Could not reach the server. Nothing was changed. Try again.'

export default function HolidayManager({ locationId, initialHolidays }) {
  const router = useRouter()
  const [ask, askDialog] = useAsk()
  const [holidays, setHolidays] = useState(initialHolidays || [])
  const [date, setDate] = useState('')
  const [name, setName] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const [removeError, setRemoveError] = useState(null) // { id, message }, shown on its row

  // Group by year for cleaner display
  const byYear = holidays.reduce((acc, h) => {
    const year = h.date.slice(0, 4)
    if (!acc[year]) acc[year] = []
    acc[year].push(h)
    return acc
  }, {})

  async function handleAdd(e) {
    e.preventDefault()
    setError(null)
    if (!date || !name.trim()) {
      setError('Date and name are required')
      return
    }
    setSaving(true)
    let data
    try {
      const res = await fetch(`/api/locations/${locationId}/holidays`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date, name: name.trim() }),
      })
      data = await res.json()
    } catch {
      setError(OFFLINE)
      return
    } finally {
      setSaving(false)
    }

    if (!data.success) {
      const issues = Array.isArray(data.issues) && data.issues.length
        ? data.issues.map(i => `${i.path || '(root)'}: ${i.message}`).join('; ')
        : null
      setError(issues ? `${data.error}: ${issues}` : (data.error || 'Failed to save'))
      return
    }

    // Insert/replace by date — same-date update overrides the existing entry
    setHolidays(prev => {
      const filtered = prev.filter(h => h.date !== data.data.date)
      return [...filtered, data.data].sort((a, b) => a.date.localeCompare(b.date))
    })
    setDate('')
    setName('')
    router.refresh()
  }

  async function handleDelete(h) {
    const yes = await ask({
      title: 'Remove this custom holiday?',
      body: `${h.name}, ${formatWeekdayShortDate(h.date)} ${h.date.slice(0, 4)}.`,
      confirmLabel: 'Remove holiday',
      danger: true,
    })
    if (!yes) return
    setRemoveError(null)
    try {
      const res = await fetch(`/api/locations/${locationId}/holidays/${h.id}`, { method: 'DELETE' })
      const data = await res.json()
      if (!data.success) {
        setRemoveError({ id: h.id, message: `${h.name} was not removed. ${data.error || 'Try again.'}` })
        return
      }
      setHolidays(prev => prev.filter(x => x.id !== h.id))
      router.refresh()
    } catch {
      setRemoveError({ id: h.id, message: OFFLINE })
    }
  }

  return (
    <div className="space-y-8">
      <FormSection title="Add a custom holiday">
        {error && <NoteStrip>{error}</NoteStrip>}
        <form onSubmit={handleAdd} className="flex flex-wrap items-end gap-3">
          <Field id="holiday-date" label="Date" className="max-sm:w-full">
            {(p) => <input {...p} type="date" value={date} onChange={e => setDate(e.target.value)} className={`${INPUT} w-full sm:w-44`} />}
          </Field>
          <Field id="holiday-name" label="Name" className="min-w-0 flex-[1_1_220px]">
            {(p) => (
              <input {...p} type="text" value={name} onChange={e => setName(e.target.value)} maxLength={200}
                placeholder="e.g. Good Friday, closed" className={`${INPUT} w-full`} />
            )}
          </Field>
          <Button type="submit" icon={Plus} loading={saving} className="max-sm:h-11 max-sm:w-full">Add holiday</Button>
        </form>
        <p className="max-w-prose text-sm text-un1t-subtle">
          Adding a holiday on the same date as a public holiday will replace its name on the schedule (use this to mark statutory holidays as &ldquo;Closed&rdquo;).
        </p>
      </FormSection>

      {holidays.length === 0 && <EmptyState title="No holidays yet" description="Add the first one above." />}
      {Object.entries(byYear).sort(([a], [b]) => a.localeCompare(b)).map(([year, list]) => (
        <section key={year}>
          <h2 className="mb-2 text-lg font-bold text-un1t-text">{year}</h2>
          <ul className={LIST}>
            {list.map(h => (
              <li key={h.id || `static-${h.date}`} className="flex min-h-[52px] flex-wrap items-center gap-x-3 gap-y-2 py-1.5">
                <span className="w-24 shrink-0 text-sm tabular-nums text-un1t-subtle">{formatWeekdayShortDate(h.date)}</span>
                <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="min-w-0 break-words font-medium text-un1t-text">{h.name}</span>
                  {h.source === 'national' ? <Tag>National</Tag> : <Tag tone="plum">Custom</Tag>}
                </span>
                {h.source === 'custom' && (
                  <Button variant="ghost" size="icon" icon={Trash2} onClick={() => handleDelete(h)} title="Remove custom holiday"
                    aria-label={`Remove ${h.name}`} className="shrink-0 max-md:h-11 max-md:w-11" />
                )}
                {removeError && removeError.id === h.id && (
                  <NoteStrip className="w-full" onDismiss={() => setRemoveError(null)}>{removeError.message}</NoteStrip>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
      {askDialog}
    </div>
  )
}

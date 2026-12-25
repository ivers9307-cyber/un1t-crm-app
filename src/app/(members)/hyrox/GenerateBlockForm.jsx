'use client'
// The form that starts a new Hyrox block when the studio has none running.

import { Button, Field } from '@/components/ui'
import FormSection from '@/components/FormSection'
import NoteStrip from '@/components/NoteStrip'
import { INPUT, chipClasses } from '@/components/field-classes'
import { DIFFICULTY_DIALS } from '@/lib/hyrox/constants'
import { DIAL_LABELS } from './session-status'

const WEEKDAY_OPTIONS = [
  { value: 1, label: 'Mon' },
  { value: 2, label: 'Tue' },
  { value: 3, label: 'Wed' },
  { value: 4, label: 'Thu' },
  { value: 5, label: 'Fri' },
  { value: 6, label: 'Sat' },
  { value: 7, label: 'Sun' },
]

export default function GenerateBlockForm({ form, setForm, error, generating, onSubmit }) {
  function toggleWeekday(day) {
    setForm((f) => ({
      ...f,
      session_weekdays: f.session_weekdays.includes(day)
        ? f.session_weekdays.filter((d) => d !== day)
        : [...f.session_weekdays, day].sort((a, b) => a - b),
    }))
  }

  return (
    <form onSubmit={onSubmit} className="mb-8 max-w-xl">
      <FormSection title="Generate a 12-week block">
        <Field id="hyrox-starts-on" label="Start date (week 1 Monday)">
          {(props) => (
            <input
              {...props}
              type="date"
              value={form.starts_on}
              onChange={(e) => setForm((f) => ({ ...f, starts_on: e.target.value }))}
              className={`${INPUT} w-full`}
            />
          )}
        </Field>

        <div role="group" aria-label="Session days">
          <span className="mb-1 block text-sm font-medium text-un1t-text">Session days</span>
          <div className="flex flex-wrap gap-1.5">
            {WEEKDAY_OPTIONS.map((d) => {
              const active = form.session_weekdays.includes(d.value)
              return (
                <button
                  key={d.value}
                  type="button"
                  onClick={() => toggleWeekday(d.value)}
                  aria-pressed={active}
                  className={chipClasses(active)}
                >
                  {d.label}
                </button>
              )
            })}
          </div>
        </div>

        <Field id="hyrox-dial" label="Difficulty dial">
          {(props) => (
            <select
              {...props}
              value={form.difficulty_dial}
              onChange={(e) => setForm((f) => ({ ...f, difficulty_dial: e.target.value }))}
              className={`${INPUT} w-full`}
            >
              {DIFFICULTY_DIALS.map((d) => (
                <option key={d} value={d}>{DIAL_LABELS[d] || d}</option>
              ))}
            </select>
          )}
        </Field>

        <label className="flex min-h-[44px] items-center gap-2 text-sm text-un1t-text">
          <input
            type="checkbox"
            checked={form.auto_tune_enabled}
            onChange={(e) => setForm((f) => ({ ...f, auto_tune_enabled: e.target.checked }))}
          />
          Auto-tune from the performance signal (once available)
        </label>

        <Field id="hyrox-charter" label="Charter override (optional)" hint="Blank uses the default workout-design charter.">
          {(props) => (
            <textarea
              {...props}
              rows={4}
              value={form.charter}
              onChange={(e) => setForm((f) => ({ ...f, charter: e.target.value }))}
              placeholder="Leave blank to use the default charter."
              className={`${INPUT} w-full`}
            />
          )}
        </Field>

        <Field id="hyrox-expand-weeks" label="Weeks to generate up front">
          {(props) => (
            <input
              {...props}
              type="number"
              min={1}
              max={12}
              value={form.expand_weeks}
              onChange={(e) => setForm((f) => ({ ...f, expand_weeks: Math.max(1, Math.min(12, Number(e.target.value) || 1)) }))}
              className={`${INPUT} w-32`}
            />
          )}
        </Field>

        {error && (
          <NoteStrip>{error}</NoteStrip>
        )}

        <Button type="submit" className="max-md:h-11" loading={generating}>
          {generating ? 'Generating…' : 'Generate block'}
        </Button>
      </FormSection>
    </form>
  )
}

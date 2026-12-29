import { proratedEntitlementDays } from '@/lib/leave-prorata'
import FormSection from '../FormSection'
import { chipClasses } from '../field-classes'
import { NOTE_BOX, TextField, WARN_BOX } from './parts'

const TYPES = [
  { value: 'fte', label: 'Employee' },
  { value: 'contractor', label: 'Contractor' },
]
const PAY_BASES = [
  { value: 'salary', label: 'Salary' },
  { value: 'hourly', label: 'Hourly' },
]

// Employment type, dates, leave and pay.
export default function JobSection({ employmentDates, form, setForm }) {
  const set = (key) => (e) => setForm(prev => ({ ...prev, [key]: e.target.value }))
  const datesLocked = !!employmentDates?.loadFailed
  return (
    <FormSection title="Job and pay">
      <div>
        <p id="employment-type" className="mb-1.5 text-sm font-medium text-un1t-text green:text-[15px] green:font-semibold">Employment type</p>
        <div role="group" aria-labelledby="employment-type" className="flex flex-wrap gap-2">
          {TYPES.map(opt => (
            <button
              key={opt.value}
              type="button"
              aria-pressed={form.employment_type === opt.value}
              onClick={() => setForm(prev => ({ ...prev, employment_type: opt.value }))}
              className={chipClasses(form.employment_type === opt.value)}
            >
              {opt.label}
            </button>
          ))}
        </div>
        {/* A type stored elsewhere that this form does not offer. */}
        {form.employment_type === 'casual' && (
          <p className={`mt-2 ${WARN_BOX}`}>
            This person is set as casual. Saving here keeps that, but it does not keep an hourly rate.
          </p>
        )}
      </div>

      {form.employment_type === 'fte' ? (
        <>
          <div>
            <p id="pay-basis" className="mb-1.5 text-sm font-medium text-un1t-text green:text-[15px] green:font-semibold">Pay type</p>
            <div role="group" aria-labelledby="pay-basis" className="flex flex-wrap gap-2">
              {PAY_BASES.map(opt => (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={form.pay_basis === opt.value}
                  onClick={() => setForm(prev => ({ ...prev, pay_basis: opt.value }))}
                  className={chipClasses(form.pay_basis === opt.value)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {form.pay_basis === 'hourly' ? (
              <TextField
                id="hourly_rate" type="number" step="0.01" min="0" label="Hourly rate (€)"
                value={form.hourly_rate} onChange={set('hourly_rate')} placeholder="e.g. 18.50"
              />
            ) : (
              <TextField
                id="annual_salary" type="number" step="0.01" min="0" label="Annual salary (€)"
                value={form.annual_salary} onChange={set('annual_salary')} placeholder="e.g. 35000"
              />
            )}
            <TextField
              id="contracted_hours" type="number" step="0.5" min="0" max="80" label="Contracted hours a week"
              value={form.contracted_hours_per_week} onChange={set('contracted_hours_per_week')}
            />
          </div>
          {form.pay_basis !== 'hourly' && form.annual_salary && form.contracted_hours_per_week > 0 && (
            <p className={NOTE_BOX}>
              Effective hourly rate: <strong className="font-semibold text-un1t-text">€{(Number(form.annual_salary) / (Number(form.contracted_hours_per_week) * 52)).toFixed(2)}</strong>/hr
            </p>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              id="employment_start_date" type="date" label="Start date"
              value={form.employment_start_date} disabled={datesLocked} onChange={set('employment_start_date')}
            />
            <TextField
              id="employment_end_date" type="date" label={<>Last day <span className="font-normal text-un1t-subtle">(if leaving)</span></>}
              value={form.employment_end_date} min={form.employment_start_date || undefined} disabled={datesLocked}
              onChange={set('employment_end_date')}
            />
          </div>
          {datesLocked && (
            <p role="alert" className="rounded-lg bg-tone-rose px-3 py-2 text-sm text-tone-rose-ink">
              Start and leaving dates could not be loaded, so they are locked for this save. Reload to edit them.
            </p>
          )}
          {(() => {
            const year = new Date().getFullYear()
            const ent = Number(form.annual_leave_entitlement)
            if (!Number.isFinite(ent) || !(form.employment_start_date || form.employment_end_date)) return null
            const days = proratedEntitlementDays(ent, year, form.employment_start_date || null, form.employment_end_date || null)
            if (days === ent) return null
            return (
              <p className={NOTE_BOX}>
                {year} holiday allowance: <strong className="font-semibold text-un1t-text">{days} days</strong> (pro-rated from {ent} by these dates, to the nearest half day)
              </p>
            )
          })()}
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              id="annual_leave" type="number" step="0.5" min="0" max="50" label="Annual leave (days)"
              value={form.annual_leave_entitlement} onChange={set('annual_leave_entitlement')}
            />
            <TextField
              id="overtime_rate" type="number" step="0.01" min="0"
              label={<>Overtime rate (€/hr) <span className="font-normal text-un1t-subtle">(optional)</span></>}
              hint="Hours scheduled above contracted weekly hours pay at this rate. Leave blank to pay overtime at the regular rate (no premium)."
              value={form.overtime_rate} onChange={set('overtime_rate')} placeholder="e.g. 30.00"
            />
          </div>
        </>
      ) : (
        <TextField
          id="hourly_rate" type="number" step="0.01" min="0" label="Hourly rate (€)"
          value={form.hourly_rate} onChange={set('hourly_rate')} placeholder="e.g. 18.50"
        />
      )}
    </FormSection>
  )
}

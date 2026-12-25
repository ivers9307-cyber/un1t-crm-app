import { Field } from '@/components/ui'
import FormSection from '../FormSection'
import { FULL, TextField } from './fields'

const COLORS = ['#3B82F6', '#10B981', '#F59E0B', '#EF4444', '#8B5CF6', '#EC4899', '#06B6D4', '#F97316']

// Basic Info
export default function BasicInfoSection({
  name, setName, description, setDescription,
  duration, setDuration, buffer, setBuffer,
  maxDays, setMaxDays, staffRequired, setStaffRequired,
  color, setColor,
}) {
  return (
    <FormSection title="Basic info">
      <TextField id="event-name" label="Event name" required value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Free Consultation" maxLength={200} />

      <Field id="event-description" label="Description">
        {(p) => (
          <textarea
            {...p}
            value={description}
            onChange={e => setDescription(e.target.value)}
            placeholder="Brief description shown on the booking page"
            maxLength={5000}
            rows={2}
            className={`${FULL} resize-none`}
          />
        )}
      </Field>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <TextField id="event-duration" label="Duration (min)" type="number" value={duration} onChange={e => setDuration(e.target.value)} min={5} max={480} />
        <TextField id="event-buffer" label="Buffer (min)" type="number" value={buffer} onChange={e => setBuffer(e.target.value)} min={0} max={120} />
        <TextField id="event-max-days" label="Max advance (days)" type="number" value={maxDays} onChange={e => setMaxDays(e.target.value)} min={1} max={365} />
        {/* Mig 125: drives the studio overview classifier on /schedule.
            If availability is open today, this many staff must be
            rostered or the day flags amber/red. 0 = no own demand
            (covered by another role already on shift). */}
        <TextField id="event-staff" label="Staff required" type="number" value={staffRequired} onChange={e => setStaffRequired(e.target.value)} min={0} max={50} step={1} />
      </div>
      <p className="text-sm text-un1t-subtle">
        <strong className="text-un1t-text">Staff required</strong> drives the demand check on the schedule overview. Default 1. Set 0 if this booking type is covered by another role already on shift (e.g. consultations done by the on-shift PT coach).
      </p>

      <div>
        <p id="event-colour" className="mb-2 text-sm font-medium text-un1t-text">Colour</p>
        <div role="group" aria-labelledby="event-colour" className="flex flex-wrap gap-1">
          {COLORS.map((c, i) => (
            <button
              key={c}
              type="button"
              aria-label={`Colour ${i + 1}`}
              aria-pressed={color === c}
              onClick={() => setColor(c)}
              className={`grid h-11 w-11 place-items-center rounded-full border-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-un1t-accent ${color === c ? 'border-un1t-accent' : 'border-transparent hover:border-un1t-border'}`}
            >
              <span className="h-8 w-8 rounded-full" style={{ backgroundColor: c }} />
            </button>
          ))}
        </div>
      </div>
    </FormSection>
  )
}

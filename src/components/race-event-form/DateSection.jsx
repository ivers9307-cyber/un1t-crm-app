import { Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui'
import FormSection from '../FormSection'
import { INPUT } from '../field-classes'
import { FormField, FULL, HINT } from './parts'

// The day, and for every type but a race its start time(s) and capacity.
export default function DateSection({ meta, raceDate, setRaceDate, setTimeSlots, timeSlots, updateTimeSlot }) {
  return (
    <FormSection title={meta.dateLabel}>
      <FormField id="event-date" label="Date" type="date" required value={raceDate} onChange={e => setRaceDate(e.target.value)} className={`${INPUT} w-full sm:w-56`} />

      {/* Non-race kinds: start time(s) + capacity, replacing the
          waves UI block below. One row by default; EVENT-MULTITIME.1
          adds more (customers then pick a time on the public page). */}
      {!meta.showWaves && (
        <div className="space-y-3">
          <div className="space-y-2">
            <div className="grid grid-cols-[1fr_1fr_44px] gap-2 text-sm font-medium text-un1t-text" aria-hidden="true">
              <span>{meta.timeLabel} <span className="text-un1t-danger">*</span></span>
              <span>Capacity</span>
            </div>
            {timeSlots.map((slot, i) => (
              <div key={slot.id || `new-${i}`} className="grid grid-cols-[1fr_1fr_44px] items-center gap-2">
                <input
                  type="time"
                  required
                  title="Start time"
                  value={slot.start_time}
                  onChange={e => updateTimeSlot(i, { start_time: e.target.value })}
                  className={FULL}
                />
                <input
                  type="number"
                  min={1}
                  placeholder="Unlimited"
                  title="Spots at this time (empty = unlimited)"
                  value={slot.capacity}
                  onChange={e => updateTimeSlot(i, { capacity: e.target.value })}
                  className={FULL}
                />
                {timeSlots.length > 1 && (
                  <Button
                    variant="ghost"
                    size="icon"
                    icon={Trash2}
                    aria-label={`Remove time ${slot.start_time || i + 1}`}
                    onClick={() => setTimeSlots(prev => prev.filter((_, j) => j !== i))}
                  />
                )}
              </div>
            ))}
          </div>
          <p className={HINT}>
            {timeSlots.length > 1
              ? 'Spots per time. Empty = unlimited. Customers choose a time when they book.'
              : 'Total spots. Empty = unlimited.'}
          </p>
          <Button
            variant="secondary"
            size="sm"
            icon={Plus}
            onClick={() => setTimeSlots(prev => [...prev, { start_time: '', capacity: prev[prev.length - 1]?.capacity || '', label: '' }])}
          >
            Add another time
          </Button>
        </div>
      )}
    </FormSection>
  )
}

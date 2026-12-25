import { Plus, X } from 'lucide-react'
import FormSection from '../FormSection'
import { INPUT, chipClasses } from '../field-classes'
import { DAYS } from './availability'

const SMALL_BUTTON =
  'inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-2 text-sm md:min-h-[36px] ' +
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-un1t-accent'

// Availability
export default function AvailabilitySection({ availability, dayIssues, toggleDay, updateWindow, addWindow, removeWindow }) {
  return (
    <FormSection title="Availability" hint="Press a day to open or close it.">
      <div className="divide-y divide-un1t-border">
        {DAYS.map(({ key, label }) => (
          <div key={key} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:gap-4">
            <button
              type="button"
              aria-pressed={!!availability[key]}
              onClick={() => toggleDay(key)}
              className={`${chipClasses(!!availability[key])} w-32 justify-center`}
            >
              {label}
            </button>
            {availability[key] ? (
              <div className="min-w-0 space-y-2">
                {availability[key].map((win, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      type="time"
                      aria-label={`${label} window ${idx + 1} start`}
                      value={win.start}
                      onChange={e => updateWindow(key, idx, 'start', e.target.value)}
                      className={INPUT}
                    />
                    <span className="text-sm text-un1t-subtle">to</span>
                    <input
                      type="time"
                      aria-label={`${label} window ${idx + 1} end`}
                      value={win.end}
                      onChange={e => updateWindow(key, idx, 'end', e.target.value)}
                      className={INPUT}
                    />
                    <button
                      type="button"
                      aria-label={`Remove ${label} window ${idx + 1}`}
                      onClick={() => removeWindow(key, idx)}
                      className={`${SMALL_BUTTON} text-un1t-subtle hover:text-un1t-danger`}
                    >
                      <X size={18} aria-hidden="true" />
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  aria-label={`Add a window on ${label}`}
                  onClick={() => addWindow(key)}
                  className={`${SMALL_BUTTON} -ml-2 font-medium text-un1t-accent hover:underline`}
                >
                  <Plus size={16} aria-hidden="true" /> Add window
                </button>
                {dayIssues[key] && <p className="text-sm text-un1t-danger">{dayIssues[key]}</p>}
              </div>
            ) : (
              <span className="text-sm text-un1t-subtle sm:py-1.5">Unavailable</span>
            )}
          </div>
        ))}
      </div>
    </FormSection>
  )
}

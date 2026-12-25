'use client'
// MIASETTINGS.2b — one Off / Test / Live switch for Mia. Native radios, so it
// is keyboard-usable and greys out inside the page's disabled fieldset. The
// choice rides onClick, not onChange: on a live-and-test row Live already looks
// selected, and clicking it must still tidy the flags (onChange never fires
// for an already-checked radio; arrow keys also arrive as clicks).
import { chipClasses } from '@/components/field-classes'
import { WARN_BOX } from '@/components/staff-form/parts'
import { statusOf } from '../status'
import FieldLabel from './FieldLabel'
import { FULL, HINT } from './look'

const OPTIONS = [
  { value: 'off', label: 'Off', help: 'Mia does not reply to anyone.' },
  { value: 'test', label: 'Test', help: 'Mia replies only to the test numbers below.' },
  { value: 'live', label: 'Live', help: 'Mia replies to every customer.' },
]

export default function StatusSwitch({ settings, onChoose, onTestPhones, disabled = false }) {
  const status = statusOf(settings)
  const selected = status === 'live_and_test' ? 'live' : status
  const help = OPTIONS.find(o => o.value === selected)?.help
  return (
    <div className="space-y-3">
      <div role="radiogroup" aria-label="Mia is" className="flex flex-wrap items-center gap-2">
        {OPTIONS.map(o => (
          <label key={o.value}
            className={`relative min-w-[64px] justify-center px-4 focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-un1t-accent ${chipClasses(selected === o.value)} ${disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}>
            <input type="radio" name="mia-status" className="sr-only" value={o.value}
              checked={selected === o.value} disabled={disabled}
              onChange={() => {}}
              onClick={() => onChoose(o.value)} />
            {o.label}
          </label>
        ))}
      </div>
      <p className={HINT}>{help}</p>
      {status === 'live_and_test' && (
        <div className={WARN_BOX}>
          Live is on, so the test numbers are not being used: Mia is replying to every customer. Click Live to tidy this up.
        </div>
      )}
      {status === 'test' && (
        <div>
          <FieldLabel htmlFor="mia-test-phones">Test numbers (comma-separated, e.g. +353871234567)</FieldLabel>
          <input id="mia-test-phones" className={FULL} value={(settings.test_phones || []).join(', ')}
            onChange={e => onTestPhones(e.target.value.split(',').map(s => s.trim()).filter(Boolean))}
            placeholder="+353871234567, +353879999999" />
        </div>
      )}
    </div>
  )
}

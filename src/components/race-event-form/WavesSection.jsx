import { Plus, Trash2 } from 'lucide-react'
import { Button, Field } from '@/components/ui'
import { waveWindowLabel, WAVE_WINDOW_MINUTES, WAVE_WINDOW_ALL_MINUTES } from '@/lib/wave-window'
import FormSection from '../FormSection'
import { INPUT } from '../field-classes'
import { FormField, FULL, HINT, SubHeading } from './parts'

const ROW = 'grid grid-cols-[1fr_1fr_44px] items-center gap-2 sm:grid-cols-[130px_130px_1fr_44px]'

// Waves — race only. Non-race kinds use the single
// start_time + capacity inputs above.
export default function WavesSection({
  genCapacity, genEnd, genEvery, genStart,
  generatedTimes, setGenCapacity, setGenEnd, setGenEvery,
  setGenStart, setWaveWindow, setWaves, waveWindow,
  waveWindowOptions, waveWindowPreview, waves,
}) {
  const editWave = (i, patch) => setWaves(prev => prev.map((x, j) => j === i ? { ...x, ...patch } : x))
  return (
    <FormSection
      title="Waves"
      hint="Start times through the race day, each with its own capacity. Teams pick a wave when they sign up. Capacity is checked at signup, so two teams signing up at the same moment can take a wave one over."
    >
      {/* WAVEWIN.2 — how much of the day signup opens with. */}
      <Field
        id="wave-window"
        label="Start times on offer"
        hint={(
          <>
            Counted from the earliest wave that still has space. Later times open as earlier waves fill.
            {waveWindowPreview && (
              <> Signup opens with {waveWindowPreview.shown === waveWindowPreview.total
                ? `all ${waveWindowPreview.total} waves`
                : `${waveWindowPreview.shown} of the ${waveWindowPreview.total} waves`}.</>
            )}
          </>
        )}
      >
        {(p) => (
          <select {...p} value={waveWindow} onChange={(e) => setWaveWindow(e.target.value)} className={`${INPUT} w-full sm:w-72`}>
            {waveWindowOptions.map((minutes) => (
              <option key={minutes} value={minutes === WAVE_WINDOW_MINUTES ? '' : String(minutes)}>
                {minutes === WAVE_WINDOW_ALL_MINUTES
                  ? 'Every start time at once'
                  : `The next ${waveWindowLabel(minutes)}${minutes === WAVE_WINDOW_MINUTES ? ' (standard)' : ''}`}
              </option>
            ))}
          </select>
        )}
      </Field>

      {/* WAVEGEN.1 — generate the whole day in one go. Generated
          rows land in the editable list below, so one-off tweaks
          (a lunch gap, a different cap on the last wave) are still
          a normal edit. */}
      <div className="space-y-3 border-t border-un1t-border pt-4">
        <SubHeading title="Generate waves">Fills in a whole day at once. Generating replaces the current wave list.</SubHeading>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <FormField id="wave-gen-start" label="First start" type="time" value={genStart} onChange={e => setGenStart(e.target.value)} title="First wave start time" />
          <FormField id="wave-gen-end" label="Last start" type="time" value={genEnd} onChange={e => setGenEnd(e.target.value)} title="Last wave start time" />
          <FormField id="wave-gen-every" label="Every (minutes)" type="number" min={1} value={genEvery} onChange={e => setGenEvery(e.target.value)} title="Minutes between wave starts" />
          <FormField id="wave-gen-capacity" label="Teams per wave" type="number" min={1} placeholder="Unlimited" value={genCapacity} onChange={e => setGenCapacity(e.target.value)} title="Capacity per wave (empty = unlimited)" />
        </div>
        <Button
          variant="secondary"
          size="sm"
          disabled={generatedTimes.length === 0}
          onClick={() => {
            setWaves(generatedTimes.map((t) => ({
              start_time: t,
              capacity: genCapacity || '',
              label: '',
            })))
          }}
        >
          Generate{generatedTimes.length > 0 ? ` ${generatedTimes.length} waves` : ''}
        </Button>
      </div>

      <div className="space-y-3 border-t border-un1t-border pt-4">
        <SubHeading title="Wave list" />
        <div className={`${ROW} text-sm font-medium text-un1t-text`} aria-hidden="true">
          <span>Start</span><span>Capacity</span><span className="max-sm:hidden">Label</span>
        </div>
        <div className="space-y-4 sm:space-y-2">
          {waves.map((w, i) => (
            <div key={i} className={ROW}>
              <input
                type="time"
                required
                value={w.start_time}
                onChange={e => editWave(i, { start_time: e.target.value })}
                aria-label={`Wave ${i + 1} start`}
                className={FULL}
              />
              <input
                type="number"
                min={1}
                placeholder="Unlimited"
                value={w.capacity}
                onChange={e => editWave(i, { capacity: e.target.value })}
                title="Max teams in this wave (empty = unlimited)"
                className={FULL}
              />
              <input
                type="text"
                placeholder="Label (optional, e.g. Morning)"
                value={w.label}
                onChange={e => editWave(i, { label: e.target.value })}
                aria-label={`Wave ${i + 1} label`}
                className={`${FULL} max-sm:order-last max-sm:col-span-2`}
              />
              <Button
                variant="ghost"
                size="icon"
                icon={Trash2}
                disabled={waves.length === 1}
                aria-label={`Remove wave ${i + 1}`}
                title={waves.length === 1 ? 'A race must have at least one wave' : 'Remove this wave'}
                onClick={() => setWaves(prev => prev.length > 1 ? prev.filter((_, j) => j !== i) : prev)}
              />
            </div>
          ))}
        </div>
        <Button variant="secondary" size="sm" icon={Plus} onClick={() => setWaves(prev => [...prev, { start_time: '', capacity: '', label: '' }])}>
          Add wave
        </Button>
        <p className={HINT}>An empty capacity means no limit.</p>
      </div>
    </FormSection>
  )
}

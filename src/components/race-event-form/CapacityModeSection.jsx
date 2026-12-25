import FormSection from '../FormSection'
import { chipClasses } from '../field-classes'
import { HINT } from './parts'

// Whether a capacity counts teams (signups) or people.
export default function CapacityModeSection({ capacityMode, meta, setCapacityMode, setCapacityModeTouched }) {
  return (
    <FormSection
      title="Capacity counts"
      hint={meta.value === 'race'
        ? 'Whether each wave’s capacity limits the number of teams or the total number of people across all teams.'
        : 'Whether the capacity limits the number of signups or the total number of people (a group can bring several).'}
    >
      <div className="flex flex-wrap gap-2">
        {[
          { value: 'teams', label: meta.value === 'race' ? 'Teams' : 'Signups' },
          { value: 'people', label: 'People' },
        ].map(opt => (
          <button
            key={opt.value}
            type="button"
            aria-pressed={capacityMode === opt.value}
            onClick={() => { setCapacityMode(opt.value); setCapacityModeTouched(true) }}
            className={chipClasses(capacityMode === opt.value)}
          >
            {opt.label}
          </button>
        ))}
      </div>
      <p className={HINT}>
        {capacityMode === 'people'
          ? 'A capacity of 40 means 40 people. A group only fits if the whole group fits.'
          : `A capacity of 40 means 40 ${meta.value === 'race' ? 'teams' : 'signups'}, regardless of group size.`}
      </p>
    </FormSection>
  )
}

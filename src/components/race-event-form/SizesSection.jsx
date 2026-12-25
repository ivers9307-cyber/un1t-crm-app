import FormSection from '../FormSection'
import { chipClasses } from '../field-classes'
import { ALL_SIZES } from './kinds'

// Which team or group sizes the public form offers.
export default function SizesSection({ allowedTeamSizes, meta, setAllowedTeamSizes }) {
  return (
    <FormSection title={meta.sizeLabel} hint={meta.sizeHint}>
      <div className="flex flex-wrap gap-2">
        {ALL_SIZES.map(s => {
          const on = allowedTeamSizes.includes(s)
          return (
            <button
              key={s}
              type="button"
              aria-pressed={on}
              onClick={() => setAllowedTeamSizes(prev =>
                prev.includes(s) ? prev.filter(x => x !== s) : [...prev, s].sort((a, b) => a - b)
              )}
              className={chipClasses(on)}
            >
              {s}-{s === 1
                ? (meta.value === 'race' ? 'person' : 'spot')
                : (meta.value === 'race' ? 'people' : 'spots')}
            </button>
          )
        })}
      </div>
    </FormSection>
  )
}

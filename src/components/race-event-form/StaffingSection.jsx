import FormSection from '../FormSection'
import { INPUT } from '../field-classes'
import { FormField } from './parts'

// Mig 125: staffing requirement for the studio overview demand
// classifier on /schedule. Pre-fills from the kind's default
// when the operator hasn't manually edited it. Hidden for
// lead_gen — a data-capture form isn't a staffed occurrence.
export default function StaffingSection({ meta, setStaffRequired, setStaffRequiredTouched, staffRequired }) {
  const kind = meta.label.toLowerCase()
  return (
    <FormSection title="Staffing">
      <FormField
        id="event-staff"
        label="Staff required"
        type="number"
        min={0}
        max={50}
        step={1}
        required
        value={staffRequired}
        onChange={e => { setStaffRequired(e.target.value); setStaffRequiredTouched(true) }}
        className={`${INPUT} w-full tabular-nums sm:w-32`}
        hint={(
          <>
            How many staff are needed to run this {kind}. The schedule uses it to flag days that are short of staff.
            Usual for {kind}: {meta.defaultStaffRequired}. Set <strong>0</strong> if someone already on shift covers it.
          </>
        )}
      />
    </FormSection>
  )
}

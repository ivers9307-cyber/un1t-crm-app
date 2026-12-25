import FormSection from '../FormSection'
import { SwitchRow } from './parts'

// PUBLISHCHECK.1 — shown on create too: an event saved Active is on
// sale at once and is checked first, so a new event that is not ready
// can be saved with Active off.
export default function ActiveSection({ active, meta, setActive }) {
  return (
    <FormSection>
      <SwitchRow
        label="Active"
        hint={<>Inactive {meta.value === 'race' ? 'races' : 'events'} are hidden from public signup but kept for history.</>}
        checked={active}
        onChange={setActive}
      />
    </FormSection>
  )
}

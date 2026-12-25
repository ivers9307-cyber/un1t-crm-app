import FormSection from '../FormSection'
import { SwitchRow } from './parts'

// The platform-wide master flag. Drawn for a master only.
export default function MasterSection({ form, setForm }) {
  return (
    <FormSection title="Platform access">
      <SwitchRow
        label="Master / Platform Admin"
        hint="Platform-wide super-admin. Can create new locations, make other masters and see every studio regardless of assignments. Independent of the roles per studio below."
        checked={form.is_master}
        onChange={() => setForm(prev => ({ ...prev, is_master: !prev.is_master }))}
      />
    </FormSection>
  )
}

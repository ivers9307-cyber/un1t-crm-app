import FormSection from '../FormSection'
import { CheckField, Warning } from './fields'

// Glofox sync (GLOFOX3.2 / mig 144). Operator opts each
// booking type in. When on, every public booking against
// this event type fires findOrCreateGlofoxMember in
// create-and-trial mode after the booking lands.
export default function GlofoxSection({ createInGlofox, setCreateInGlofox }) {
  return (
    <FormSection
      title="Glofox sync"
      hint="When on, every booking on this event type pushes the customer to Glofox: first we search by email and link if a Glofox account already exists; if not, we create a fresh Glofox account, attach this location's trial membership, and tag the contact for the welcome sequence. The member sets their own password with Forgot password? in the Glofox app: no password is saved or emailed."
      action={<CheckField label="Create in Glofox" checked={createInGlofox} onChange={e => setCreateInGlofox(e.target.checked)} />}
    >
      {createInGlofox && (
        <Warning>
          Make sure the trial membership picker is set on <strong>Settings → Locations → Glofox Integration</strong> for
          this location, otherwise the push will land in the Review tab as <em>needs_review</em>.
        </Warning>
      )}
    </FormSection>
  )
}

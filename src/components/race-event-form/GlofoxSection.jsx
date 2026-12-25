import FormSection from '../FormSection'
import { Notice, SwitchRow } from './parts'

// Glofox sync (GLOFOX3.3 / mig 145). Operator opts each event
// in. When on, every confirmed public registration on this
// event pushes the registrant + every team_member with a
// contact to Glofox in create-and-trial mode after the
// registration lands. For race kinds this means every team
// member (captain + others); for non-race kinds, the single
// registrant.
export default function GlofoxSection({ createInGlofox, meta, setCreateInGlofox }) {
  const race = meta.value === 'race'
  return (
    <FormSection title="Glofox sync">
      <SwitchRow
        label={<>Add people who sign up to Glofox</>}
        name="Glofox sync"
        hint={(
          <>
            Every confirmed registration on this {race ? 'race' : 'event'} sends the
            registrant{race ? ' and every team member' : ''} to Glofox. We look for an
            account by email and link it; if there is none we create one, attach this
            location&apos;s trial membership and tag the contact for the welcome sequence.
            The member sets their own password with Forgot password? in the Glofox app: no
            password is saved or emailed.
          </>
        )}
        checked={createInGlofox}
        onChange={setCreateInGlofox}
      />
      {createInGlofox && (
        <Notice>
          Make sure the trial membership is set in <strong>Settings → Locations → Glofox Integration</strong> for
          this location. Otherwise these people land in the Review tab as <em>needs_review</em>.
        </Notice>
      )}
    </FormSection>
  )
}

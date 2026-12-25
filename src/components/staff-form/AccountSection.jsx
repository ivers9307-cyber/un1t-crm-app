import FormSection from '../FormSection'
import { OverridePasswordButton, SendPasswordResetButton } from './SignInHelp'
import { NOTE_BOX, SwitchRow, TextField } from './parts'

// Who the person is, whether they can sign in, and help with their password.
export default function AccountSection({ callerIsMaster, form, isEdit, setForm, staffId }) {
  return (
    <FormSection title="Contact details">
      <TextField
        id="staff-full-name"
        label="Full name"
        required
        value={form.full_name}
        onChange={e => setForm(prev => ({ ...prev, full_name: e.target.value }))}
      />
      <TextField
        id="staff-email"
        type="email"
        label="Email"
        required
        disabled={isEdit}
        value={form.email}
        onChange={e => setForm(prev => ({ ...prev, email: e.target.value }))}
      />

      {!isEdit && (
        <div className={NOTE_BOX}>
          <p className="mb-1 font-medium text-un1t-text">Password</p>
          On save, an invitation email goes to <span className="[overflow-wrap:anywhere] font-medium text-un1t-text">{form.email || 'this address'}</span>.
          The new user clicks the link to set their own password. Nobody on this side ever sees it.
          If they miss the email or the link expires, you can resend at any time using the
          &ldquo;Send password reset&rdquo; button on their profile.
        </div>
      )}

      {isEdit && (
        <div className="border-t border-un1t-border pt-3">
          <SwitchRow
            label="Active"
            hint="Switched off, they cannot sign in. It changes when you save."
            checked={form.active}
            onChange={() => setForm(prev => ({ ...prev, active: !prev.active }))}
          />
        </div>
      )}

      {isEdit && staffId && (
        <div className="flex flex-wrap items-start gap-2 border-t border-un1t-border pt-4">
          <SendPasswordResetButton staffId={staffId} email={form.email} />
          {callerIsMaster && (
            <OverridePasswordButton
              targetType="staff"
              targetId={staffId}
              targetLabel={form.full_name || form.email || 'this staff member'}
            />
          )}
        </div>
      )}
    </FormSection>
  )
}

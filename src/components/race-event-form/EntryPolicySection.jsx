import { ENTRY_POLICY_DEFAULTS, ENTRY_POLICY_HOURS_MAX } from '@/lib/entry-policy'
import FormSection from '../FormSection'
import { FormField, SubHeading, SwitchRow } from './parts'

// ENTRYPOLICY.1 — the "Entry policy" section: what a customer may do with
// their own entry (cancel, change the date or time), how long before their
// start that closes, how long an unpaid entry holds its place, and the three
// refusal sentences. Presentation only; state lives in RaceEventForm.
export default function EntryPolicySection({ values, onChange }) {
  const message = (key, id, label) => (
    <FormField id={id} label={label} as="textarea" rows={2} value={values[key]} onChange={(e) => onChange(key, e.target.value)} placeholder={ENTRY_POLICY_DEFAULTS[key]} />
  )
  return (
    <FormSection
      title="Entry policy"
      hint="What a customer may do with their own entry from their entry page or with Mia. Staff can always act. Leave a number or text blank to use the default shown in grey."
    >
      <SwitchRow
        id="entry-policy-cancel"
        label="Let customers cancel their own entry"
        hint="Off: Mia and the entry page hand a cancel request to the team instead."
        checked={values.self_cancel_enabled}
        onChange={(v) => onChange('self_cancel_enabled', v)}
      />
      <SwitchRow
        id="entry-policy-reschedule"
        label="Let customers change their date or time"
        hint="Covers the entry page's date change, Mia's time change and Mia's move to another event."
        checked={values.self_reschedule_enabled}
        onChange={(v) => onChange('self_reschedule_enabled', v)}
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormField
          id="entry-policy-cutoff"
          label="Self-service closes (hours before start)"
          type="number"
          min={0}
          max={ENTRY_POLICY_HOURS_MAX}
          step={1}
          value={values.cutoff_hours}
          onChange={(e) => onChange('cutoff_hours', e.target.value)}
          placeholder={String(ENTRY_POLICY_DEFAULTS.cutoff_hours)}
          hint="Counted back from the entrant's wave start. 0 = no cutoff."
        />
        <FormField
          id="entry-policy-hold"
          label="Unpaid entry holds its place for (hours)"
          type="number"
          min={1}
          max={ENTRY_POLICY_HOURS_MAX}
          step={1}
          value={values.unpaid_hold_hours}
          onChange={(e) => onChange('unpaid_hold_hours', e.target.value)}
          placeholder={String(ENTRY_POLICY_DEFAULTS.unpaid_hold_hours)}
          hint="After this an unpaid entry stops counting toward capacity and is not resumed. Nothing is deleted; a payment that completes later still confirms it."
        />
      </div>

      <div className="space-y-4 border-t border-un1t-border pt-4">
        <SubHeading title="Customer wording">Tags: <code>{'{{hours}}'}</code>, <code>{'{{event_name}}'}</code>.</SubHeading>
        {message('cutoff_message', 'entry-policy-cutoff-message', 'Too close to the start')}
        {message('disabled_message', 'entry-policy-disabled-message', 'Self-service switched off')}
        {message('lapsed_message', 'entry-policy-lapsed-message', 'Unpaid entry lapsed')}
      </div>
    </FormSection>
  )
}

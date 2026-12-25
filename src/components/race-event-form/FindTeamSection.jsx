import { FIND_TEAM_DEFAULTS } from '@/lib/find-team'
import FormSection from '../FormSection'
import EventEmailFields from './EventEmailFields'
import { CheckRow, FormField, HINT, SwitchRow } from './parts'

// FINDTEAM.6 — the "Find me a team" section: a switch, the choice's copy and
// the placed email. Presentation only; state lives in RaceEventForm.
export default function FindTeamSection({ values, onChange, waves }) {
  const enabled = values.enabled
  const area = (key, id, label, hint) => (
    <FormField id={id} label={label} as="textarea" rows={2} value={values[key]} onChange={(e) => onChange(key, e.target.value)} placeholder={FIND_TEAM_DEFAULTS[key]} hint={hint} />
  )
  return (
    <FormSection title="Find me a team">
      <SwitchRow
        label="Let solo entrants ask for a team"
        name="Find me a team"
        hint="Adds a 'Find me a team' choice before the team sizes on the public signup. Solo entrants pay for one place and you place them from the Teams page."
        checked={enabled}
        onChange={(v) => onChange('enabled', v)}
      />

      {enabled && (
        <div className="space-y-4 border-t border-un1t-border pt-4">
          <p className={HINT}>Leave any text blank to use the default shown in grey.</p>
          <FormField id="find-team-label" label="Choice label" value={values.label} onChange={(e) => onChange('label', e.target.value)} placeholder={FIND_TEAM_DEFAULTS.label} />
          {area('blurb', 'find-team-blurb', 'Short description', 'Shown under the choice on the public signup.')}
          {/* FINDTEAMWAVE.1 — only saved times have an id to close. */}
          {waves.some((w) => w.id) && (
            <fieldset>
              <legend className="mb-1 text-sm font-medium text-un1t-text green:text-[15px] green:font-semibold">Start times closed to solo entrants</legend>
              <div className="flex flex-wrap gap-x-5 gap-y-1 md:gap-y-2">
                {waves.filter((w) => w.id).map((w) => (
                  <CheckRow
                    key={w.id}
                    label={w.start_time}
                    checked={values.closed_wave_ids.includes(w.id)}
                    onChange={(e) => onChange('closed_wave_ids', e.target.checked
                      ? [...values.closed_wave_ids, w.id]
                      : values.closed_wave_ids.filter((id) => id !== w.id))}
                  />
                ))}
              </div>
              <p className={`mt-1 ${HINT}`}>Teams can still book these times.</p>
            </fieldset>
          )}
          {area('closed_note', 'find-team-closed-note', 'Message when solo places are closed')}
          {area('confirmation_paragraph', 'find-team-confirmation', 'Confirmation paragraph', 'Added to the signup confirmation email a solo entrant receives.')}

          <div className="border-t border-un1t-border pt-4">
            <EventEmailFields
              title="Placed email"
              description="Emailed to a solo entrant when you place them in a team."
              subject={values.placed_subject}
              onSubject={(v) => onChange('placed_subject', v)}
              subjectPlaceholder={FIND_TEAM_DEFAULTS.placed_subject}
              intro={values.placed_intro}
              onIntro={(v) => onChange('placed_intro', v)}
              introPlaceholder={FIND_TEAM_DEFAULTS.placed_intro}
              showTemplate={false}
              extraTags={['{{first_name}}']}
            />
          </div>
        </div>
      )}
    </FormSection>
  )
}

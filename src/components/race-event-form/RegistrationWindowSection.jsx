import FormSection from '../FormSection'
import { FormField } from './parts'

// When signup opens and closes. Empty has a meaning: see event-booking-window.js.
export default function RegistrationWindowSection({ meta, registrationClosesAt, registrationOpensAt, setRegistrationClosesAt, setRegistrationOpensAt }) {
  return (
    <FormSection title="Registration window">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <FormField id="event-opens" label="Opens" type="datetime-local" value={registrationOpensAt} onChange={e => setRegistrationOpensAt(e.target.value)} hint="Empty = open from now." />
        <FormField
          id="event-closes"
          label="Closes"
          type="datetime-local"
          value={registrationClosesAt}
          onChange={e => setRegistrationClosesAt(e.target.value)}
          hint={<>Empty = closes when the {meta.value === 'race' ? 'last wave' : 'event'} starts.</>}
        />
      </div>
    </FormSection>
  )
}

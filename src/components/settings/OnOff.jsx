// A switch on a list row that already shows its name: the word On or Off and
// the switch, with the name for a screen reader only.
import { SwitchRow } from '../staff-form/parts'

export function OnOff({ name, ...rest }) {
  return <SwitchRow {...rest} label="" name={name} />
}

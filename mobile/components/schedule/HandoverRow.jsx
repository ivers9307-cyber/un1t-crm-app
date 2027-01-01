// HANDOVER.1 — "Handover notes" on the Schedule tab (Me view). Every role: the
// screen it opens says who may write.
import { Ionicons } from '@expo/vector-icons'
import ListRow from '../ui/ListRow'
import { colors } from '../../lib/colors'

export default function HandoverRow({ onPress }) {
  return (
    <ListRow
      title="Handover notes"
      detail="Notes for the next people on"
      accessibilityLabel="Handover notes"
      accessibilityHint="Notes for the next people on"
      left={<Ionicons name="chatbox-ellipses-outline" size={22} color={colors.accent} />}
      onPress={onPress}
    />
  )
}

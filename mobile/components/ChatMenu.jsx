// A sheet of things to do in a chat: the header's More and the message box's +.
import { ActivityIndicator } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { ListRow, Modal } from './ui'
import { colors } from '../lib/colors'

// iOS drops an alert or a second sheet that opens while this one is closing.
const CLOSING_MS = 350

/**
 * @param {{ open: boolean, onClose: () => void, title: string,
 *   items: { key: string, label: string, icon: string, busy?: boolean, onPress: () => void }[] }} props
 */
export default function ChatMenu({ open, onClose, title, items }) {
  return (
    <Modal open={open} onClose={onClose} title={title}>
      {items.map((item, i) => (
        <ListRow
          key={item.key}
          first={i === 0}
          title={item.label}
          left={<Ionicons name={item.icon} size={22} color={colors.accent} />}
          right={item.busy ? <ActivityIndicator size="small" color={colors.accent} /> : null}
          disabled={!!item.busy}
          onPress={() => { onClose(); setTimeout(item.onPress, CLOSING_MS) }}
        />
      ))}
    </Modal>
  )
}

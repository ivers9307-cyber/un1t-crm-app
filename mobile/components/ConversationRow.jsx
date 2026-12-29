// MSGLIST.1 — one chat in the Messages list: who, when, the last message, and at
// most one label. Swiping left shows Snooze and Done; a screen reader gets the
// same two as actions on the row. The words come from lib/inbox-list (shared
// with the web).
import { useRef } from 'react'
import { Pressable, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import ReanimatedSwipeable from 'react-native-gesture-handler/ReanimatedSwipeable'
import { Text } from './ui/Text'
import Avatar from './ui/Avatar'
import Tag from './ui/Tag'
import { rowDecor } from '../lib/inbox-list'
import { colors } from '../lib/colors'

const ACTIONS = [{ name: 'snooze', label: 'Snooze until tomorrow' }, { name: 'done', label: 'Mark done' }]

function SwipeButton({ icon, label, onPress, box, ink, color }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" className={`w-[84px] items-center justify-center gap-1 ${box}`}>
      <Ionicons name={icon} size={23} color={color} />
      <Text className={`text-[14px] font-semibold ${ink}`}>{label}</Text>
    </Pressable>
  )
}

/**
 * @param {object} props
 * @param {object} props.conv
 * @param {string} props.name
 * @param {() => void} props.onPress
 * @param {(action: 'snooze'|'done') => void} props.onAction
 * @param {(id: string, close: () => void) => void} props.onSwipeOpen
 */
export default function ConversationRow({ conv, name, nowMs, cfg, zone, onPress, onAction, onSwipeOpen }) {
  const swipe = useRef(null)
  const { time, preview, label } = rowDecor(conv, nowMs, cfg, zone)
  const ig = conv.channel === 'instagram'
  const unread = conv.unread_count > 0
  const act = (action) => { swipe.current?.close(); onAction(action) }

  const row = (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={[
        name, ig ? 'Instagram' : 'WhatsApp', time, preview, unread ? `${conv.unread_count} unread` : null, label?.text,
      ].filter(Boolean).join(', ')}
      accessibilityActions={conv.resolved_at ? undefined : ACTIONS}
      onAccessibilityAction={(e) => onAction(e.nativeEvent.actionName)}
      className="flex-row items-start gap-3.5 border-t border-un1t-border bg-un1t-bg px-4 py-3 active:bg-un1t-surface"
    >
      <View>
        <Avatar name={name} size={46} />
        <View
          className={`absolute -right-1 -bottom-0.5 h-[21px] w-[21px] items-center justify-center rounded-full border-2 border-un1t-bg ${ig ? 'bg-tone-plum-ink' : 'bg-un1t-accent'}`}
        >
          <Ionicons name={ig ? 'logo-instagram' : 'logo-whatsapp'} size={12} color={colors.semantic.white} />
        </View>
      </View>
      <View className="flex-1">
        <View className="flex-row items-baseline gap-2.5">
          <Text className="flex-1 text-row font-semibold text-un1t-text" numberOfLines={1}>{name}</Text>
          <Text className="text-[14px] text-un1t-subtle">{time}</Text>
        </View>
        <View className="mt-0.5 flex-row items-center gap-2">
          <Text className={`flex-1 text-[15px] ${unread ? 'text-un1t-text' : 'text-un1t-subtle'}`} numberOfLines={1}>{preview}</Text>
          {unread ? (
            <View className="min-h-[22px] min-w-[22px] items-center justify-center rounded-full bg-un1t-accent px-1.5">
              <Text className="text-[13px] font-semibold text-white">{conv.unread_count}</Text>
            </View>
          ) : null}
        </View>
        {label ? <View className="mt-1.5"><Tag tone={label.tone}>{label.text}</Tag></View> : null}
      </View>
    </Pressable>
  )
  if (conv.resolved_at) return row

  return (
    <ReanimatedSwipeable
      ref={swipe}
      friction={1.5}
      rightThreshold={50}
      overshootRight={false}
      onSwipeableWillOpen={() => onSwipeOpen(conv.id, () => swipe.current?.close())}
      renderRightActions={() => (
        <View className="flex-row" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <SwipeButton icon="time-outline" label="Snooze" onPress={() => act('snooze')} box="bg-tone-apricot" ink="text-tone-apricot-ink" color={colors.tone.apricot.ink} />
          <SwipeButton icon="checkmark" label="Done" onPress={() => act('done')} box="bg-un1t-accent" ink="text-white" color={colors.semantic.white} />
        </View>
      )}
    >
      {row}
    </ReanimatedSwipeable>
  )
}

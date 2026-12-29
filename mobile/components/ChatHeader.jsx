// MSGLIST.1 — the top of an open chat: who it is, who has it, and the buttons
// Snooze, Done and More. `chatHeaderOptions` goes into the screen's options.
import { ActivityIndicator, Pressable, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { handledLine } from 'shared/inbox-row-text'
import { Text } from './ui/Text'
import Avatar from './ui/Avatar'
import BackHeaderLeft from './BackHeaderLeft'
import { colors } from '../lib/colors'

function HeaderButton({ icon, label, busy = false, onPress }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={busy}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: busy, busy }}
      className="h-[44px] w-[40px] items-center justify-center"
    >
      {busy ? <ActivityIndicator size="small" color={colors.accent} /> : <Ionicons name={icon} size={25} color={colors.accent} />}
    </Pressable>
  )
}

export function chatHeaderOptions({ conv, name, resolving, onSnooze, onDone, onMore }) {
  return {
    title: name,
    headerLeft: () => <BackHeaderLeft label="Back to Messages" fallbackHref="/(tabs)/whatsapp" iconOnly />,
    headerTitle: () => (
      <View className="flex-1 flex-row items-center gap-2.5">
        <Avatar name={name} size={38} />
        <View className="flex-1">
          <Text className="text-row font-semibold text-un1t-text" numberOfLines={1} accessibilityRole="header">{name}</Text>
          {conv ? <Text className="text-[14px] text-un1t-subtle" numberOfLines={1}>{handledLine(conv)}</Text> : null}
        </View>
      </View>
    ),
    headerRight: conv
      ? () => (
          <View className="-mr-2 -ml-2 flex-row items-center">
            {conv.resolved_at ? null : (
              <>
                <HeaderButton icon="time-outline" label="Snooze" onPress={onSnooze} />
                <HeaderButton icon="checkmark" label="Mark done" busy={resolving} onPress={onDone} />
              </>
            )}
            <HeaderButton icon="ellipsis-horizontal" label="More" onPress={onMore} />
          </View>
        )
      : undefined,
  }
}

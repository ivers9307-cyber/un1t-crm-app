// MSGLIST.1 — the foot of an open chat: how long is left to reply, the + menu,
// the message and Send. Once WhatsApp's 24 hours are over (`closedText`) only a
// template can be sent, so the box gives way to that one button.
import { useEffect, useState } from 'react'
import { ActivityIndicator, Keyboard, Platform, Pressable, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { CLOSED_CHAT_TITLE } from 'shared/inbox-row-text'
import { Text, TextInput } from './ui/Text'
import Button from './ui/Button'
import ChatMenu from './ChatMenu'
import { colors } from '../lib/colors'

function useKeyboardShown() {
  const [shown, setShown] = useState(false)
  useEffect(() => {
    // Android sends only the "did" pair.
    const when = Platform.OS === 'ios' ? 'Will' : 'Did'
    const subs = [
      Keyboard.addListener(`keyboard${when}Show`, () => setShown(true)),
      Keyboard.addListener(`keyboard${when}Hide`, () => setShown(false)),
    ]
    return () => subs.forEach((s) => s.remove())
  }, [])
  return shown
}

/**
 * @param {object} props
 * @param {string} props.text
 * @param {(t: string) => void} props.onChangeText
 * @param {() => void} props.onSend
 * @param {boolean} props.sending
 * @param {string|null} props.firstName
 * @param {string|null} [props.timeLeft]    "22h left to reply"
 * @param {object[]} [props.extras]         the + menu's items (see ChatMenu)
 * @param {string|null} [props.closedText]  set when only a template can be sent
 * @param {() => void} [props.onTemplate]
 */
export default function ChatComposer({ text, onChangeText, onSend, sending, firstName, timeLeft = null, extras = [], closedText = null, onTemplate }) {
  const insets = useSafeAreaInsets()
  const [menuOpen, setMenuOpen] = useState(false)
  // The home indicator's space is under the keyboard while that is up.
  const keyboard = useKeyboardShown()
  const foot = { paddingBottom: keyboard ? 10 : Math.max(insets.bottom, 10) }

  if (closedText) {
    return (
      <View className="border-t border-un1t-border bg-un1t-bg px-4 pt-4" style={foot}>
        <Text className="text-row font-semibold text-un1t-text" accessibilityRole="header">{CLOSED_CHAT_TITLE}</Text>
        <Text className="mb-3.5 mt-1 text-[15px] text-un1t-subtle">{closedText}</Text>
        <Button label="Choose a template" loading={sending} onPress={onTemplate} />
      </View>
    )
  }

  const canSend = !!text.trim() && !sending
  return (
    <View className="border-t border-un1t-border bg-un1t-bg px-3 pt-2.5" style={foot}>
      {timeLeft ? <Text className="mb-2 ml-1 text-[14px] font-semibold text-tone-apricot-ink">{timeLeft}</Text> : null}
      <View className="flex-row items-end gap-2">
        {extras.length ? (
          <Pressable
            onPress={() => setMenuOpen(true)}
            accessibilityRole="button"
            accessibilityLabel="Add to the message"
            className="h-[46px] w-[46px] items-center justify-center rounded-full bg-un1t-control active:bg-un1t-control-hover"
          >
            {extras.some((e) => e.busy)
              ? <ActivityIndicator size="small" color={colors.accent} />
              : <Ionicons name="add" size={26} color={colors.accent} />}
          </Pressable>
        ) : null}
        <TextInput
          value={text}
          onChangeText={onChangeText}
          multiline
          placeholder={firstName ? `Message ${firstName}` : 'Message'}
          placeholderTextColor={colors.subtle}
          accessibilityLabel="Message"
          className="max-h-32 min-h-[46px] flex-1 rounded-[23px] border border-un1t-subtle bg-un1t-bg px-4 pb-2.5 pt-3.5 text-[16px] text-un1t-text"
          textAlignVertical="top"
        />
        <Pressable
          onPress={onSend}
          disabled={!canSend}
          accessibilityRole="button"
          accessibilityLabel="Send message"
          accessibilityState={{ disabled: !canSend, busy: sending }}
          className={`h-[46px] w-[46px] items-center justify-center rounded-full ${canSend ? 'bg-un1t-accent' : 'bg-un1t-control'}`}
        >
          {sending
            ? <ActivityIndicator color={colors.disabledText} />
            : <Ionicons name="arrow-up" size={22} color={canSend ? colors.semantic.white : colors.disabledText} />}
        </Pressable>
      </View>
      <ChatMenu open={menuOpen} onClose={() => setMenuOpen(false)} title="Send something else" items={extras} />
    </View>
  )
}

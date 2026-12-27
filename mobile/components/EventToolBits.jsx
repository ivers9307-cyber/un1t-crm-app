// W19 — the small pieces the phone's event entry screens share (the entries
// list and the solo entrants list): the answer banner, a status chip and the
// confirm step. Presentation only: every word comes from
// mobile/lib/event-entries.js.
//
// A tone is a colour AND an icon, and the words say it too: never colour alone.
// Every control is at least 44pt tall.
import { View, Pressable, ActivityIndicator } from 'react-native'
import { Text } from './ui/Text'
import { Ionicons } from '@expo/vector-icons'
import { colors } from '../lib/colors'

const NOTICE = {
  ok: { box: 'bg-tone-mint border-tone-mint', text: 'text-tone-mint-ink', icon: 'checkmark-circle', color: colors.accent },
  warn: { box: 'bg-tone-apricot border-tone-apricot', text: 'text-tone-apricot-ink', icon: 'alert-circle', color: colors.tone.apricot.ink },
  bad: { box: 'bg-tone-rose border-tone-rose', text: 'text-tone-rose-ink', icon: 'close-circle', color: colors.danger },
}
const CHIP = {
  ok: { bg: 'bg-tone-mint', text: 'text-tone-mint-ink' },
  warn: { bg: 'bg-tone-apricot', text: 'text-tone-apricot-ink' },
  bad: { bg: 'bg-tone-rose', text: 'text-tone-rose-ink' },
  plain: { bg: 'bg-tone-neutral', text: 'text-un1t-subtle' },
}

/** The last action's answer: `{ tone, title, detail }` from an …Outcome function. */
export function Notice({ notice, onDismiss }) {
  if (!notice) return null
  const look = NOTICE[notice.tone] || NOTICE.bad
  return (
    <View accessibilityRole="alert" accessibilityLiveRegion="polite" className={`mx-4 mt-3 pl-3 rounded-xl border flex-row items-center ${look.box}`}>
      <Ionicons name={look.icon} size={22} color={look.color} />
      <View className="flex-1 ml-2 py-2">
        <Text className={`text-sm font-semibold ${look.text}`}>{notice.title}</Text>
        {notice.detail ? <Text className={`text-[13px] mt-0.5 ${look.text}`}>{notice.detail}</Text> : null}
      </View>
      {onDismiss ? (
        <Pressable onPress={onDismiss} accessibilityRole="button" accessibilityLabel="Dismiss" className="w-11 min-h-[44px] items-center justify-center active:opacity-60">
          <Ionicons name="close" size={18} color={look.color} />
        </Pressable>
      ) : null}
    </View>
  )
}

export function Chip({ label, tone }) {
  const c = CHIP[tone] || CHIP.plain
  return (
    <View className={`px-2 py-0.5 rounded-full ml-2 ${c.bg}`}>
      <Text className={`text-[13px] ${c.text}`}>{label}</Text>
    </View>
  )
}

/**
 * The confirm step: what will happen, in lines, then the two choices. `confirm`
 * is `{ title, lines, confirmLabel, backLabel, destructive }` from a …Confirm
 * function. `children` sits between the lines and the buttons (the move's
 * email tick box).
 */
export function ConfirmBlock({ confirm, busy = false, onConfirm, onBack, children = null }) {
  if (!confirm) return null
  const lines = Array.isArray(confirm.lines) ? confirm.lines : []
  return (
    <View className="bg-white border border-un1t-border rounded-2xl p-4">
      <Text className="text-base font-semibold text-un1t-text" accessibilityRole="header">{confirm.title}</Text>
      {lines.map((line, i) => (
        <Text key={`${i}:${line}`} className="text-sm text-un1t-text mt-2">{line}</Text>
      ))}
      {children}
      <Pressable
        onPress={onConfirm}
        disabled={busy}
        accessibilityRole="button"
        accessibilityState={{ disabled: busy, busy }}
        className={`mt-4 min-h-[48px] rounded-xl items-center justify-center flex-row ${confirm.destructive ? 'bg-un1t-danger' : 'bg-un1t-accent'} ${busy ? 'opacity-50' : 'active:opacity-80'}`}
      >
        {busy ? <ActivityIndicator color={colors.bg} /> : <Text className="text-base font-semibold text-white">{confirm.confirmLabel}</Text>}
      </Pressable>
      <Pressable
        onPress={onBack}
        disabled={busy}
        accessibilityRole="button"
        accessibilityState={{ disabled: busy }}
        className={`mt-2 min-h-[48px] rounded-xl items-center justify-center border border-un1t-border ${busy ? 'opacity-50' : 'active:opacity-60'}`}
      >
        <Text className="text-base text-un1t-text">{confirm.backLabel}</Text>
      </Pressable>
    </View>
  )
}

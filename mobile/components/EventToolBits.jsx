// W19 — the small pieces the phone's event entry screens share (the entries
// list and the solo entrants list): the answer banner, a status chip and the
// confirm step. Presentation only: every word comes from
// mobile/lib/event-entries.js.
//
// A tone is a colour AND an icon, and the words say it too: never colour alone.
// Every control is at least 44pt tall.
import { View, Pressable } from 'react-native'
import { Text } from './ui/Text'
import Button from './ui/Button'
import Tag from './ui/Tag'
import { Ionicons } from '@expo/vector-icons'
import { colors } from '../lib/colors'

const NOTICE = {
  ok: { box: 'bg-tone-mint', text: 'text-tone-mint-ink', icon: 'checkmark-circle', color: colors.tone.mint.ink },
  warn: { box: 'bg-tone-apricot', text: 'text-tone-apricot-ink', icon: 'alert-circle', color: colors.tone.apricot.ink },
  bad: { box: 'bg-tone-rose', text: 'text-tone-rose-ink', icon: 'close-circle', color: colors.tone.rose.ink },
}
const CHIP = { ok: 'mint', warn: 'apricot', bad: 'rose' }

/** The last action's answer: `{ tone, title, detail }` from an …Outcome function. */
export function Notice({ notice, onDismiss }) {
  if (!notice) return null
  const look = NOTICE[notice.tone] || NOTICE.bad
  return (
    <View accessibilityRole="alert" accessibilityLiveRegion="polite" className={`mx-4 mt-3 pl-4 rounded-2xl flex-row items-center ${look.box}`}>
      <Ionicons name={look.icon} size={22} color={look.color} />
      <View className="flex-1 ml-2 py-3">
        <Text className={`text-row font-semibold ${look.text}`}>{notice.title}</Text>
        {notice.detail ? <Text className={`text-[15px] mt-0.5 ${look.text}`}>{notice.detail}</Text> : null}
      </View>
      {onDismiss ? (
        <Pressable onPress={onDismiss} accessibilityRole="button" accessibilityLabel="Dismiss" className="w-[48px] min-h-[48px] items-center justify-center active:opacity-60">
          <Ionicons name="close" size={20} color={look.color} />
        </Pressable>
      ) : null}
    </View>
  )
}

export function Chip({ label, tone }) {
  return <Tag tone={CHIP[tone] || 'neutral'} className="self-center">{label}</Tag>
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
    <View className="bg-un1t-surface rounded-2xl p-4">
      <Text className="text-section font-semibold text-un1t-text" accessibilityRole="header">{confirm.title}</Text>
      {lines.map((line, i) => (
        <Text key={`${i}:${line}`} className="text-row text-un1t-text mt-2">{line}</Text>
      ))}
      {children}
      <Button
        label={confirm.confirmLabel}
        variant={confirm.destructive ? 'danger' : 'primary'}
        size="lg"
        onPress={onConfirm}
        disabled={busy}
        loading={busy}
        className="mt-4"
      />
      <Button
        label={confirm.backLabel}
        variant="secondary"
        size="lg"
        onPress={onBack}
        disabled={busy}
        className="mt-2"
        style={busy ? undefined : { backgroundColor: colors.bg }}
      />
    </View>
  )
}

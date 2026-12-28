// CC-M.1 — compact mobile mirror of the web SendKudosCard (COACH KUDOS).
// A coach sends a short congratulatory note (+ optional emoji) the member
// reads in the champ app. Write-only surface: a successful send flashes a
// confirmation and clears the form; there is no staff-side kudos list.
//
// POSTs /api/contacts/[id]/kudos via api() (sendContactKudos). The route
// is gated on `consultations` at the contact's location server-side; the
// contact screen shows this card only when the drawer bundle's per-contact
// `permissions.kudos` flag is true (ROLEUI.1b), the same decision.
import { useState } from 'react'
import { View, Pressable } from 'react-native'
import { Text, TextInput } from './ui/Text'
import { Button, SectionTitle } from './ui'
import { colors } from '../lib/colors'
import { sendContactKudos } from '../lib/contacts-api'

const MAX = 500

// Same on-brand quick-pick as the web card. Tapping toggles selection.
const EMOJI_CHOICES = ['💪', '🔥', '👏', '⭐', '🙌']

export default function SendKudosCard({ contactId }) {
  const [message, setMessage] = useState('')
  const [emoji, setEmoji] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [sent, setSent] = useState(false)

  const trimmed = message.trim()
  const canSend = trimmed.length > 0 && message.length <= MAX && !busy

  async function submit() {
    if (!canSend) return
    setBusy(true)
    setError(null)
    setSent(false)
    const res = await sendContactKudos(contactId, { message: trimmed, emoji })
    setBusy(false)
    if (!res?.success) {
      setError(res?.error || 'Could not send kudos')
      return
    }
    setMessage('')
    setEmoji('')
    setSent(true)
  }

  return (
    <View>
      <SectionTitle className="mt-6 mb-1">Send kudos</SectionTitle>
      <View>
        <Text className="mb-2 text-[15px] text-un1t-subtle">
          A short note of encouragement your member sees in their app.
        </Text>
        <TextInput
          value={message}
          onChangeText={(v) => { setMessage(v); setSent(false) }}
          multiline
          maxLength={MAX}
          placeholder="Great work today, you smashed that session!"
          placeholderTextColor={colors.muted}
          className="min-h-[80px] rounded-[10px] border border-un1t-border bg-un1t-bg px-3 py-3 text-base text-un1t-text"
          textAlignVertical="top"
          accessibilityLabel="Kudos message"
        />
        <View className="mt-2 flex-row flex-wrap items-center justify-between gap-2">
          <View className="flex-row items-center gap-1">
            {EMOJI_CHOICES.map((e) => {
              const active = emoji === e
              return (
                <Pressable
                  key={e}
                  onPress={() => { setEmoji(active ? '' : e); setSent(false) }}
                  accessibilityRole="button"
                  accessibilityLabel={`Kudos emoji ${e}`}
                  accessibilityState={{ selected: active }}
                  className={`h-[44px] w-[44px] items-center justify-center rounded-[10px] border-2 ${active ? 'border-un1t-accent bg-un1t-selected' : 'border-un1t-bg'}`}
                >
                  <Text className="text-xl">{e}</Text>
                </Pressable>
              )
            })}
          </View>
          <Text className="text-[13px] text-un1t-subtle">{message.length}/{MAX}</Text>
        </View>
        <View className="mt-3">
          <Button label="Send kudos" onPress={submit} loading={busy} disabled={!canSend} />
        </View>
        {sent && !error && <Text className="mt-2 text-[15px] text-tone-mint-ink">Kudos sent.</Text>}
        {!!error && <Text className="mt-2 text-[15px] text-tone-rose-ink">{error}</Text>}
      </View>
    </View>
  )
}

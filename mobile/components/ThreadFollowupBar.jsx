// INBOXFOLLOW.4 — an open chat's snooze: the sheet the header's Snooze button
// opens, and a strip under the header while the chat is snoozed ("Snoozed until
// … · Unsnooze") or has just come back ("Snooze ended · Dismiss").
//
// Every rule and word is shared with the web (shared/inbox-queues,
// shared/inbox-row-text, shared/inbox-snooze) or pure and tested
// (lib/inbox-followup.js); this file only draws it. Times are the studio's
// (`zone`), never the phone's. The screen passes `snooze(body)` (its channel's
// route) and `onChanged()` (refetch the thread).

import { useRef, useState } from 'react'
import { View, Pressable, ActivityIndicator } from 'react-native'
import { Text, TextInput } from './ui/Text'
import { Ionicons } from '@expo/vector-icons'
import { Button, Modal } from './ui'
import { snoozePresets, SNOOZE_NOTE_MAX } from 'shared/inbox-snooze'
import { snoozeUntilLabel } from 'shared/inbox-row-text'
import { snoozeStripMode, snoozeBody, snoozeOutcome } from '../lib/inbox-followup'
import { colors } from '../lib/colors'

export default function ThreadFollowupBar({ conv, zone, snooze, onChanged, open, onClose }) {
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  // The press guard: state is read from a stale closure, so two presses in one
  // frame would both pass a `busy` check. A ref is set before the await.
  const inFlight = useRef(false)
  const mode = snoozeStripMode(conv)
  if (!conv) return null

  // One request: a snooze (until = an ISO instant) or a clear (until = null).
  async function send(until) {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError(null)
    let res
    try {
      res = await snooze(snoozeBody({ until, note, seenLastMessageAt: conv.last_message_at ?? null }))
    } finally {
      inFlight.current = false
      setBusy(false)
    }
    const outcome = snoozeOutcome(res)
    if (outcome.ok) {
      onClose()
      setNote('')
      onChanged?.()
      return
    }
    setError(outcome.message)
    // A 409: a newer message arrived. Show the route's words and reload, so the
    // next try carries the fresh last_message_at.
    if (outcome.refetch) onChanged?.()
  }

  const presets = open ? snoozePresets(Date.now(), zone) : []
  const noteText = conv.snooze_note ? ` · ${conv.snooze_note}` : ''

  return (
    <View className={mode !== 'none' || (!open && error) ? 'bg-un1t-surface px-4' : ''}>
      {mode === 'snoozed' && (
        <View className="min-h-[44px] flex-row items-center">
          <Ionicons name="time-outline" size={16} color={colors.subtle} />
          <Text className="text-[13px] text-un1t-subtle flex-1 ml-1.5 mr-3">
            {`Snoozed until ${snoozeUntilLabel(conv.snoozed_until, zone)}${noteText}`}
          </Text>
          <Pressable onPress={() => send(null)} disabled={busy} accessibilityRole="button" accessibilityLabel="Unsnooze" className="min-h-[44px] justify-center">
            {busy ? <ActivityIndicator size="small" color={colors.accent} /> : <Text className="text-[15px] text-un1t-accent-hover font-semibold">Unsnooze</Text>}
          </Pressable>
        </View>
      )}

      {mode === 'ended' && (
        <View className="min-h-[44px] flex-row items-center">
          <Ionicons name="alarm-outline" size={16} color={colors.tone.apricot.ink} />
          <Text className="text-[13px] text-tone-apricot-ink flex-1 ml-1.5 mr-3">{`Snooze ended${noteText}`}</Text>
          <Pressable onPress={() => send(null)} disabled={busy} accessibilityRole="button" accessibilityLabel="Dismiss" className="min-h-[44px] justify-center">
            {busy ? <ActivityIndicator size="small" color={colors.accent} /> : <Text className="text-[15px] text-un1t-accent-hover font-semibold">Dismiss</Text>}
          </Pressable>
        </View>
      )}

      {!open && error && <Text className="text-[13px] text-un1t-danger pb-2">{error}</Text>}

      <Modal open={open} onClose={() => { setError(null); onClose() }} title="Snooze this conversation">
        <Text className="mb-1 text-[15px] font-medium text-un1t-text">Note (optional)</Text>
        <TextInput
          value={note}
          onChangeText={setNote}
          maxLength={SNOOZE_NOTE_MAX}
          accessibilityLabel="Note (optional)"
          placeholder="e.g. waiting on the quote"
          placeholderTextColor={colors.subtle}
          className="min-h-[46px] bg-un1t-bg border border-un1t-border rounded-[10px] px-3 py-2 text-[16px] text-un1t-text mb-3"
        />
        {presets.map(p => (
          <Button
            key={p.key}
            label={p.label}
            variant="secondary"
            disabled={busy}
            onPress={() => send(p.untilIso)}
            className="mb-2"
          />
        ))}
        {error && <Text className="text-[13px] text-un1t-danger mt-1">{error}</Text>}
      </Modal>
    </View>
  )
}

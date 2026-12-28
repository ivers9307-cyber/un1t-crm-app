// COVERLOOP.2 — the confirm step before a swap request is sent (targeted at
// one coach, or posted to the open pool), with the optional reason the API has
// always accepted and the phone never collected.
//
// A sheet, not an Alert: Alert.prompt is iOS-only and the reason needs a text
// field on Android too. Thin on purpose. Every word it shows comes from
// swapConfirmCopy (mobile/lib/swap-cards.js), which is where the tests are:
// there is no React Native component test runner in this repo. The caller
// normalises the reason with swapReasonForPost before POSTing it.
import { useState, useEffect } from 'react'
import {
  View, Pressable, Modal, KeyboardAvoidingView, Platform,
} from 'react-native'
import { Text, TextInput } from '../ui/Text'
import Button from '../ui/Button'
import SheetHeader from './SheetHeader'
import { SWAP_REASON_MAX } from '../../lib/swap-cards'
import { colors } from '../../lib/colors'

export default function SwapConfirmSheet({ visible, copy, sending, onConfirm, onClose }) {
  const [reason, setReason] = useState('')

  // A freshly opened sheet never inherits the last request's reason. Cleared
  // when the sheet CLOSES as well as when it opens: clearing only on open
  // painted one frame of the previous text before the effect ran. A failed
  // send leaves `visible` true, so the typed reason survives a retry.
  useEffect(() => { setReason('') }, [visible])

  if (!visible || !copy) return null
  return (
    <Modal visible animationType="slide" transparent onRequestClose={sending ? undefined : onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        className="flex-1 justify-end bg-black/50"
      >
        <Pressable className="flex-1" onPress={sending ? undefined : onClose} accessibilityRole="button" accessibilityLabel="Close" />
        <View className="bg-un1t-bg rounded-t-[22px] px-5 pt-3 pb-8">
          <SheetHeader title={copy.title} onClose={onClose} disabled={sending} />

          <Text className="text-base text-un1t-text mb-4">{copy.message}</Text>

          <Text className="text-[15px] font-medium text-un1t-text mb-1">Reason (optional)</Text>
          <TextInput
            value={reason}
            onChangeText={setReason}
            placeholder="e.g. physio appointment"
            placeholderTextColor={colors.subtle}
            maxLength={SWAP_REASON_MAX}
            multiline
            editable={!sending}
            accessibilityLabel="Reason, optional"
            className="bg-un1t-bg border border-un1t-border rounded-[10px] px-3 py-3 text-base text-un1t-text"
            style={{ minHeight: 72, textAlignVertical: 'top' }}
          />
          <Text className="text-[13px] text-un1t-subtle mt-1 mb-4">{copy.reasonHint}</Text>

          <Button size="lg" label={sending ? 'Sending…' : copy.cta} onPress={() => onConfirm(reason)} loading={sending} />
          <Button variant="secondary" size="lg" label="Back" onPress={onClose} disabled={sending} className="mt-2" />
        </View>
      </KeyboardAvoidingView>
    </Modal>
  )
}

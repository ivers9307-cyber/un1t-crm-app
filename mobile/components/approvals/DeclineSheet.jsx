// Reason sheet for declining an approval. `requireReason` (expenses + invoices)
// disables Confirm until non-empty; optional for time-off/swaps.
// APPROVALSQ.2 — `mode="clear"`: close a Mia request WITHOUT messaging the
// customer. Same sheet, its own title, helper, optional booking warning
// (`warn`) and confirm label. Default mode renders exactly as before.
import { useState, useEffect } from 'react'
import { View, Pressable, Modal, KeyboardAvoidingView, Platform } from 'react-native'
import { Text, TextInput } from '../ui/Text'
import Button from '../ui/Button'
import { Ionicons } from '@expo/vector-icons'
import { CLEAR_WARNING } from '../../lib/approval-clear'
import { colors } from '../../lib/colors'

export default function DeclineSheet({ visible, requireReason, onConfirm, onClose, mode, warn }) {
  const clear = mode === 'clear'
  const [reason, setReason] = useState('')
  useEffect(() => { if (visible) setReason('') }, [visible])
  const canConfirm = clear || !requireReason || reason.trim().length > 0
  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} className="flex-1 justify-end bg-black/50">
        <Pressable className="flex-1" onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" />
        <View className="bg-un1t-bg rounded-t-[22px] px-5 pt-3 pb-8">
          <View className="flex-row items-center justify-between mb-1">
            <Text className="flex-1 text-section font-semibold text-un1t-text" accessibilityRole="header">{clear ? "Clear, don't notify" : 'Decline'}</Text>
            <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" className="w-[44px] h-[44px] -mr-2 items-center justify-center"><Ionicons name="close" size={24} color={colors.subtle} /></Pressable>
          </View>
          <Text className="text-[15px] text-un1t-subtle mb-2">
            {clear ? 'Closes this request. The customer is sent nothing.' : requireReason ? 'A reason is required and is sent to the submitter.' : 'Add an optional note for the submitter.'}
          </Text>
          {clear && warn ? (
            <Text className="text-[15px] font-medium text-tone-apricot-ink mb-2">{CLEAR_WARNING}</Text>
          ) : null}
          <TextInput
            value={reason}
            onChangeText={setReason}
            accessibilityLabel={clear ? 'Note (optional)' : 'Reason'}
            placeholder={clear ? 'Note (optional)…' : 'Reason…'}
            placeholderTextColor={colors.subtle}
            multiline
            textAlignVertical="top"
            maxLength={1000}
            style={{ minHeight: 80 }}
            className="bg-un1t-bg border border-un1t-border rounded-[10px] px-3 py-3 text-row text-un1t-text mb-4"
          />
          <Button
            size="lg"
            variant={clear ? 'primary' : 'danger'}
            label={clear ? "Clear, don't notify" : 'Confirm decline'}
            onPress={() => onConfirm(reason.trim())}
            disabled={!canConfirm}
          />
        </View>
      </KeyboardAvoidingView>
    </Modal>
  )
}

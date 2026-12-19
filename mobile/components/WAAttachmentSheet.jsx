// MOBILE-INBOX.1 — send a photo or a PDF from the phone's WhatsApp thread, the
// counterpart of the web's src/components/inbox/WAAttachmentComposer.jsx.
//
// Opened from the composer's paperclip, which the thread screen shows only
// while the 24-hour window is open (a file is a session message; outside the
// window only a template can go). The server refuses a send after it closes.
//
// Two steps in one sheet: choose (Take photo, Choose photo, Choose PDF), then
// a preview with an optional caption and Send. Picking never sends.
//
// HEIC. An iPhone's camera roll is HEIC by default and WhatsApp takes only
// JPEG or PNG. The pickers are asked for `quality: 0.7`, the option every
// other photo screen in the app passes, which makes expo-image-picker hand
// back a re-encoded JPEG (a PNG stays a PNG). A file that still arrives as
// anything else is refused here, in the server's words, before any upload.
//
// The sheet is drawn inside the screen (where the template and card-set sheets
// are drawn), not in a native Modal, so the screen's KeyboardAvoidingView lifts
// the caption above the keyboard. Every rule and word is in
// ../lib/wa-attachment-rules.js and ../lib/whatsapp-api.js (tested); this file
// only draws.

import { useRef, useState } from 'react'
import { View, Text, TextInput, Pressable, Image, ActivityIndicator, Alert, ScrollView } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import * as DocumentPicker from 'expo-document-picker'
import * as ImagePicker from 'expo-image-picker'
import { createInFlightGuard } from '../lib/in-flight-guard'
import { sendAttachment, resolveWaAttachmentMime, WA_ATTACH_TEXT } from '../lib/whatsapp-api'
import {
  WA_ATTACHMENT_HINT, WA_CAPTION_MAX, judgePickedWaAttachment,
  pickedPhoto, pickedPdf, attachmentSizeLabel, attachmentSendLabel,
} from '../lib/wa-attachment-rules'

/**
 * @param {object} props
 * @param {string} props.conversationId
 * @param {string} [props.locationId]      the conversation's studio (threadLocationId)
 * @param {() => void} props.onClose
 * @param {(res: object) => void} props.onSent         the send route's success envelope (may carry `warnings`)
 * @param {(res: object) => void} props.onUnconfirmed  no answer came back: the file may have been sent
 * @param {() => void} [props.onWindowClosed]          the server said the 24-hour window has closed
 */
export default function WAAttachmentSheet({ conversationId, locationId, onClose, onSent, onUnconfirmed, onWindowClosed }) {
  const [file, setFile] = useState(null) // { uri, name, mimeType, size, kind }
  const [caption, setCaption] = useState('')
  const [stage, setStage] = useState('idle') // idle | preparing | uploading | sending
  const [error, setError] = useState(null)
  // A ref, not state: a second tap can land before the re-render that disables
  // the button, and a file sent to a customer cannot be unsent.
  const guard = useRef(createInFlightGuard())
  const busy = stage !== 'idle'

  function accept(picked) {
    const judged = judgePickedWaAttachment({
      mime: resolveWaAttachmentMime(picked.name, picked.mimeType),
      size: picked.size,
    })
    if (!judged.ok) {
      setFile(null)
      setError(judged.error)
      return
    }
    setFile({ ...picked, mimeType: judged.contentType, kind: judged.kind })
  }

  async function takePhoto() {
    setError(null)
    try {
      const perm = await ImagePicker.requestCameraPermissionsAsync()
      if (!perm.granted) {
        Alert.alert('Camera permission', 'Allow camera access to send a photo.')
        return
      }
      const r = await ImagePicker.launchCameraAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        quality: 0.7,
        allowsEditing: false,
      })
      if (r.canceled || !r.assets?.[0]) return
      accept(pickedPhoto(r.assets[0]))
    } catch {
      setError('Could not open the camera. Try again.')
    }
  }

  async function choosePhoto() {
    setError(null)
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync()
      if (!perm.granted) {
        Alert.alert('Photos permission', 'Allow photo library access to send a photo.')
        return
      }
      const r = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        quality: 0.7,
        allowsEditing: false,
        selectionLimit: 1,
      })
      if (r.canceled || !r.assets?.[0]) return
      accept(pickedPhoto(r.assets[0]))
    } catch {
      setError('Could not open your photos. Try again.')
    }
  }

  async function choosePdf() {
    setError(null)
    try {
      const r = await DocumentPicker.getDocumentAsync({
        type: 'application/pdf',
        multiple: false,
        copyToCacheDirectory: true,
      })
      if (r.canceled || !r.assets?.[0]) return
      accept(pickedPdf(r.assets[0]))
    } catch {
      setError('Could not open your files. Try again.')
    }
  }

  function send() {
    guard.current.run(async () => {
      if (!file) return
      setError(null)
      let res
      try {
        res = await sendAttachment(conversationId, { file, caption, onStage: setStage }, locationId)
      } finally {
        setStage('idle')
      }
      if (res?.success) { onSent?.(res); return }
      // No answer came back: it may be with the customer. The screen closes
      // the sheet, says so and reloads the thread.
      if (res?.unconfirmed) { onUnconfirmed?.(res); return }
      setError(res?.error || WA_ATTACH_TEXT.refused)
      if (res?.window_expired) onWindowClosed?.()
    })
  }

  function close() {
    if (busy) return
    onClose?.()
  }

  const isPdf = file?.kind === 'document'
  const sizeText = attachmentSizeLabel(file?.size)

  return (
    <View className="absolute inset-0 justify-end">
      {/* The backdrop is a sibling of the panel, not its parent: a pressable
          parent is one element to VoiceOver and would hide every button in
          the sheet. */}
      <Pressable
        className="absolute inset-0 bg-black/40"
        onPress={close}
        disabled={busy}
        accessibilityRole="button"
        accessibilityLabel="Dismiss"
      />
      <View className="bg-un1t-bg border-t border-un1t-border rounded-t-3xl w-full max-h-[75%] p-4">
        <View className="flex-row items-center justify-between mb-1">
          <View className="flex-row items-center">
            <Ionicons name="attach" size={18} color="#111827" />
            <Text className="text-base font-semibold text-un1t-text ml-1">Send a photo or PDF</Text>
          </View>
          <Pressable
            onPress={close}
            disabled={busy}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Close"
            className={busy ? 'opacity-40' : ''}
          >
            <Ionicons name="close" size={22} color="#111827" />
          </Pressable>
        </View>
        <Text className="text-xs text-un1t-subtle mb-3">{WA_ATTACHMENT_HINT}</Text>

        <ScrollView keyboardShouldPersistTaps="handled">
          {file ? (
            <>
              <View className="bg-un1t-surface border border-un1t-border rounded-xl p-3 mb-3 flex-row items-center">
                {isPdf ? (
                  <View className="w-16 h-16 rounded-lg bg-un1t-bg border border-un1t-border items-center justify-center">
                    <Ionicons name="document-text-outline" size={28} color="#111827" />
                  </View>
                ) : (
                  <Image
                    source={{ uri: file.uri }}
                    style={{ width: 64, height: 64, borderRadius: 8 }}
                    resizeMode="cover"
                    accessibilityLabel="The photo to send"
                  />
                )}
                <View className="flex-1 ml-3">
                  <Text className="text-sm font-semibold text-un1t-text" numberOfLines={1}>
                    {isPdf ? file.name : 'Photo'}
                  </Text>
                  <Text className="text-xs text-un1t-subtle mt-0.5">
                    {[isPdf ? 'PDF' : null, sizeText].filter(Boolean).join(' · ') || 'Ready to send'}
                  </Text>
                </View>
                <Pressable
                  onPress={() => { setFile(null); setError(null) }}
                  disabled={busy}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel="Change file"
                  className={busy ? 'opacity-40' : 'active:opacity-60'}
                >
                  <Text className="text-xs text-blue-600 font-semibold">Change</Text>
                </Pressable>
              </View>

              <TextInput
                value={caption}
                onChangeText={v => setCaption(v.slice(0, WA_CAPTION_MAX))}
                maxLength={WA_CAPTION_MAX}
                multiline
                editable={!busy}
                placeholder="Add a caption (optional)"
                placeholderTextColor="#94A3B8"
                accessibilityLabel="Caption"
                className="bg-un1t-surface border border-un1t-border rounded-xl px-3 py-2.5 text-sm text-un1t-text max-h-24 mb-3"
                textAlignVertical="top"
              />
            </>
          ) : (
            <View className="flex-row gap-2 mb-3">
              <Choice icon="camera-outline" label="Take photo" onPress={takePhoto} />
              <Choice icon="image-outline" label="Choose photo" onPress={choosePhoto} />
              <Choice icon="document-text-outline" label="Choose PDF" onPress={choosePdf} />
            </View>
          )}

          {error && (
            <View className="bg-red-500/10 border border-red-500/30 rounded-xl p-3 mb-3 flex-row items-start">
              <Ionicons name="alert-circle" size={16} color="#DC2626" />
              <Text className="text-sm text-red-700 ml-2 flex-1" accessibilityRole="alert">{error}</Text>
            </View>
          )}

          {file && (
            <Pressable
              onPress={send}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel={isPdf ? 'Send PDF' : 'Send photo'}
              accessibilityState={{ disabled: busy, busy }}
              className={`py-3 rounded-xl items-center flex-row justify-center ${busy ? 'bg-un1t-border' : 'bg-blue-500'}`}
            >
              {busy && <ActivityIndicator size="small" color="#64748B" />}
              <Text className={`font-semibold text-sm ${busy ? 'text-un1t-subtle ml-2' : 'text-white'}`}>
                {attachmentSendLabel(stage)}
              </Text>
            </Pressable>
          )}
        </ScrollView>
      </View>
    </View>
  )
}

function Choice({ icon, label, onPress }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      className="flex-1 bg-un1t-surface border border-dashed border-un1t-border rounded-xl py-4 items-center active:opacity-70"
    >
      <Ionicons name={icon} size={22} color="#2563EB" />
      <Text className="text-xs font-semibold text-un1t-text mt-1.5">{label}</Text>
    </Pressable>
  )
}

// REPORT-ISSUE.1 — submit a new issue. Modal screen presented from
// the More tab. Description (required) + up to 3 photos (camera /
// library), then POST as multipart form data.
//
// Photo flow mirrors mobile/app/expenses/[id].jsx — same
// expo-image-picker calls + permission prompts. Difference: we
// stage multiple photos client-side and send all in one request,
// whereas expense items upload one receipt per line.

import { useState } from 'react'
import {
  View, Pressable, ScrollView,
  KeyboardAvoidingView, Platform, Alert, Image,
} from 'react-native'
import { Text, TextInput } from '../../../components/ui/Text'
import Button from '../../../components/ui/Button'
import Notice from '../../../components/ui/Notice'
import { useRouter } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import * as ImagePicker from 'expo-image-picker'
import { useAuth } from '../../../lib/auth-context'
import { submitIssue } from '../../../lib/issues-api'
import { colors } from '../../../lib/colors'

const MAX_PHOTOS = 3
const DESCRIPTION_HINT_AT = 1500   // hint, not a hard cap (cap is 4000 server-side)

export default function NewIssueScreen() {
  const router = useRouter()
  const { activeLocation } = useAuth()
  const [description, setDescription] = useState('')
  const [photos, setPhotos] = useState([])  // [{ uri, name, mimeType, size }]
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState(null)

  async function pickFromCamera() {
    if (photos.length >= MAX_PHOTOS) return
    const perm = await ImagePicker.requestCameraPermissionsAsync()
    if (!perm.granted) {
      Alert.alert('Camera permission', 'Allow camera access to attach a photo.')
      return
    }
    const r = await ImagePicker.launchCameraAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      quality: 0.7,
      allowsEditing: false,
    })
    if (r.canceled || !r.assets?.[0]) return
    addPhoto(r.assets[0])
  }

  async function pickFromLibrary() {
    if (photos.length >= MAX_PHOTOS) return
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync()
    if (!perm.granted) {
      Alert.alert('Photos permission', 'Allow photo library access to attach an image.')
      return
    }
    const r = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      quality: 0.7,
      allowsEditing: false,
      selectionLimit: Math.max(1, MAX_PHOTOS - photos.length),
    })
    if (r.canceled || !r.assets?.length) return
    for (const a of r.assets.slice(0, MAX_PHOTOS - photos.length)) {
      addPhoto(a)
    }
  }

  function addPhoto(asset) {
    setPhotos((prev) => [
      ...prev,
      {
        uri: asset.uri,
        name: asset.fileName || `photo-${prev.length + 1}.jpg`,
        mimeType: asset.mimeType || 'image/jpeg',
        size: asset.fileSize || 0,
      },
    ])
  }

  function removePhoto(idx) {
    setPhotos((prev) => prev.filter((_, i) => i !== idx))
  }

  // REPORT-ISSUE.3 — the spinner is cleared in a `finally`, always.
  // This screen used to await submitIssue() bare: when the submit rejected
  // (a photo upload that died on the device), setSubmitting(false) never
  // ran, `error` stayed null, and the button sat on "Sending…" forever with
  // nothing on screen to say why. submitIssue() now answers an envelope for
  // every failure it can see; the catch below covers the ones it cannot.
  async function onSubmit() {
    setError(null)
    if (description.trim().length === 0) {
      setError('A description is required.')
      return
    }
    setSubmitting(true)
    try {
      const r = await submitIssue({ description, photos, locationId: activeLocation?.id })
      if (!r || r.success === false) {
        setError(r?.error || 'Submit failed')
        return
      }
      if (!r.data?.id) {
        // Sent, but we have nothing to navigate to. Say so rather than
        // pushing the reporter at /issues/undefined.
        setError('Report sent, but the studio did not send it back. Check My reports before resending.')
        return
      }
      // Replace so back-button goes to the list, not back to the form.
      router.replace(`/issues/${r.data.id}`)
    } catch (err) {
      setError(`Could not send the report: ${err?.message || err}`)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      className="flex-1 bg-un1t-bg"
    >
      <ScrollView contentContainerClassName="px-4 pb-12">
        <Text className="text-[15px] text-un1t-subtle mb-5">
          The owners at {activeLocation?.name || 'this studio'} will be notified. You&apos;ll get an update when it&apos;s resolved.
        </Text>

        <Text className="text-[15px] font-medium text-un1t-text mb-1.5">
          What&apos;s the issue?
        </Text>
        <TextInput
          value={description}
          onChangeText={setDescription}
          accessibilityLabel="What is the issue?"
          placeholder="What's broken, dirty or unsafe? Where in the studio?"
          placeholderTextColor={colors.subtle}
          multiline
          textAlignVertical="top"
          className="min-h-[46px] rounded-[10px] border border-un1t-border bg-white px-3 py-2 text-base text-un1t-text"
          style={{ minHeight: 140 }}
        />
        {description.length > DESCRIPTION_HINT_AT && (
          <Text className="text-[13px] text-tone-apricot-ink mt-1">
            {description.length} of 4000 characters. Keep it short if you can.
          </Text>
        )}

        <View className="mt-6 mb-2 flex-row items-center justify-between">
          <Text className="text-[15px] font-medium text-un1t-text">
            Photos (optional)
          </Text>
          <Text className="text-[13px] text-un1t-subtle">
            {photos.length} of {MAX_PHOTOS}
          </Text>
        </View>

        {/* Photo thumbnails */}
        {photos.length > 0 && (
          <View className="flex-row flex-wrap gap-3 mb-3">
            {photos.map((p, i) => (
              <View key={i}>
                <Image source={{ uri: p.uri }} style={{ width: 96, height: 96, borderRadius: 12 }} accessibilityLabel={`Photo ${i + 1}`} />
                <Pressable
                  onPress={() => removePhoto(i)}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove photo ${i + 1}`}
                  className="absolute right-0 top-0 h-11 w-11 items-end p-1 active:opacity-70"
                >
                  <View className="h-7 w-7 items-center justify-center rounded-full bg-un1t-text">
                    <Ionicons name="close" size={18} color={colors.bg} />
                  </View>
                </Pressable>
              </View>
            ))}
          </View>
        )}

        {/* Picker buttons */}
        {photos.length < MAX_PHOTOS && (
          <View className="flex-row gap-2">
            <Button variant="secondary" label="Camera" accessibilityLabel="Take a photo" onPress={pickFromCamera} className="flex-1"
              icon={<Ionicons name="camera-outline" size={18} color={colors.text} />} />
            <Button variant="secondary" label="Photos" accessibilityLabel="Pick from your photos" onPress={pickFromLibrary} className="flex-1"
              icon={<Ionicons name="images-outline" size={18} color={colors.text} />} />
          </View>
        )}

        {error && <Notice tone="rose" className="mt-4">{error}</Notice>}

        <Button
          size="lg"
          label={submitting ? 'Sending…' : 'Send report'}
          onPress={onSubmit}
          disabled={submitting || description.trim().length === 0}
          loading={submitting}
          className="mt-6"
          icon={<Ionicons name="paper-plane-outline" size={18} color={submitting || description.trim().length === 0 ? colors.disabledText : colors.bg} />}
        />
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

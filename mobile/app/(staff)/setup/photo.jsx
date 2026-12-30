import { useRef, useState } from 'react'
import { Alert, Image, ScrollView, View } from 'react-native'
import { Redirect, useRouter } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import * as ImagePicker from 'expo-image-picker'
import { Button, Notice, Text } from '../../../components/ui'
import { useAuth } from '../../../lib/auth-context'
import { useSetup } from '../../../lib/setup-context'
import { sendMyPhoto } from '../../../lib/setup-api'
import { SETUP_HOME } from '../../../lib/setup'
import { useStepDone } from '../../../lib/use-step-done'
import { colors } from '../../../lib/colors'

const LEAD = {
  waiting: 'Your manager is checking it. You can still choose another.',
  again: 'We could not use the last one. Please take another.',
  ok: 'Your photo is accepted. A new one is checked again.',
}
const RULES = ['Just you, head and shoulders', 'Facing the camera, in good light', 'Nothing covering your face, and no filter']

export default function SetupPhoto() {
  const router = useRouter()
  const done = useStepDone()
  const { refresh } = useAuth()
  const { setup } = useSetup()
  const [picked, setPicked] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const opening = useRef(false) // two pickers at once lock the phone's picker
  if (!setup) return <Redirect href={SETUP_HOME} />

  async function pick(camera) {
    if (opening.current) return
    opening.current = true
    try {
      // The phone's own photo picker hands over one photo and needs no
      // permission, so we never ask to see all of them.
      if (camera && !(await ImagePicker.requestCameraPermissionsAsync()).granted) {
        Alert.alert('Camera is off', 'Allow the camera for this app in your phone’s settings, or choose a photo you already have.')
        return
      }
      // Quality below 1 also turns an iPhone's HEIC photo into a JPEG.
      const options = { mediaTypes: ['images'], quality: 0.6, allowsEditing: true, aspect: [1, 1] }
      const r = camera
        ? await ImagePicker.launchCameraAsync({ ...options, cameraType: ImagePicker.CameraType.front })
        : await ImagePicker.launchImageLibraryAsync(options)
      const a = r.canceled ? null : r.assets?.[0]
      if (a) { setPicked({ uri: a.uri, name: a.fileName || 'photo.jpg', mimeType: a.mimeType || 'image/jpeg' }); setError(null) }
    } catch {
      Alert.alert('That photo did not open', 'Try again, or choose another one.')
    } finally {
      opening.current = false
    }
  }
  async function save() {
    setBusy(true); setError(null)
    const res = await sendMyPhoto(picked)
    if (!res.success) { setError(res.error || 'The photo was not saved. Try again.'); setBusy(false); return }
    refresh().catch(() => {}) // their picture in the rest of the app
    await done('Your manager will check your photo.')
  }

  // A photo that was turned down is not one to carry on with.
  const standing = setup.photoState && setup.photoState !== 'again' ? setup.photoUrl : null
  const shown = picked?.uri || standing
  return (
    <ScrollView className="flex-1 bg-un1t-bg" contentContainerClassName="px-4 pb-16">
      <Text className="text-row text-un1t-subtle">{LEAD[setup.photoState] || (setup.hereBefore ? 'Your team sees it on the rota. Your manager checks that it is clear.' : 'Your studio doors can be turned on once your manager has checked it. Your team sees it on the rota.')}</Text>
      {setup.photoState !== 'ok' ? (
        <View className="mt-3 gap-1">
          {RULES.map((rule) => <Text key={rule} className="text-row text-un1t-text">{`•  ${rule}`}</Text>)}
        </View>
      ) : null}
      <View className="items-center py-6">
        {shown ? (
          <Image source={{ uri: shown }} accessibilityLabel={picked ? 'The photo you chose' : 'Your photo'} resizeMode="cover" className="h-48 w-48 rounded-full bg-un1t-surface" />
        ) : (
          <View className="h-48 w-48 items-center justify-center rounded-full bg-un1t-surface"><Ionicons name="person-outline" size={72} color={colors.subtle} /></View>
        )}
      </View>
      {error ? <Notice tone="rose" className="mb-3">{error}</Notice> : null}
      {picked ? <Button size="lg" className="mb-2" label="Use this photo" loading={busy} onPress={save} /> : null}
      <Button size="lg" className="mb-2" variant={shown ? 'secondary' : 'primary'} label={shown ? 'Take another' : 'Take a photo'} disabled={busy} onPress={() => pick(true)} />
      <Button size="lg" variant="secondary" label="Choose from your photos" disabled={busy} onPress={() => pick(false)} />
      {!shown ? <Button variant="ghost" className="mt-2" label="Do this later" onPress={() => router.dismissTo(setup.hereBefore ? '/(tabs)' : SETUP_HOME)} /> : null}
    </ScrollView>
  )
}

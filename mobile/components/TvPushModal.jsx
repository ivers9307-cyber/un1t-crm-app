// TV-MOBILE.B — push content to a TV from mobile.
//
// TVDATE.1 — image-first. Two modes (the Template tab is gone from the phone):
//   • Photo — pick from library or camera → upload via the signed-upload
//     routes → either push it Now (source_type='storage') or schedule it On a
//     date (it then shows all day on that date). The date comes from the
//     pure-JS MonthCalendar, from the studio's today to 366 days later.
//   • URL   — paste an image URL → push as source_type='url' (Now only).
//
// A dated image whose scheduling is refused (after the upload went through)
// keeps the modal open with the photo still picked, so another date can be
// tried without uploading again.

import { useState, useEffect } from 'react'
import {
  Modal, View, Pressable, ActivityIndicator, ScrollView,
  KeyboardAvoidingView, Platform, Image, Alert,
} from 'react-native'
import { Text, TextInput } from './ui/Text'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Ionicons } from '@expo/vector-icons'
import * as ImagePicker from 'expo-image-picker'
import { uploadTvImage, pushTvContent, scheduleTvImage, listTvSchedule } from '../lib/tv-api'
import { scheduleDateRange, whenChoicesFor, formatScheduleDate, datePickerState } from '../lib/tv-schedule'
import MonthCalendar from './MonthCalendar'
import { colors } from '../lib/colors'

const TABS = [
  { key: 'photo', icon: 'image-outline', label: 'Photo' },
  { key: 'url', icon: 'link-outline', label: 'URL' },
]

const WHEN_LABELS = { now: 'Now', date: 'On a date' }

export default function TvPushModal({ visible, tv, locationId, userId, onClose, onPushed }) {
  const insets = useSafeAreaInsets()
  const [mode, setMode] = useState('photo')
  const [when, setWhen] = useState('now')
  const [date, setDate] = useState(null) // 'YYYY-MM-DD' picked on the calendar
  const [today, setToday] = useState(null) // the studio's own date, from the schedule read
  const [readLoading, setReadLoading] = useState(false)
  const [readError, setReadError] = useState(null)
  const [readTick, setReadTick] = useState(0) // bumped by Try again
  const [label, setLabel] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const [photo, setPhoto] = useState(null) // { uri, name, mimeType }
  const [uploadedPath, setUploadedPath] = useState(null) // storage path once this photo is uploaded
  const [url, setUrl] = useState('')

  useEffect(() => {
    if (!visible) return
    setToday(null)
    setMode('photo'); setWhen('now'); setDate(null)
    setLabel(''); setError(null); setPhoto(null); setUploadedPath(null); setUrl('')
  }, [visible, tv?.id])

  useEffect(() => {
    if (!visible || !tv?.id) return
    let live = true
    setReadLoading(true); setReadError(null)
    // The studio's date (not the phone's) decides which days can be picked.
    listTvSchedule(tv.id).then((r) => {
      if (!live) return
      setReadLoading(false)
      if (r.success && r.data?.today) setToday(r.data.today)
      else setReadError(r.error || 'Could not load dates.')
    })
    return () => { live = false }
  }, [visible, tv?.id, readTick])

  const range = scheduleDateRange(today)
  const pickerState = datePickerState({ loading: readLoading, error: readError, today })
  const choices = whenChoicesFor(mode)
  const dated = mode === 'photo' && when === 'date'

  async function pickPhoto(fromCamera) {
    const permFn = fromCamera ? ImagePicker.requestCameraPermissionsAsync : ImagePicker.requestMediaLibraryPermissionsAsync
    const perm = await permFn()
    if (!perm.granted) { Alert.alert('Permission needed', 'Allow photo access to push an image.'); return }
    const launch = fromCamera ? ImagePicker.launchCameraAsync : ImagePicker.launchImageLibraryAsync
    const r = await launch({ mediaTypes: ImagePicker.MediaTypeOptions.Images, quality: 0.9 })
    if (r.canceled) return
    const a = r.assets?.[0]
    if (a) {
      setPhoto({ uri: a.uri, name: a.fileName || 'tv-image.jpg', mimeType: a.mimeType || 'image/jpeg' })
      setUploadedPath(null) // a different photo has not been uploaded yet
    }
  }

  async function submit() {
    if (busy || !tv?.id) return
    setBusy(true)
    setError(null)
    try {
      if (mode === 'url') {
        if (!url.trim()) { setError('Paste an image URL.'); setBusy(false); return }
        const r = await pushTvContent(tv.id, { source_type: 'url', source_ref: url.trim(), label: label.trim() || null }, userId)
        setBusy(false)
        if (!r.success) { setError(r.error || 'Push failed'); return }
        onPushed?.()
        return
      }

      if (!photo) { setError('Pick a photo first.'); setBusy(false); return }
      if (dated && !date) { setError('Pick a date.'); setBusy(false); return }

      // Upload once; a retry after a refused date reuses the stored image.
      let path = uploadedPath
      if (!path) {
        const up = await uploadTvImage(photo, locationId)
        if (!up.success) { setError(up.error || 'Upload failed'); setBusy(false); return }
        path = up.path
        setUploadedPath(path)
      }

      const r = dated
        ? await scheduleTvImage(tv.id, { show_on: date, source_ref: path, label: label.trim() || photo.name })
        : await pushTvContent(tv.id, { source_type: 'storage', source_ref: path, label: label.trim() || photo.name }, userId)
      setBusy(false)
      if (!r.success) { setError(r.error || (dated ? 'Could not schedule the image' : 'Push failed')); return }
      onPushed?.()
    } catch (e) {
      setBusy(false)
      setError(e.message || 'Push failed')
    }
  }

  const submitLabel = dated
    ? (date ? `Schedule for ${formatScheduleDate(date)}` : 'Schedule on a date')
    : 'Push to TV'

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View className="flex-1 bg-black/40 justify-end">
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <View className="bg-un1t-bg rounded-t-3xl max-h-[88%]">
            <View className="flex-row items-center justify-between px-4 pt-4 pb-1">
              <Text className="text-lg font-bold text-un1t-text" numberOfLines={1}>Push to {tv?.label || 'TV'}</Text>
              <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close"><Ionicons name="close" size={24} color={colors.text} /></Pressable>
            </View>

            {/* Tab strip */}
            <View className="flex-row px-4 pt-2 gap-2">
              {TABS.map((t) => (
                <Pressable
                  key={t.key}
                  onPress={() => { setMode(t.key); setError(null); if (t.key !== 'photo') setWhen('now') }}
                  accessibilityRole="button"
                  accessibilityLabel={`Push a ${t.label.toLowerCase()}`}
                  accessibilityState={{ selected: mode === t.key }}
                  className={`flex-1 flex-row items-center justify-center py-2 rounded-lg border ${mode === t.key ? 'bg-un1t-accent border-un1t-accent' : 'border-un1t-border'}`}
                >
                  <Ionicons name={t.icon} size={14} color={mode === t.key ? colors.bg : colors.subtle} />
                  <Text className={`text-[13px] ml-1.5 ${mode === t.key ? 'text-un1t-bg font-semibold' : 'text-un1t-subtle'}`}>{t.label}</Text>
                </Pressable>
              ))}
            </View>

            <ScrollView
              style={{ flexShrink: 1 }}
              contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 16 }}
              keyboardShouldPersistTaps="handled"
            >
              {mode === 'photo' && (
                <View className="gap-3">
                  {photo ? (
                    <Image source={{ uri: photo.uri }} resizeMode="cover" className="w-full h-44 rounded-xl bg-un1t-surface" />
                  ) : (
                    <View className="w-full h-44 rounded-xl bg-un1t-surface border border-un1t-border items-center justify-center">
                      <Ionicons name="image-outline" size={32} color={colors.subtle} />
                      <Text className="text-[13px] text-un1t-subtle mt-2">No photo picked</Text>
                    </View>
                  )}
                  <View className="flex-row gap-2">
                    <Pressable onPress={() => pickPhoto(false)} accessibilityRole="button" accessibilityLabel="Pick a photo from the library" className="flex-1 flex-row items-center justify-center py-2.5 rounded-lg border border-un1t-border active:opacity-70">
                      <Ionicons name="images-outline" size={16} color={colors.text} />
                      <Text className="text-sm text-un1t-text ml-1.5">Library</Text>
                    </Pressable>
                    <Pressable onPress={() => pickPhoto(true)} accessibilityRole="button" accessibilityLabel="Take a photo with the camera" className="flex-1 flex-row items-center justify-center py-2.5 rounded-lg border border-un1t-border active:opacity-70">
                      <Ionicons name="camera-outline" size={16} color={colors.text} />
                      <Text className="text-sm text-un1t-text ml-1.5">Camera</Text>
                    </Pressable>
                  </View>

                  {/* Now / On a date — only a photo can be dated. */}
                  <View>
                    <Text className="text-[13px] text-un1t-subtle mb-1">When</Text>
                    <View className="flex-row gap-2">
                      {choices.map((c) => (
                        <Pressable
                          key={c}
                          onPress={() => { setWhen(c); setError(null) }}
                          accessibilityRole="button"
                          accessibilityLabel={c === 'now' ? 'Show it now' : 'Show it on a date'}
                          accessibilityState={{ selected: when === c }}
                          className={`flex-1 items-center py-2 rounded-lg border ${when === c ? 'bg-un1t-accent border-un1t-accent' : 'border-un1t-border'}`}
                        >
                          <Text className={`text-[13px] ${when === c ? 'text-un1t-bg font-semibold' : 'text-un1t-subtle'}`}>{WHEN_LABELS[c]}</Text>
                        </Pressable>
                      ))}
                    </View>
                  </View>

                  {dated && (
                    pickerState === 'ready' && range ? (
                      <View>
                        <MonthCalendar
                          single
                          startDate={date}
                          endDate={date}
                          minDate={range.min}
                          maxDate={range.max}
                          initialMonth={range.min}
                          onChange={({ start }) => { setDate(start); setError(null) }}
                        />
                        <Text className="text-[13px] text-un1t-muted mt-1.5">Shows all day on that date, until someone pushes or clears the TV.</Text>
                      </View>
                    ) : pickerState === 'error' ? (
                      <View className="items-start">
                        <Text className="text-sm text-tone-rose-ink">Couldn&apos;t load dates.</Text>
                        <Pressable
                          onPress={() => setReadTick((n) => n + 1)}
                          accessibilityRole="button"
                          accessibilityLabel="Try loading the dates again"
                          className="mt-2 px-3 py-2 rounded-lg border border-un1t-border active:opacity-70"
                        >
                          <Text className="text-sm text-un1t-text">Try again</Text>
                        </Pressable>
                      </View>
                    ) : (
                      <ActivityIndicator color={colors.subtle} />
                    )
                  )}
                </View>
              )}

              {mode === 'url' && (
                <View>
                  <Text className="text-[13px] text-un1t-subtle mb-1">Image URL</Text>
                  <TextInput
                    value={url}
                    onChangeText={setUrl}
                    autoCapitalize="none"
                    keyboardType="url"
                    placeholder="https://…image.jpg"
                    placeholderTextColor={colors.subtle}
                    className="bg-un1t-surface border border-un1t-border rounded-xl px-3 py-2.5 text-base text-un1t-text"
                  />
                  <Text className="text-[13px] text-un1t-muted mt-1.5">The cast loads this URL directly — make sure it&apos;s publicly accessible. It goes on the TV now.</Text>
                </View>
              )}

              {/* Label */}
              <View className="mt-4">
                <Text className="text-[13px] text-un1t-subtle mb-1">Label (optional)</Text>
                <TextInput
                  value={label}
                  onChangeText={setLabel}
                  placeholder="e.g. Christmas opening hours"
                  placeholderTextColor={colors.subtle}
                  className="bg-un1t-surface border border-un1t-border rounded-xl px-3 py-2.5 text-base text-un1t-text"
                />
              </View>

              {!!error && <Text className="text-[13px] text-un1t-danger mt-4">{error}</Text>}

              <Pressable
                onPress={submit}
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel={dated ? 'Schedule the image' : `Push to ${tv?.label || 'the TV'}`}
                className={`${error ? 'mt-2' : 'mt-4'} py-3 rounded-xl items-center ${busy ? 'bg-un1t-control' : 'bg-un1t-accent'}`}
              >
                {busy ? <ActivityIndicator /> : <Text className="text-un1t-bg font-semibold">{submitLabel}</Text>}
              </Pressable>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  )
}

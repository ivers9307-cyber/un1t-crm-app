// EQUIP-MAINT.2 — the inspection run itself: opens (or resumes) the
// draft for this asset's current cycle, walks the checklist snapshot
// item by item, and submits.
//
// Each Pass/Fail choice PATCHes the draft immediately (so a killed
// app loses at most one tick) — the PATCH response's `results` becomes
// the new local source of truth, mirroring the web InspectionRunner.
// Submit posts every result together as JSON, inside the same
// multipart request as the photos and the out-of-service flag.
//
// Photo picker lifted from mobile/app/issues/new.jsx — same
// expo-image-picker calls + permission prompts, staged client-side,
// sent all in one request at submit.

import { useState, useEffect, useCallback } from 'react'
import {
  View, Pressable, ScrollView, ActivityIndicator,
  KeyboardAvoidingView, Platform, Alert, Image,
} from 'react-native'
import { Text, TextInput } from '../../../components/ui/Text'
import Button from '../../../components/ui/Button'
import Notice from '../../../components/ui/Notice'
import SectionTitle from '../../../components/ui/SectionTitle'
import { Stack, useRouter, useLocalSearchParams } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import * as ImagePicker from 'expo-image-picker'
import { useAuth } from '../../../lib/auth-context'
import { canMobile } from '../../../lib/permissions'
import {
  openInspection, tickInspectionItem, submitInspection,
  orderedItems, hasAnyFail,
} from '../../../lib/maintenance-api'
import { colors } from '../../../lib/colors'

const MAX_PHOTOS = 3

function ItemRow({ item, result, busy, editing, noteDraft, error, missing, onPass, onStartFail, onNoteChange, onSaveFail, onCancelFail }) {
  const isPass = result?.state === 'pass'
  const isFail = result?.state === 'fail'
  return (
    <View className={`bg-un1t-surface border rounded-2xl p-4 mb-3 ${missing ? 'border-tone-apricot-ink' : 'border-un1t-surface'}`}>
      <Text className="text-base text-un1t-text">{item.label}</Text>
      <View className="flex-row gap-2 mt-3">
        <Pressable
          onPress={onPass}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={`Pass, ${item.label}`}
          accessibilityState={{ selected: isPass, disabled: busy, busy: busy && !editing }}
          className={`min-h-[46px] flex-1 flex-row items-center justify-center gap-1.5 rounded-[10px] border px-3 py-2 active:opacity-70 ${
            isPass ? 'bg-un1t-accent border-un1t-accent' : 'bg-un1t-bg border-un1t-border'
          }`}
        >
          {busy && !editing ? (
            <ActivityIndicator size="small" color={isPass ? colors.bg : colors.accent} />
          ) : (
            <>
              {isPass ? <Ionicons name="checkmark" size={18} color={colors.bg} /> : null}
              <Text className={`text-[15px] font-semibold ${isPass ? 'text-white' : 'text-un1t-text'}`}>Pass</Text>
            </>
          )}
        </Pressable>
        <Pressable
          onPress={onStartFail}
          accessibilityRole="button"
          accessibilityLabel={`Fail, ${item.label}`}
          accessibilityState={{ selected: isFail }}
          className={`min-h-[46px] flex-1 flex-row items-center justify-center gap-1.5 rounded-[10px] border px-3 py-2 active:opacity-70 ${
            isFail ? 'bg-un1t-danger border-un1t-danger' : 'bg-un1t-bg border-un1t-border'
          }`}
        >
          {isFail ? <Ionicons name="close" size={18} color={colors.bg} /> : null}
          <Text className={`text-[15px] font-semibold ${isFail ? 'text-white' : 'text-un1t-text'}`}>Fail</Text>
        </Pressable>
      </View>

      {missing && (
        <Text className="text-[15px] text-tone-apricot-ink mt-2">Mark this check before submitting.</Text>
      )}
      {error && (
        <Text className="text-[15px] text-tone-rose-ink mt-2">{error}</Text>
      )}

      {editing && (
        <View className="mt-3">
          <TextInput
            autoFocus
            multiline
            value={noteDraft}
            onChangeText={onNoteChange}
            accessibilityLabel={`What is wrong, ${item.label}`}
            placeholder="What's wrong? (required)"
            placeholderTextColor={colors.subtle}
            className="min-h-[46px] rounded-[10px] border border-un1t-border bg-white px-3 py-2 text-base text-un1t-text"
            style={{ minHeight: 72, textAlignVertical: 'top' }}
          />
          <View className="flex-row flex-wrap justify-end gap-2 mt-2">
            <Button size="sm" variant="ghost" label="Cancel" onPress={onCancelFail} />
            <Button size="sm" variant="danger" label="Save fault" onPress={onSaveFail} disabled={!noteDraft?.trim() || busy} loading={busy} />
          </View>
        </View>
      )}

      {isFail && !editing && result?.note ? (
        <Text className="text-[15px] text-un1t-subtle mt-2">{result.note}</Text>
      ) : null}
    </View>
  )
}

export default function InspectionRunScreen() {
  const router = useRouter()
  const { id, name, type } = useLocalSearchParams()
  const { profile, activeLocation } = useAuth()
  const canRun = canMobile(profile, 'equipment_inspect', activeLocation)

  const [draft, setDraft] = useState(null)
  const [opening, setOpening] = useState(true)
  const [openError, setOpenError] = useState(null)

  const [editingNoteFor, setEditingNoteFor] = useState(null)
  const [noteDrafts, setNoteDrafts] = useState({})
  const [tickingId, setTickingId] = useState(null)
  const [tickErrors, setTickErrors] = useState({})
  const [missingIds, setMissingIds] = useState(new Set())

  const [overallNote, setOverallNote] = useState('')
  const [takeOutOfService, setTakeOutOfService] = useState(false)
  const [photos, setPhotos] = useState([])
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState(null)

  useEffect(() => {
    if (!canRun) { setOpening(false); return }
    let alive = true
    async function open() {
      setOpening(true)
      setOpenError(null)
      try {
        const r = await openInspection(id)
        if (!alive) return
        if (r.success === false) setOpenError(r.error || 'Failed to open the inspection.')
        else setDraft(r.data)
      } catch (err) {
        if (alive) setOpenError(err.message || 'Failed to open the inspection.')
      } finally {
        if (alive) setOpening(false)
      }
    }
    open()
    return () => { alive = false }
  }, [id, canRun])

  const results = draft?.results || {}
  const anyFail = hasAnyFail(results)

  // A fail was undone (switched back to pass) — the out-of-service
  // flag no longer means anything, so don't leave a stale checked-
  // but-pointless toggle on.
  useEffect(() => {
    if (!anyFail) setTakeOutOfService(false)
  }, [anyFail])

  const tick = useCallback(async (itemId, state, note) => {
    setTickingId(itemId)
    setTickErrors((e) => ({ ...e, [itemId]: null }))
    try {
      const r = await tickInspectionItem(draft.id, { itemId, state, note })
      if (r.success === false) {
        setTickErrors((e) => ({ ...e, [itemId]: r.error || 'Failed to save.' }))
        return
      }
      setDraft((d) => ({ ...d, results: r.data.results }))
      setMissingIds((s) => {
        if (!s.has(itemId)) return s
        const next = new Set(s)
        next.delete(itemId)
        return next
      })
      if (editingNoteFor === itemId) setEditingNoteFor(null)
    } catch (err) {
      setTickErrors((e) => ({ ...e, [itemId]: err.message || 'Network error.' }))
    } finally {
      setTickingId(null)
    }
  }, [draft?.id, editingNoteFor])

  function markPass(itemId) { tick(itemId, 'pass') }
  function startFail(itemId) {
    setNoteDrafts((d) => ({ ...d, [itemId]: d[itemId] ?? results[itemId]?.note ?? '' }))
    setEditingNoteFor(itemId)
  }
  function saveFail(itemId) {
    const note = (noteDrafts[itemId] || '').trim()
    if (!note) return
    tick(itemId, 'fail', note)
  }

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
    for (const a of r.assets.slice(0, MAX_PHOTOS - photos.length)) addPhoto(a)
  }

  function addPhoto(asset) {
    setPhotos((prev) => [
      ...prev,
      {
        uri: asset.uri,
        name: asset.fileName || `photo-${prev.length + 1}.jpg`,
        mimeType: asset.mimeType || 'image/jpeg',
      },
    ])
  }
  function removePhoto(idx) {
    setPhotos((prev) => prev.filter((_, i) => i !== idx))
  }

  async function onSubmit() {
    setSubmitError(null)
    setMissingIds(new Set())
    setSubmitting(true)
    try {
      const r = await submitInspection(draft.id, {
        results: draft.results || {},
        note: overallNote.trim(),
        takeOutOfService,
        photos,
        // The route 404s an inspection outside the caller's active
        // location, so a multi-studio inspector must say which one.
        locationId: activeLocation?.id,
      })
      if (r.success === false) {
        setSubmitError(r.error || 'Failed to submit the inspection.')
        if (Array.isArray(r.missing)) setMissingIds(new Set(r.missing))
        return
      }
      // Replace so back-swipe lands on the due list, not on the
      // now-submitted run screen.
      router.replace('/maintenance')
    } catch (err) {
      setSubmitError(err.message || 'Network error.')
    } finally {
      setSubmitting(false)
    }
  }

  const items = orderedItems(draft)
  const ready = !opening && !openError && draft
  const title = name ? `Inspect ${name}` : 'Inspection'

  if (!canRun) {
    return (
      <View className="flex-1 bg-un1t-bg items-center justify-center px-6">
        <Stack.Screen options={{ title: 'Inspection' }} />
        <Text className="text-base font-semibold text-un1t-text">Not available</Text>
        <Text className="text-[15px] text-un1t-subtle text-center mt-1">
          Equipment inspections aren&apos;t enabled for your account.
        </Text>
      </View>
    )
  }

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      className="flex-1 bg-un1t-bg"
    >
      <Stack.Screen options={{ title }} />
      <ScrollView contentContainerClassName="px-4 pb-12">
        {type ? (
          <Text className="text-[15px] text-un1t-subtle mb-4">
            {type}
          </Text>
        ) : null}

        {opening && (
          <View className="py-16 items-center">
            <ActivityIndicator color={colors.accent} accessibilityLabel="Loading" />
          </View>
        )}

        {openError && <Notice tone="rose" className="mb-3">{openError}</Notice>}

        {ready && (
          <>
            {items.map((item) => (
              <ItemRow
                key={item.id}
                item={item}
                result={results[item.id]}
                busy={tickingId === item.id}
                editing={editingNoteFor === item.id}
                noteDraft={noteDrafts[item.id] || ''}
                error={tickErrors[item.id]}
                missing={missingIds.has(item.id)}
                onPass={() => markPass(item.id)}
                onStartFail={() => startFail(item.id)}
                onNoteChange={(v) => setNoteDrafts((d) => ({ ...d, [item.id]: v }))}
                onSaveFail={() => saveFail(item.id)}
                onCancelFail={() => setEditingNoteFor(null)}
              />
            ))}

            <View className="mt-4 pt-4 border-t border-un1t-border">
              <SectionTitle className="mb-1">Photos {anyFail ? `(${photos.length} of ${MAX_PHOTOS})` : '(optional)'}</SectionTitle>
              <Text className="text-[15px] text-un1t-subtle mb-3">
                {anyFail ? `Up to ${MAX_PHOTOS} photos of the fault.` : 'Only used when a check fails above.'}
              </Text>

              {photos.length > 0 && (
                <View className="flex-row flex-wrap gap-3 mb-3">
                  {photos.map((p, i) => (
                    <View key={i}>
                      <Image source={{ uri: p.uri }} style={{ width: 88, height: 88, borderRadius: 12 }} accessibilityLabel={`Photo ${i + 1}`} />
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

              {photos.length < MAX_PHOTOS && anyFail && (
                <View className="flex-row gap-2 mb-4">
                  <Button variant="secondary" label="Camera" accessibilityLabel="Take a photo" onPress={pickFromCamera} className="flex-1"
                    icon={<Ionicons name="camera-outline" size={18} color={colors.text} />} />
                  <Button variant="secondary" label="Photos" accessibilityLabel="Pick from your photos" onPress={pickFromLibrary} className="flex-1"
                    icon={<Ionicons name="images-outline" size={18} color={colors.text} />} />
                </View>
              )}

              <Text className="text-[15px] font-medium text-un1t-text mt-2 mb-1.5">
                Overall note (optional)
              </Text>
              <TextInput
                value={overallNote}
                onChangeText={setOverallNote}
                accessibilityLabel="Overall note, optional"
                placeholder="Included on the fault report, if any."
                placeholderTextColor={colors.subtle}
                multiline
                maxLength={1000}
                className="min-h-[46px] rounded-[10px] border border-un1t-border bg-white px-3 py-2 text-base text-un1t-text mb-3"
                style={{ minHeight: 70, textAlignVertical: 'top' }}
              />

              <Pressable
                onPress={() => anyFail && setTakeOutOfService((v) => !v)}
                disabled={!anyFail}
                accessibilityRole="checkbox"
                accessibilityLabel="Take out of service"
                accessibilityHint={anyFail ? undefined : 'Only available once a check has failed'}
                accessibilityState={{ checked: takeOutOfService, disabled: !anyFail }}
                className="min-h-[44px] flex-row items-center py-1 mb-4"
              >
                <View
                  className={`w-7 h-7 rounded-md mr-3 items-center justify-center border-2 ${
                    takeOutOfService ? 'bg-un1t-danger border-un1t-danger' : anyFail ? 'border-un1t-subtle bg-un1t-bg' : 'border-un1t-border bg-un1t-control'
                  }`}
                >
                  {takeOutOfService && <Ionicons name="checkmark" size={16} color={colors.bg} />}
                </View>
                <View className="flex-1">
                  <Text className={`text-base ${anyFail ? 'text-un1t-text' : 'text-un1t-subtle'}`}>Take out of service</Text>
                  {!anyFail ? <Text className="text-[13px] text-un1t-subtle">Only available once a check has failed.</Text> : null}
                </View>
              </Pressable>

              {submitError && <Notice tone="rose" className="mb-3">{submitError}</Notice>}

              <Button
                size="lg"
                label={submitting ? 'Submitting…' : 'Submit inspection'}
                onPress={onSubmit}
                loading={submitting}
                icon={<Ionicons name="checkmark-done-outline" size={20} color={colors.bg} />}
              />
            </View>
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

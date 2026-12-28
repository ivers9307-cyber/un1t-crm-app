// STUDIO-HUB.1 — mobile TV displays screen.
//
// Phase A (TV-MOBILE.A) adds management — register a TV, delete a TV,
// set its orientation — alongside the original list + current-content +
// "Clear to idle". Every read and write goes through the session routes.
// The address stays selectable text (a copy button would need a native
// clipboard module → a full App Store build, not an OTA).
//
// TVDATE.1 — the address is the short /tv/<code> one (the long cast URL only
// when an old cached list has no code); each card says what is on now
// (scheduled for today / pushed / idle) and lists the dated images Coming
// up. Templates are no longer offered on the phone (the web keeps them).

import { useState, useCallback } from 'react'
import {
  View, ScrollView, Pressable, ActivityIndicator, RefreshControl, Alert,
  Modal, KeyboardAvoidingView, Platform, Image,
} from 'react-native'
import { Text, TextInput } from '../../../components/ui/Text'
import Button from '../../../components/ui/Button'
import Notice from '../../../components/ui/Notice'
import Tag from '../../../components/ui/Tag'
import { useRouter, useFocusEffect } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Ionicons } from '@expo/vector-icons'
import { useAuth } from '../../../lib/auth-context'
import { canMobile } from '../../../lib/permissions'
import {
  listTvDisplays, clearTvContent, castUrlForToken, shortCastUrl,
  registerTvDisplay, deleteTvDisplay, setTvRotation,
  TV_ORIENTATIONS, orientationLabel,
  tvImageUrl, listTvSchedule, removeTvSchedule,
} from '../../../lib/tv-api'
import { onNowState, comingUpRow } from '../../../lib/tv-schedule'
import TvPushModal from '../../../components/TvPushModal'
import TvComingUp from '../../../components/TvComingUp'
import { colors } from '../../../lib/colors'

export default function TvScreen() {
  const { profile, activeLocation } = useAuth()
  const router = useRouter()

  const allowed = canMobile(profile, 'tv_displays', activeLocation)

  const [tvs, setTvs] = useState(null)
  const [schedules, setSchedules] = useState({}) // tv id -> { today, entries } | { error }
  const [error, setError] = useState(null)
  const [refreshing, setRefreshing] = useState(false)
  const [registerOpen, setRegisterOpen] = useState(false)
  const [pushTv, setPushTv] = useState(null) // the TV being pushed to (TV-MOBILE.B)

  const load = useCallback(async () => {
    if (!activeLocation?.id) { setTvs([]); setSchedules({}); return }
    const tvRes = await listTvDisplays(activeLocation.id)
    if (!tvRes.success) { setError(tvRes.error || 'Failed to load TVs'); setTvs([]); return }
    setError(null)
    setTvs(tvRes.data)
    // Each TV's Coming up: one read per TV, so one failing never blanks the rest.
    const reads = await Promise.all(tvRes.data.map((tv) => listTvSchedule(tv.id)))
    const next = {}
    tvRes.data.forEach((tv, i) => {
      next[tv.id] = reads[i].success ? reads[i].data : { error: reads[i].error || 'Could not load what is coming up.' }
    })
    setSchedules(next)
  }, [activeLocation?.id])

  useFocusEffect(useCallback(() => {
    if (allowed) load().catch(() => {})
  }, [allowed, load]))

  async function onRefresh() {
    setRefreshing(true)
    await load().catch(() => {})
    setRefreshing(false)
  }

  function confirmClear(tv) {
    Alert.alert('Clear TV', `Clear "${tv.label}"? It will fall back to the idle screen.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Clear', style: 'destructive', onPress: async () => {
        const r = await clearTvContent(tv.id)
        if (!r.success) Alert.alert('Couldn’t clear', r.error || 'Unknown error')
        load().catch(() => {})
      } },
    ])
  }

  function confirmDelete(tv) {
    Alert.alert(
      'Delete TV',
      `Delete "${tv.label}"? Its address stops working. You'll need to update UC Cast Pro if it's using it.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: async () => {
          const r = await deleteTvDisplay(tv.id)
          if (!r.success) Alert.alert('Couldn’t delete', r.error || 'Unknown error')
          load().catch(() => {})
        } },
      ],
    )
  }

  function chooseOrientation(tv) {
    const current = tv.rotation ?? 0
    Alert.alert(
      'Orientation',
      `How is "${tv.label}" hung?`,
      [
        ...TV_ORIENTATIONS.map((o) => ({
          text: current === o.value ? `✓ ${o.label}` : o.label,
          onPress: async () => {
            if (current === o.value) return
            const r = await setTvRotation(tv.id, o.value)
            if (!r.success) Alert.alert('Couldn’t update', r.error || 'Unknown error')
            load().catch(() => {})
          },
        })),
        { text: 'Cancel', style: 'cancel' },
      ],
    )
  }

  function confirmRemoveScheduled(tv, entry) {
    const when = comingUpRow(entry, schedules[tv.id]?.today).dayLabel
    Alert.alert('Remove scheduled image', `Remove the image scheduled for ${when} on "${tv.label}"?`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: async () => {
        const r = await removeTvSchedule(tv.id, entry.id)
        if (!r.success) Alert.alert('Couldn’t remove', r.error || 'Unknown error')
        load().catch(() => {})
      } },
    ])
  }

  if (!allowed) {
    return (
      <View className="flex-1 bg-un1t-bg items-center justify-center p-6">
        <Text className="text-row text-un1t-subtle text-center">
          TV displays aren&apos;t enabled for your role at this location.
        </Text>
        <Button variant="secondary" label="Back" onPress={() => router.back()} className="mt-4" />
      </View>
    )
  }

  return (
    <ScrollView
      className="flex-1 bg-un1t-bg"
      contentContainerClassName="px-4 pb-8"
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />}
    >
      <View className="flex-row items-center justify-between mb-4">
        <Text className="text-[15px] text-un1t-subtle flex-1 mr-3">
          TVs at {activeLocation?.name || 'your active location'}.
        </Text>
        <Button
          size="sm"
          label="Register"
          accessibilityLabel="Register a TV"
          onPress={() => setRegisterOpen(true)}
          icon={<Ionicons name="add" size={18} color={colors.bg} />}
        />
      </View>

      {tvs === null ? (
        <ActivityIndicator color={colors.accent} accessibilityLabel="Loading" />
      ) : error ? (
        <Notice tone="rose">{error}</Notice>
      ) : tvs.length === 0 ? (
        <Text className="text-row text-un1t-subtle">No TVs registered yet. Tap Register to add one and get an address for UC Cast Pro.</Text>
      ) : (
        <View className="gap-3">
          {tvs.map((tv) => (
            <TvCard
              key={tv.id}
              tv={tv}
              schedule={schedules[tv.id]}
              onRemoveScheduled={(entry) => confirmRemoveScheduled(tv, entry)}
              onPush={() => setPushTv(tv)}
              onClear={() => confirmClear(tv)}
              onDelete={() => confirmDelete(tv)}
              onOrientation={() => chooseOrientation(tv)}
            />
          ))}
        </View>
      )}

      <TvPushModal
        visible={!!pushTv}
        tv={pushTv}
        locationId={activeLocation?.id}
        userId={profile?.id}
        onClose={() => setPushTv(null)}
        onPushed={() => { setPushTv(null); load().catch(() => {}) }}
      />

      <RegisterModal
        visible={registerOpen}
        onClose={() => setRegisterOpen(false)}
        onRegister={async (label) => {
          const r = await registerTvDisplay(activeLocation?.id, label)
          if (!r.success) return r
          setRegisterOpen(false)
          load().catch(() => {})
          return r
        }}
      />
    </ScrollView>
  )
}

// A small preview of what is on the TV now: today's dated image when one is
// showing, else an <Image> for a storage or url push. Nothing for idle (or for
// a template push made on the web: the phone no longer draws those).
function NowShowingThumb({ tv }) {
  const uri = tv.scheduled_today
    ? tv.scheduled_today.image_url
    : tv.content?.source_type === 'storage'
      ? tvImageUrl(tv.content.source_ref)
      : tv.content?.source_type === 'url'
        ? tv.content.source_ref
        : null
  if (!uri) return null
  return <Image source={{ uri }} resizeMode="cover" className="w-full h-28 rounded-xl bg-un1t-text mt-3" />
}

function TvCard({ tv, schedule, onRemoveScheduled, onPush, onClear, onDelete, onOrientation }) {
  const now = onNowState(tv)
  // Clear is offered while a pushed image is up; a dated image for today is
  // also cleared by it (the server marks it replaced).
  const showing = now.live
  const shortUrl = shortCastUrl(tv.short_code)
  // An old cached list has no short_code: show the long address as before.
  const castUrl = shortUrl || castUrlForToken(tv.token)
  return (
    <View className="bg-un1t-surface rounded-2xl p-4">
      <View className="flex-row items-center gap-3">
        <Ionicons name="tv-outline" size={22} color={colors.accent} />
        <View className="flex-1">
          <Text className="text-row font-semibold text-un1t-text">{tv.label}</Text>
          {!tv.active && <Tag className="mt-1">Inactive</Tag>}
        </View>
        <Pressable onPress={onDelete} accessibilityRole="button" accessibilityLabel={`Delete ${tv.label}`} className="h-11 w-11 items-center justify-center rounded-[10px] active:bg-un1t-control">
          <Ionicons name="trash-outline" size={20} color={colors.danger} />
        </Pressable>
      </View>

      {/* TV-REMEMBER.2 — a small visual preview of what's actually on
          the TV right now, alongside the text summary below. */}
      <NowShowingThumb tv={tv} />

      <View className="mt-3">
        <Text className="text-[13px] text-un1t-subtle">On now</Text>
        <Text className={`text-[15px] ${now.live ? 'font-semibold text-un1t-accent-hover' : 'text-un1t-text'}`}>{now.text}</Text>
      </View>

      <Pressable onPress={onOrientation} accessibilityRole="button" accessibilityLabel={`Change the orientation of ${tv.label}`} accessibilityValue={{ text: orientationLabel(tv.rotation) }} className="min-h-[44px] flex-row items-center mt-1 active:opacity-70">
        <Ionicons name="phone-landscape-outline" size={18} color={colors.subtle} />
        <Text className="shrink text-[15px] text-un1t-subtle ml-2 mr-1">Orientation: <Text className="text-un1t-text">{orientationLabel(tv.rotation)}</Text></Text>
        <Ionicons name="chevron-down" size={16} color={colors.subtle} />
      </Pressable>

      {castUrl ? (
        <View className="mt-2 bg-un1t-bg rounded-xl p-3">
          <Text className="text-[13px] text-un1t-subtle mb-1">
            {shortUrl ? 'TV address (long-press to copy)' : 'Cast URL (long-press to copy)'}
          </Text>
          {shortUrl ? (
            <Text selectable className="text-section font-semibold text-un1t-text">{shortUrl}</Text>
          ) : (
            <Text selectable className="text-[13px] text-un1t-subtle" numberOfLines={1}>{castUrl}</Text>
          )}
        </View>
      ) : null}

      <TvComingUp schedule={schedule} tvLabel={tv.label} onRemove={onRemoveScheduled} />

      <View className="flex-row flex-wrap gap-2 mt-4">
        <Button label="Push content" accessibilityLabel={`Push content to ${tv.label}`} onPress={onPush} className="grow" />
        {showing && (
          <Button
            variant="quietDanger"
            label="Clear"
            accessibilityLabel={`Clear ${tv.label}`}
            onPress={onClear}
            className="active:opacity-70"
            style={{ backgroundColor: colors.bg }}
          />
        )}
      </View>
    </View>
  )
}

function RegisterModal({ visible, onClose, onRegister }) {
  const insets = useSafeAreaInsets()
  const [label, setLabel] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  async function submit() {
    if (!label.trim() || busy) return
    setBusy(true)
    setError(null)
    const r = await onRegister(label.trim())
    setBusy(false)
    if (r && !r.success) { setError(r.error || 'Could not register'); return }
    setLabel('')
  }

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View className="flex-1 bg-black/40 justify-end">
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <View className="bg-un1t-bg rounded-t-[22px] p-5" style={{ paddingBottom: insets.bottom + 20 }}>
            <View className="flex-row items-center justify-between mb-3">
              <Text className="text-section font-semibold text-un1t-text">Register a TV</Text>
              <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" className="-mr-2 h-11 w-11 items-center justify-center"><Ionicons name="close" size={24} color={colors.text} /></Pressable>
            </View>
            <Text className="text-[15px] font-medium text-un1t-text mb-1.5">Label</Text>
            <TextInput
              value={label}
              onChangeText={setLabel}
              autoFocus
              accessibilityLabel="Label"
              placeholder="e.g. Lobby TV"
              placeholderTextColor={colors.subtle}
              className="min-h-[46px] rounded-[10px] border border-un1t-border bg-white px-3 py-2 text-[16px] text-un1t-text"
            />
            <Text className="text-[13px] text-un1t-subtle mt-2">You get a short address. Type it into UC Cast Pro on the device.</Text>
            {!!error && <Notice tone="rose" className="mt-3">{error}</Notice>}
            <Button label="Register" onPress={submit} disabled={!label.trim() || busy} loading={busy} className="mt-4" />
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  )
}

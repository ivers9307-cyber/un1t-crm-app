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
      `Delete "${tv.label}"? Its address stops working — you'll need to update UC Cast Pro if it's using it.`,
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
        <Text className="text-sm text-un1t-subtle text-center">
          TV displays aren&apos;t enabled for your role at this location.
        </Text>
        <Pressable onPress={() => router.back()} className="mt-4">
          <Text className="text-sm text-un1t-accent-hover">Back</Text>
        </Pressable>
      </View>
    )
  }

  return (
    <ScrollView
      className="flex-1 bg-un1t-bg"
      contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.subtle} />}
    >
      <View className="flex-row items-center justify-between mb-3">
        <Text className="text-sm text-un1t-subtle flex-1 mr-3">
          TVs at {activeLocation?.name || 'your active location'}.
        </Text>
        <Pressable
          onPress={() => setRegisterOpen(true)}
          accessibilityRole="button"
          accessibilityLabel="Register a TV"
          className="flex-row items-center bg-un1t-accent px-3 py-1.5 rounded-lg active:opacity-80"
        >
          <Ionicons name="add" size={16} color={colors.bg} />
          <Text className="text-un1t-bg font-semibold text-sm ml-1">Register</Text>
        </Pressable>
      </View>

      {tvs === null ? (
        <ActivityIndicator color={colors.subtle} />
      ) : error ? (
        <View className="bg-tone-rose border border-tone-rose rounded-xl p-3">
          <Text className="text-sm text-tone-rose-ink">{error}</Text>
        </View>
      ) : tvs.length === 0 ? (
        <Text className="text-sm text-un1t-subtle">No TVs registered yet. Tap Register to add one and get an address for UC Cast Pro.</Text>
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
  return <Image source={{ uri }} resizeMode="cover" className="w-full h-28 rounded-xl bg-black mt-3" />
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
    <View className="bg-un1t-surface border border-un1t-border rounded-2xl p-4">
      <View className="flex-row items-center">
        <Ionicons name="tv-outline" size={18} color={colors.accent} />
        <Text className="text-base font-semibold text-un1t-text ml-2 flex-1" numberOfLines={1}>{tv.label}</Text>
        {!tv.active && (
          <View className="bg-tone-neutral rounded-full px-2 py-0.5">
            <Text className="text-[13px] text-un1t-subtle">Inactive</Text>
          </View>
        )}
        <Pressable onPress={onDelete} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Delete ${tv.label}`} className="ml-2 p-1">
          <Ionicons name="trash-outline" size={17} color={colors.danger} />
        </Pressable>
      </View>

      {/* TV-REMEMBER.2 — a small visual preview of what's actually on
          the TV right now, alongside the text summary below. */}
      <NowShowingThumb tv={tv} />

      <View className="flex-row items-center mt-3">
        <View className={`w-2 h-2 rounded-full mr-2 ${now.live ? 'bg-un1t-accent' : 'bg-un1t-border'}`} />
        <Text className="text-[13px] text-un1t-subtle mr-2">On now</Text>
        <Text className="text-sm text-un1t-text flex-1">{now.text}</Text>
      </View>

      <Pressable onPress={onOrientation} accessibilityRole="button" accessibilityLabel={`Change the orientation of ${tv.label}`} className="flex-row items-center mt-2 active:opacity-70">
        <Ionicons name="phone-landscape-outline" size={14} color={colors.subtle} />
        <Text className="text-[13px] text-un1t-subtle ml-1.5 mr-1">Orientation: <Text className="text-un1t-text">{orientationLabel(tv.rotation)}</Text></Text>
        <Ionicons name="chevron-down" size={12} color={colors.subtle} />
      </Pressable>

      {castUrl ? (
        <View className="mt-3 bg-un1t-bg border border-un1t-border rounded-xl p-3">
          <Text className="text-[13px] text-un1t-subtle mb-1">
            {shortUrl ? 'TV address (long-press to copy)' : 'Cast URL (long-press to copy)'}
          </Text>
          {shortUrl ? (
            <Text selectable className="text-lg font-semibold text-un1t-text">{shortUrl}</Text>
          ) : (
            <Text selectable className="text-[13px] text-un1t-subtle" numberOfLines={1}>{castUrl}</Text>
          )}
        </View>
      ) : null}

      <TvComingUp schedule={schedule} tvLabel={tv.label} onRemove={onRemoveScheduled} />

      <View className="flex-row gap-2 mt-3">
        <Pressable
          onPress={onPush}
          accessibilityRole="button"
          accessibilityLabel={`Push content to ${tv.label}`}
          className="flex-1 py-2 rounded-lg items-center bg-un1t-accent active:opacity-80"
        >
          <Text className="text-sm font-semibold text-un1t-bg">Push content</Text>
        </Pressable>
        {showing && (
          <Pressable
            onPress={onClear}
            accessibilityRole="button"
            accessibilityLabel={`Clear ${tv.label}`}
            className="py-2 px-4 rounded-lg items-center border border-un1t-border bg-un1t-bg active:opacity-70"
          >
            <Text className="text-sm font-semibold text-un1t-danger">Clear</Text>
          </Pressable>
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
          <View className="bg-un1t-bg rounded-t-3xl p-5" style={{ paddingBottom: insets.bottom + 20 }}>
            <View className="flex-row items-center justify-between mb-3">
              <Text className="text-lg font-bold text-un1t-text">Register a TV</Text>
              <Pressable onPress={onClose} hitSlop={10}><Ionicons name="close" size={24} color={colors.text} /></Pressable>
            </View>
            <Text className="text-[13px] text-un1t-subtle mb-1">Label</Text>
            <TextInput
              value={label}
              onChangeText={setLabel}
              autoFocus
              placeholder="e.g. Lobby TV"
              placeholderTextColor={colors.subtle}
              className="bg-un1t-surface border border-un1t-border rounded-xl px-3 py-2.5 text-base text-un1t-text"
            />
            <Text className="text-[13px] text-un1t-muted mt-2">A short address is generated — type it into UC Cast Pro on the device.</Text>
            <Pressable
              onPress={submit}
              disabled={!label.trim() || busy}
              className={`mt-3 py-3 rounded-xl items-center ${label.trim() && !busy ? 'bg-un1t-accent' : 'bg-un1t-control'}`}
            >
              {busy ? <ActivityIndicator /> : <Text className={`font-semibold ${label.trim() ? 'text-un1t-bg' : 'text-un1t-disabled-text'}`}>Register</Text>}
            </Pressable>
            {!!error && <Text className="text-[13px] text-un1t-danger mt-2">{error}</Text>}
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  )
}

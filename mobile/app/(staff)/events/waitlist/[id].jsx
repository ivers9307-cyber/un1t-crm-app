// W19b — an event's waitlist on the phone: who is on it, and (managers) offer
// a place to ONE person.
//
// The list is GET /api/events/[id]/waitlist and the offer is
// POST /api/events/[id]/waitlist/offer with that person's row id: the staff
// web's own routes, and every rule is theirs. The offer sends them a link to
// book; it holds no place. There is no "offer to everyone" here.
//
// A row shows a NAME ONLY. The route also answers an email and a phone; this
// screen never keeps them. What goes into state is waitlistView()'s answer
// (lib/event-door-tools.js), which copies neither, and the route's own answer
// is dropped as soon as it has been reduced.
import { useState, useCallback, useMemo, useRef } from 'react'
import { View, ScrollView, Pressable, RefreshControl, ActivityIndicator } from 'react-native'
import { Text } from '../../../../components/ui/Text'
import { useLocalSearchParams, Stack, useFocusEffect } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { useAuth } from '../../../../lib/auth-context'
import { canMobile } from '../../../../lib/permissions'
import { useStudioZone } from '../../../../lib/use-studio-zone'
import BackHeaderLeft from '../../../../components/BackHeaderLeft'
import { Notice, Chip, ConfirmBlock } from '../../../../components/EventToolBits'
import { getEventWaitlist, offerWaitlistPlace } from '../../../../lib/event-tools-api'
import { canManageEntries } from '../../../../lib/event-entries'
import { waitlistView, offerConfirm, offerOutcome, WAITLIST_ALL_NOTE } from '../../../../lib/event-door-tools'
import { colors } from '../../../../lib/colors'

export default function MobileEventWaitlist() {
  const { id } = useLocalSearchParams()
  const { profile, activeLocation } = useAuth()
  const zone = useStudioZone()
  // The web gives the waitlist to a manager role at the event's studio; the
  // routes check that again whatever this says.
  const canManage = canMobile(profile, 'races', activeLocation) && canManageEntries(profile)
  const locationId = activeLocation?.id

  const [view, setView] = useState(null) // waitlistView(): names and states only. Never the route's answer.
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [notice, setNotice] = useState(null)
  const [selectedId, setSelectedId] = useState(null)
  const [busy, setBusy] = useState(false)
  // `busy` is state, so a second tap before the re-render still reads the old
  // one: this is what stops a double tap sending twice.
  const inFlight = useRef(false)

  const load = useCallback(async () => {
    let reduced = null
    try {
      // Reduced before it is kept: no email or phone ever reaches state.
      reduced = waitlistView(await getEventWaitlist(id, { locationId }), { zone, canManage })
    } catch {
      reduced = waitlistView(null, { zone, canManage })
    }
    setView(reduced)
  }, [id, locationId, zone, canManage])

  useFocusEffect(useCallback(() => {
    if (!canManage) { setLoading(false); return }
    setLoading(true)
    load().finally(() => setLoading(false))
  }, [canManage, load]))

  const selected = useMemo(
    () => (selectedId && view?.state === 'ok' ? view.rows.find((r) => r.id === selectedId) || null : null),
    [view, selectedId],
  )

  async function onRefresh() { setRefreshing(true); await load(); setRefreshing(false) }

  function close() {
    if (inFlight.current) return
    setSelectedId(null)
  }

  async function confirmOffer() {
    if (!selected || !selected.canOffer || inFlight.current) return
    inFlight.current = true
    setBusy(true)
    const name = selected.name
    let outcome = null
    try {
      let answer = null
      try {
        answer = await offerWaitlistPlace(id, { rowId: selected.id, locationId })
      } catch {
        answer = null
      }
      outcome = offerOutcome(answer, { name })
      // Whatever the answer, the list is read again from the server: the
      // screen never marks anyone offered by itself.
      await load()
    } finally {
      // Always given back, whatever threw: the buttons must never stay dead.
      inFlight.current = false
      setBusy(false)
    }
    setNotice(outcome)
    setSelectedId(null)
  }

  return (
    <View className="flex-1 bg-un1t-bg">
      <Stack.Screen options={{ title: 'Waitlist', headerLeft: () => <BackHeaderLeft label="Event" fallbackHref={`/events/${id}`} /> }} />

      {!canManage ? (
        <View className="py-16 items-center px-6">
          <Text className="text-base font-semibold text-un1t-text mt-3">Not available</Text>
          <Text className="text-[15px] text-un1t-subtle text-center mt-1">The waitlist is shown to managers where events are enabled for them.</Text>
        </View>
      ) : selected ? (
        <ScrollView contentContainerClassName="px-4 pb-12">
          <Pressable onPress={close} disabled={busy} accessibilityRole="button" className="flex-row items-center min-h-[44px] mb-2 active:opacity-60">
            <Ionicons name="chevron-back" size={18} color={colors.accent} />
            <Text className="text-base font-medium text-un1t-accent ml-1">Waitlist</Text>
          </Pressable>
          <ConfirmBlock confirm={offerConfirm(selected)} busy={busy} onConfirm={confirmOffer} onBack={close} />
        </ScrollView>
      ) : (
        <>
          <Notice notice={notice} onDismiss={() => setNotice(null)} />
          <ScrollView
            contentContainerClassName="px-4 py-3 pb-10"
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />}
          >
            {loading && !view ? (
              <View className="py-12 items-center"><ActivityIndicator color={colors.accent} /></View>
            ) : !view ? null : view.state !== 'ok' ? (
              <View accessibilityRole="alert" className="bg-tone-rose rounded-2xl p-4 flex-row items-center">
                <Ionicons name="close-circle" size={20} color={colors.danger} />
                <Text className="text-tone-rose-ink text-[15px] ml-2 flex-1">{view.note}</Text>
              </View>
            ) : view.rows.length === 0 ? (
              <View className="items-center px-6 py-16">
                <Ionicons name="hourglass-outline" size={28} color={colors.subtle} />
                <Text className="text-[15px] text-un1t-subtle text-center mt-2">Nobody is on the waitlist.</Text>
              </View>
            ) : (
              <View>
                <Text className="text-[15px] text-un1t-subtle mb-1">{view.waiting} still on the waitlist, oldest first</Text>
                {view.rows.map((row, i) => (
                  <View key={row.id} className={`py-3 ${i > 0 ? 'border-t border-un1t-border' : ''}`}>
                    <View className="flex-row items-center gap-2">
                      <Text className="text-[15px] text-un1t-subtle min-w-[24px]">{row.position ? `${row.position}.` : ''}</Text>
                      <Text className="text-base font-medium text-un1t-text flex-1" numberOfLines={2}>{row.name}</Text>
                      <Chip label={row.state.label} tone={row.state.tone} />
                    </View>
                    <Text className="text-[15px] text-un1t-subtle mt-0.5 ml-8">{row.party}</Text>
                    {row.canOffer ? (
                      <Pressable
                        onPress={() => { setNotice(null); setSelectedId(row.id) }}
                        accessibilityRole="button"
                        accessibilityLabel={`${row.offeredBefore ? 'Offer a place again to' : 'Offer a place to'} ${row.name}`}
                        className="mt-3 min-h-[48px] rounded-[10px] px-4 py-2 items-center justify-center flex-row bg-un1t-control active:bg-un1t-control-hover"
                      >
                        <Ionicons name="mail-outline" size={18} color={colors.text} />
                        <Text className="text-base font-semibold text-un1t-text ml-2">{row.offeredBefore ? 'Offer place again' : 'Offer place'}</Text>
                      </Pressable>
                    ) : null}
                  </View>
                ))}
                <Text className="text-[15px] text-un1t-subtle border-t border-un1t-border pt-3 mt-1">{WAITLIST_ALL_NOTE}</Text>
              </View>
            )}
          </ScrollView>
        </>
      )}
    </View>
  )
}

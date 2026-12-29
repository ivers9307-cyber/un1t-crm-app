// EVENT-CHECKIN.E — mobile event detail (browse). Metadata + live
// attendance summary + actions. Data comes from the check-in roster GET
// (getCheckinRoster), which returns the event metadata + counts. The
// interactive roster lives on the existing /races/checkin/[id] screen
// (kind-agnostic, reused unchanged). Non-race kinds reach check-in here;
// races also expose the race-day control board.
//
// W19 — live sales (managers: the Signups card's own counts, the places left
// and bookings over time, from GET /api/events/[id]/sales), and the ways into
// the entries list (move / cancel) and the solo entrants waiting for a team.
// Pull down to refresh; every read runs again when the screen is focused.
// The roster read is the screen's own and nothing waits behind the sales
// read: it settles later, by itself, into its own card (loading, then the
// figures or "unavailable"), so a slow one never holds up "Attendees & check in".
//
// W19b — the ways into the three door tools: a walk-up paid by link and the
// waitlist (managers), and the raffle till (anyone who sees events here, and
// only once GET /api/events/[id]/raffle?summary=1 said a raffle is open for
// sales). That raffle read is a second fire-and-settle read: nothing awaits it
// and a failure hides the raffle link, never the screen. Only the one fact
// (open or not) is kept in state.
//
// EVENTFORM.APP — a studio's own event also shows where it stands with the
// public, its details, and Edit, from GET /api/events/[id]. That read settles
// by itself too: until it answers, and for a hosted event, the screen is the
// plain card it always was.
import { useState, useCallback } from 'react'
import { View, ScrollView, Pressable, ActivityIndicator, Linking, RefreshControl } from 'react-native'
import { Text } from '../../../components/ui/Text'
import Button from '../../../components/ui/Button'
import Tag from '../../../components/ui/Tag'
import Constants from 'expo-constants'
import { useLocalSearchParams, useRouter, Stack, useFocusEffect } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { useAuth } from '../../../lib/auth-context'
import { canMobile } from '../../../lib/permissions'
import { getCheckinRoster } from '../../../lib/event-checkin-api'
import { getEventSales, getEventRaffle } from '../../../lib/event-tools-api'
import { canManageEntries, solosHeading } from '../../../lib/event-entries'
import { solosWaiting } from '../../../lib/event-sales'
import { canWalkUp, raffleOpen, WALK_UP_LINK_LABEL, WAITLIST_LINK_LABEL, RAFFLE_LINK_LABEL } from '../../../lib/event-door-tools'
import EventSalesCard from '../../../components/EventSalesCard'
import { eventDateLabel } from '../../../lib/events-api'
import { eventKindLabel, isRaceKind } from 'shared/events'
import BackHeaderLeft from '../../../components/BackHeaderLeft'
import { EventDetailsList, EventSaleCard } from '../../../components/EventSetup'
import { editElsewhere, isBareDraft } from '../../../lib/event-form'
import { getEventSetup } from '../../../lib/event-form-api'
import { studioTodayIso } from '../../../lib/dates'
import { useLocationZone } from '../../../lib/use-studio-zone'
import { colors } from '../../../lib/colors'

function MetaRow({ icon, children }) {
  if (!children) return null
  return (
    <View className="flex-row items-center mb-2">
      <Ionicons name={icon} size={18} color={colors.subtle} />
      <Text className="text-row text-un1t-text ml-2 flex-1">{children}</Text>
    </View>
  )
}

export default function EventDetail() {
  const { id } = useLocalSearchParams()
  const { profile, activeLocation } = useAuth()
  const router = useRouter()
  const canView = canMobile(profile, 'races', activeLocation)
  // The web gives the sales figures and the entry tools to a manager role at
  // the event's studio; the routes check that again whatever this says.
  const canManage = canView && canManageEntries(profile)

  const [data, setData] = useState(null)
  const [sales, setSales] = useState(null) // what api() returned; null until the first answer
  const [raffleIsOpen, setRaffleIsOpen] = useState(false) // one fact only: the route's answer is never kept
  const [setup, setSetup] = useState(null) // eventSetup(): no names, only how many booked
  const [refreshing, setRefreshing] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  const load = useCallback(async () => {
    const res = await getCheckinRoster(id, { locationId: activeLocation?.id })
    if (res.success === false) { setError(res.error || 'Failed to load'); return }
    setError(null)
    setData(res.data)
  }, [id, activeLocation?.id])

  // The sales read (managers only). Started beside the roster read and never
  // awaited by it: it lands in its own card whenever it answers.
  const loadSales = useCallback(() => {
    if (!canManage) return
    getEventSales(id, { locationId: activeLocation?.id })
      .then((res) => setSales(res || { success: false }))
      .catch(() => setSales({ success: false }))
  }, [id, activeLocation?.id, canManage])

  // W19b: is there a raffle open for sales? (Anyone who may see events here:
  // the till is open to them.) Fire-and-settle like the sales read: never
  // awaited, and a failure only hides the raffle link.
  const loadRaffle = useCallback(() => {
    if (!canView) return
    getEventRaffle(id, { locationId: activeLocation?.id })
      .then((res) => setRaffleIsOpen(raffleOpen(res)))
      .catch(() => setRaffleIsOpen(false))
  }, [id, activeLocation?.id, canView])

  // Settles by itself, like the two above. A failed re-read keeps the last good answer.
  const loadSetup = useCallback(() => {
    if (!canView) return undefined
    return getEventSetup(id, { locationId: activeLocation?.id })
      .then((res) => { if (res?.success === true) setSetup(res.data) })
      .catch(() => {})
  }, [id, activeLocation?.id, canView])

  async function onRefresh() { setRefreshing(true); loadSales(); loadRaffle(); loadSetup(); await load(); setRefreshing(false) }

  useFocusEffect(useCallback(() => {
    if (!canView) { setLoading(false); return undefined }
    let alive = true
    setLoading(true)
    load().finally(() => { if (alive) setLoading(false) })
    loadSales()
    loadRaffle()
    loadSetup()
    return () => { alive = false }
  }, [canView, load, loadSales, loadRaffle, loadSetup]))

  // Solo entrants waiting: a number from the sales answer, or null (not known).
  const solos = canManage ? solosWaiting(sales) : null

  // W19b: the door tools. The routes decide again, at the event's studio.
  const showWalkUp = canView && canWalkUp(profile)
  const showRaffle = canView && raffleIsOpen

  const event = data?.event
  const counts = data?.counts

  const own = setup && !editElsewhere(setup) ? setup : null
  const draft = isBareDraft(own)
  const today = studioTodayIso(useLocationZone(setup?.location_id))
  const openEdit = () => router.push(`/events/edit/${id}`)

  const base = Constants.expoConfig?.extra?.apiBaseUrl
  const pageUrl = setup?.public_url || (base && event?.slug ? `${base}/event/${event.slug}` : null)
  function openPublicPage() {
    if (pageUrl) Linking.openURL(pageUrl)
  }

  return (
    <View className="flex-1 bg-un1t-bg">
      <Stack.Screen options={{ title: event?.name || 'Event', headerLeft: () => <BackHeaderLeft label="Events" fallbackHref="/events" />, headerRight: canView && own && !draft ? () => (
        <Pressable onPress={openEdit} accessibilityRole="button" accessibilityLabel="Edit the event" className="min-h-[44px] min-w-[44px] items-end justify-center active:opacity-60">
          <Text className="text-row font-medium text-un1t-accent">Edit</Text>
        </Pressable>
      ) : undefined }} />

      {!canView ? (
        <View className="py-16 items-center px-6">
          <Text className="text-row font-semibold text-un1t-text mt-3">Not available</Text>
          <Text className="text-[15px] text-un1t-subtle text-center mt-1">Events are only shown where they're enabled for you.</Text>
        </View>
      ) : loading && !data ? (
        <View className="flex-1 items-center justify-center"><ActivityIndicator color={colors.accent} /></View>
      ) : error && !data ? (
        <View className="flex-1 items-center justify-center p-6">
          <Text className="text-[15px] text-tone-rose-ink text-center">{error}</Text>
          <Button label="Back" variant="ghost" onPress={() => router.back()} className="mt-2" />
        </View>
      ) : event ? (
        <ScrollView
          contentContainerClassName="px-4 pb-12"
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />}
        >
          {/* The header has the name. */}
          <View className="mb-3 flex-row items-center gap-3">
            <Tag tone="plum">{eventKindLabel(event.kind)}</Tag>
            {own && !draft ? (
              <Text className="flex-1 text-[15px] text-un1t-subtle">
                {eventDateLabel(event.race_date)}{event.start_time ? ` at ${String(event.start_time).slice(0, 5)}` : ''}
              </Text>
            ) : null}
          </View>

          {own ? (
            <EventSaleCard setup={own} today={today} pageUrl={pageUrl} locationId={own.location_id} onChanged={() => { load(); return loadSetup() }} />
          ) : (
          <View className="bg-un1t-surface rounded-2xl p-4 mb-4">
            <MetaRow icon="calendar-outline">
              {eventDateLabel(event.race_date)}{event.start_time ? ` · ${String(event.start_time).slice(0, 5)}` : ''}
            </MetaRow>
            {Number.isFinite(event.capacity) && event.capacity > 0 ? (
              <MetaRow icon="people-outline">
                Capacity {event.capacity} {event.capacity_mode === 'people' ? 'people' : isRaceKind(event.kind) ? 'teams' : 'signups'}
              </MetaRow>
            ) : null}
            <MetaRow icon={event.active === false ? 'pause-circle-outline' : 'checkmark-circle-outline'}>
              {event.active === false ? 'Inactive' : 'Active'}
            </MetaRow>
            {event.slug ? (
              <Pressable onPress={openPublicPage} accessibilityRole="link" className="min-h-[44px] flex-row items-center active:opacity-60">
                <Ionicons name="open-outline" size={18} color={colors.accent} />
                <Text className="text-row font-medium text-un1t-accent ml-2">Public signup page</Text>
              </Pressable>
            ) : null}
          </View>
          )}

          {draft ? <EventDetailsList setup={own} onEdit={openEdit} /> : (
          <>
          {/* Live attendance */}
          <View className="bg-un1t-surface rounded-2xl p-4 mb-4">
            <Text className="text-[15px] text-un1t-subtle mb-0.5">Checked in</Text>
            {counts && counts.expected > 0 ? (
              <Text className="text-[28px] leading-[34px] font-semibold text-un1t-text">{counts.present} <Text className="text-row font-normal text-un1t-subtle">/ {counts.expected} people</Text></Text>
            ) : (
              <Text className="text-[15px] text-un1t-subtle">No one registered yet.</Text>
            )}
          </View>

          {canManage ? <EventSalesCard res={sales} isRace={isRaceKind(event.kind)} /> : null}

          {/* Actions */}
          <Pressable
            onPress={() => router.push(`/races/checkin/${id}`)}
            accessibilityRole="button"
            className="min-h-[52px] rounded-[10px] bg-un1t-accent px-4 py-2 items-center flex-row justify-center mb-2 active:bg-un1t-accent-hover"
          >
            <Ionicons name="checkmark-done-outline" size={18} color={colors.bg} />
            <Text className="shrink text-row font-semibold text-white ml-2">Attendees & check in</Text>
          </Pressable>

          <Pressable
            onPress={() => router.push(`/events/entries/${id}`)}
            accessibilityRole="button"
            className="min-h-[48px] rounded-[10px] bg-un1t-control px-4 py-2 items-center flex-row justify-center mb-2 active:bg-un1t-control-hover"
          >
            <Ionicons name="list-outline" size={18} color={colors.text} />
            <Text className="shrink text-row font-semibold text-un1t-text ml-2">{canManage ? 'Entries: move or cancel' : 'Entries'}</Text>
          </Pressable>

          {/* A manager sees this only when someone is waiting, with the count.
              Without a count (not a manager here, or the count could not be
              read) a race keeps a plain way in to the read-only list. */}
          {(typeof solos === 'number' ? solos > 0 : isRaceKind(event.kind)) ? (
            <Pressable
              onPress={() => router.push(`/events/solos/${id}`)}
              accessibilityRole="button"
              className="min-h-[48px] rounded-[10px] bg-un1t-control px-4 py-2 items-center flex-row justify-center mb-2 active:bg-un1t-control-hover"
            >
              <Ionicons name="person-add-outline" size={18} color={colors.text} />
              <Text className="shrink text-row font-semibold text-un1t-text ml-2">{typeof solos === 'number' ? solosHeading(solos) : 'Solo entrants looking for a team'}</Text>
            </Pressable>
          ) : null}

          {showWalkUp ? (
            <Pressable
              onPress={() => router.push(`/events/walk-up/${id}`)}
              accessibilityRole="button"
              className="min-h-[48px] rounded-[10px] bg-un1t-control px-4 py-2 items-center flex-row justify-center mb-2 active:bg-un1t-control-hover"
            >
              <Ionicons name="qr-code-outline" size={18} color={colors.text} />
              <Text className="shrink text-row font-semibold text-un1t-text ml-2">{WALK_UP_LINK_LABEL}</Text>
            </Pressable>
          ) : null}

          {/* No read the screen already makes says whether anyone is waiting,
              so this is a plain way in, with no count. */}
          {canManage ? (
            <Pressable
              onPress={() => router.push(`/events/waitlist/${id}`)}
              accessibilityRole="button"
              className="min-h-[48px] rounded-[10px] bg-un1t-control px-4 py-2 items-center flex-row justify-center mb-2 active:bg-un1t-control-hover"
            >
              <Ionicons name="hourglass-outline" size={18} color={colors.text} />
              <Text className="shrink text-row font-semibold text-un1t-text ml-2">{WAITLIST_LINK_LABEL}</Text>
            </Pressable>
          ) : null}

          {/* Only when the server said this event has a raffle open for sales. */}
          {showRaffle ? (
            <Pressable
              onPress={() => router.push(`/events/raffle/${id}`)}
              accessibilityRole="button"
              className="min-h-[48px] rounded-[10px] bg-un1t-control px-4 py-2 items-center flex-row justify-center mb-2 active:bg-un1t-control-hover"
            >
              <Ionicons name="ticket-outline" size={18} color={colors.text} />
              <Text className="shrink text-row font-semibold text-un1t-text ml-2">{RAFFLE_LINK_LABEL}</Text>
            </Pressable>
          ) : null}

          {isRaceKind(event.kind) && (
            <Pressable
              onPress={() => router.push(`/races/${id}`)}
              accessibilityRole="button"
              className="min-h-[48px] rounded-[10px] bg-un1t-control px-4 py-2 items-center flex-row justify-center mb-2 active:bg-un1t-control-hover"
            >
              <Ionicons name="flag-outline" size={18} color={colors.text} />
              <Text className="shrink text-row font-semibold text-un1t-text ml-2">Race-day control</Text>
            </Pressable>
          )}
          {own ? <View className="mt-4"><EventDetailsList setup={own} onEdit={openEdit} /></View> : null}
          </>
          )}
        </ScrollView>
      ) : null}
    </View>
  )
}

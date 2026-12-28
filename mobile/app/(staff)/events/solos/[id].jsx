// W19 — solo entrants waiting for a team ("Find me a team"), on the phone.
// Everyone who can open events sees who is waiting; a manager can place one
// in an existing team.
//
// The list is GET /api/events/[id]/teams (the staff web Teams page's own read)
// and placing is the web's own POST /api/registrations/[id]/place: it copies
// the person onto the team, marks their own entry "placed", emails them, and
// refuses what the web refuses (not paid, already placed, a team that is not a
// confirmed entry). Nothing un-places, so the confirm step says so.
//
// Not here: pairing solos into a NEW team (a name to type, a wave to choose, a
// full wave to override). That stays on the web's Teams page.
import { useState, useCallback, useMemo, useRef } from 'react'
import { View, ScrollView, Pressable, RefreshControl, ActivityIndicator } from 'react-native'
import { Text } from '../../../../components/ui/Text'
import { useLocalSearchParams, Stack, useFocusEffect } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { useAuth } from '../../../../lib/auth-context'
import { canMobile } from '../../../../lib/permissions'
import BackHeaderLeft from '../../../../components/BackHeaderLeft'
import { Notice, Chip, ConfirmBlock } from '../../../../components/EventToolBits'
import { getEventEntries, placeSolo } from '../../../../lib/event-tools-api'
import { canManageEntries, listLoadError, buildSolosView, teamsForSolo, solosHeading, placeConfirm, placeOutcome } from '../../../../lib/event-entries'
import { colors } from '../../../../lib/colors'

function TeamRow({ team, showTime, onPress }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={[team.name, `${team.people} people`, showTime ? team.time : null].filter(Boolean).join(', ')}
      className="flex-row items-center justify-between px-3 py-2 min-h-[48px] rounded-[10px] bg-white mt-2 active:bg-un1t-control-hover"
    >
      <Text className="text-row font-medium text-un1t-text flex-1" numberOfLines={2}>{team.name}</Text>
      <Text className="text-[15px] text-un1t-subtle ml-2">{[showTime ? team.time : null, `${team.people} on it`].filter(Boolean).join(' · ')}</Text>
    </Pressable>
  )
}

export default function MobileEventSolos() {
  const { id } = useLocalSearchParams()
  const { profile, activeLocation } = useAuth()
  const canView = canMobile(profile, 'races', activeLocation)
  const canManage = canView && canManageEntries(profile)
  const locationId = activeLocation?.id

  const [entries, setEntries] = useState(null) // null = not read yet
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(null)
  const [notice, setNotice] = useState(null)
  const [soloId, setSoloId] = useState(null)
  const [teamId, setTeamId] = useState(null)
  const [busy, setBusy] = useState(false)
  // State is not read back until the next render: this stops a double tap.
  const inFlight = useRef(false)

  const load = useCallback(async () => {
    const res = await getEventEntries(id, { locationId })
    if (res?.success !== true || !Array.isArray(res.data)) {
      setError(listLoadError(res, 'the list'))
      return
    }
    setError(null)
    setEntries(res.data)
  }, [id, locationId])

  useFocusEffect(useCallback(() => {
    if (!canView) { setLoading(false); return }
    setLoading(true)
    load().finally(() => setLoading(false))
  }, [canView, load]))

  const view = useMemo(() => buildSolosView(entries), [entries])
  const solo = soloId ? view.solos.find((s) => s.id === soloId) || null : null
  const team = solo && teamId ? view.teams.find((t) => t.id === teamId) || null : null
  const offered = solo ? teamsForSolo(solo, view.teams) : null

  async function onRefresh() { setRefreshing(true); await load(); setRefreshing(false) }

  function close() {
    if (inFlight.current) return
    setSoloId(null); setTeamId(null)
  }

  async function confirmPlace() {
    if (!solo || !team || inFlight.current) return
    inFlight.current = true
    setBusy(true)
    let outcome = null
    try {
      let res = null
      try {
        res = await placeSolo(solo.id, { teamRegistrationId: team.id, locationId })
      } catch {
        res = null
      }
      outcome = placeOutcome(res, { name: solo.name, team: team.name })
      // The list is read again from the server before the answer is shown.
      await load()
    } finally {
      // Always given back, whatever threw: the buttons must never stay dead.
      inFlight.current = false
      setBusy(false)
    }
    setNotice(outcome)
    close()
  }

  return (
    <View className="flex-1 bg-un1t-bg">
      <Stack.Screen options={{ title: 'Looking for a team', headerLeft: () => <BackHeaderLeft label="Event" fallbackHref={`/events/${id}`} /> }} />

      {!canView ? (
        <View className="py-16 items-center px-6">
          <Text className="text-row font-semibold text-un1t-text mt-3">Not available</Text>
          <Text className="text-[15px] text-un1t-subtle text-center mt-1">This is only shown where events are enabled for you.</Text>
        </View>
      ) : solo && canManage ? (
        <ScrollView contentContainerClassName="px-4 pb-12">
          <Pressable onPress={close} disabled={busy} accessibilityRole="button" className="flex-row items-center min-h-[44px] mb-2 active:opacity-60">
            <Ionicons name="chevron-back" size={18} color={colors.accent} />
            <Text className="text-row font-medium text-un1t-accent ml-1">Everyone waiting</Text>
          </Pressable>

          {team ? (
            <ConfirmBlock confirm={placeConfirm(solo.reg, team.reg)} busy={busy} onConfirm={confirmPlace} onBack={() => setTeamId(null)} />
          ) : (
            <View className="bg-un1t-surface rounded-2xl p-4">
              <Text className="text-section font-semibold text-un1t-text" accessibilityRole="header">Place {solo.name} in which team?</Text>
              {solo.email ? <Text className="text-[15px] text-un1t-subtle mt-1" selectable>{solo.email}</Text> : null}
              <Text className="text-[15px] text-un1t-subtle mt-1">{[solo.time || 'No time', solo.paid].join(' · ')}</Text>
              {offered.sameTime.length === 0 && offered.otherTimes.length === 0 ? (
                <Text className="text-[15px] text-un1t-text mt-3">There is no confirmed team on this event to join yet.</Text>
              ) : null}
              {offered.sameTime.length > 0 ? (
                <View className="mt-3">
                  <Text className="text-[15px] font-medium text-un1t-text">Same time</Text>
                  {offered.sameTime.map((t) => <TeamRow key={t.id} team={t} showTime={false} onPress={() => setTeamId(t.id)} />)}
                </View>
              ) : null}
              {offered.otherTimes.length > 0 ? (
                <View className="mt-3">
                  <Text className="text-[15px] font-medium text-un1t-text">Other times</Text>
                  {offered.otherTimes.map((t) => <TeamRow key={t.id} team={t} showTime onPress={() => setTeamId(t.id)} />)}
                </View>
              ) : null}
            </View>
          )}
        </ScrollView>
      ) : (
        <>
          <Notice notice={notice} onDismiss={() => setNotice(null)} />
          <ScrollView
            contentContainerClassName="px-4 py-3 pb-10"
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />}
          >
            {error ? (
              <View className="bg-tone-rose rounded-2xl p-4 mb-3" accessibilityRole="alert">
                <Text className="text-tone-rose-ink text-[15px]">{error}</Text>
                {entries ? <Text className="text-tone-rose-ink text-[15px] mt-1">This list may be out of date. Pull down to try again.</Text> : null}
              </View>
            ) : null}

            {loading && !entries ? (
              <View className="py-12 items-center"><ActivityIndicator color={colors.accent} /></View>
            ) : !entries ? null : view.solos.length === 0 ? (
              <View className="items-center px-6 py-16">
                <Ionicons name="people-outline" size={28} color={colors.subtle} />
                <Text className="text-[15px] text-un1t-subtle text-center mt-2">Nobody is waiting for a team.</Text>
                {view.capNote ? <Text className="text-[15px] text-un1t-text text-center mt-2">{view.capNote}</Text> : null}
              </View>
            ) : (
              <View>
                <Text className="text-section font-semibold text-un1t-text mb-1" accessibilityRole="header">{solosHeading(view.solos.length)}</Text>
                {view.capNote ? <Text className="text-[15px] text-un1t-text mb-2">{view.capNote}</Text> : null}
                {view.solos.map((s, i) => (
                  <Pressable
                    key={s.id}
                    onPress={() => { if (canManage) { setTeamId(null); setSoloId(s.id) } }}
                    disabled={!canManage}
                    accessibilityRole={canManage ? 'button' : 'text'}
                    accessibilityLabel={[s.name, s.time || 'no time', s.paid].join(', ')}
                    className={`py-3 min-h-[56px] flex-row items-center gap-2 ${i > 0 ? 'border-t border-un1t-border' : ''} ${canManage ? 'active:bg-un1t-surface' : ''}`}
                  >
                    <View className="flex-1 min-w-0">
                      <Text className="text-row font-medium text-un1t-text" numberOfLines={2}>{s.name}</Text>
                      <Text className="mt-0.5 text-[15px] text-un1t-subtle" numberOfLines={1}>{s.time || 'No time'}</Text>
                    </View>
                    <Chip label={s.paid} tone={s.paidOk ? 'ok' : 'warn'} />
                    {canManage ? <Ionicons name="chevron-forward" size={18} color={colors.subtle} /> : null}
                  </Pressable>
                ))}
                <Text className="text-[15px] text-un1t-subtle mt-3">
                  {canManage
                    ? 'Tap someone to place them in a team. To pair solo entrants into a new team, use Teams on the web.'
                    : 'A manager places solo entrants in teams.'}
                </Text>
              </View>
            )}
          </ScrollView>
        </>
      )}
    </View>
  )
}

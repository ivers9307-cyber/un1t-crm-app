// EVENT-CHECKIN.C — mobile per-person event check-in, for every kind of
// event. Reuses the `races` permission; reached from an event's "Attendees &
// check in" button and from a race's control board. Tap a person to mark
// present / undo, or "Check in all" for an entry. The roster comes from
// GET /api/events/[id]/checkin.
//
// W18 — every tap ends in a worded answer (lib/event-door.js): a request that
// failed puts the row back and says why. The list shows each person's payment
// label, filters by all / not in / in, and groups by session when the event
// has more than one. Entries that cannot come in (`others`) are found by
// search and are never tappable.
import { useState, useCallback, useMemo, useRef } from 'react'
import { View, ScrollView, Pressable, RefreshControl, ActivityIndicator } from 'react-native'
import { Text, TextInput } from '../../../../components/ui/Text'
import Notice from '../../../../components/ui/Notice'
import SectionTitle from '../../../../components/ui/SectionTitle'
import Tag from '../../../../components/ui/Tag'
import { useLocalSearchParams, Stack, useFocusEffect, useRouter } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { useAuth } from '../../../../lib/auth-context'
import { useEventSide } from '../../../../lib/event-side'
import { useStudioZone } from '../../../../lib/use-studio-zone'
import BackHeaderLeft from '../../../../components/BackHeaderLeft'
import { getCheckinRoster, checkInMember, undoCheckInMember, checkInWholeTeam } from '../../../../lib/event-checkin-api'
import { doorOutcome, undoOutcome, teamOutcome, checkedInAtLabel, payChip, buildDoorView, findOthers, createTapClock, DOOR_FILTERS } from '../../../../lib/event-door'
import { choiceClasses, choiceTextClasses } from '../../../../lib/ui-styles'
import { colors } from '../../../../lib/colors'

// A tone is a colour AND an icon, and the words say it too.
const NOTICE = {
  ok: { box: 'bg-tone-mint', text: 'text-tone-mint-ink', icon: 'checkmark-circle', color: colors.tone.mint.ink },
  warn: { box: 'bg-tone-apricot', text: 'text-tone-apricot-ink', icon: 'alert-circle', color: colors.tone.apricot.ink },
  bad: { box: 'bg-tone-rose', text: 'text-tone-rose-ink', icon: 'close-circle', color: colors.tone.rose.ink },
}
const CHIP = { ok: 'mint', bad: 'rose' }

function Chip({ label, tone }) {
  return <Tag tone={CHIP[tone] || 'neutral'} className="ml-2 self-center">{label}</Tag>
}

export default function MobileEventCheckin() {
  const { id } = useLocalSearchParams()
  const router = useRouter()
  const { activeLocation } = useAuth()
  // HOSTAPP.1 — `mine`: an event of the host this person is linked to.
  const { mine, canView, q } = useEventSide()
  // The list is opened from the active studio's events, and the roster answer
  // names no studio: the active studio's clock is the event's.
  const zone = useStudioZone()

  const [event, setEvent] = useState(null)
  const [registrations, setRegistrations] = useState([])
  const [others, setOthers] = useState([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(null)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const [busy, setBusy] = useState({})
  const [notice, setNotice] = useState(null) // the last tap's answer: { tone, title, detail }
  // `busy` is state, so a second tap before the re-render still reads the old
  // one: this is what stops a double tap sending twice (or checking in, then
  // straight back out).
  const inFlight = useRef(new Set())
  // A roster read that set off before a tap finished may hold that row as it
  // was: its answer is not put on screen, and the list is asked for once more.
  const tapClock = useRef(null)
  if (!tapClock.current) tapClock.current = createTapClock()

  const load = useCallback(async () => {
    let res = null
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const mark = tapClock.current.mark()
      const answer = await getCheckinRoster(id, { locationId: activeLocation?.id, mine })
      if (!tapClock.current.isStale(mark)) { res = answer; break }
    }
    if (!res) return // taps kept finishing under it: the rows they set stand
    if (res.success === false) { setError(res.error || 'Failed to load'); return }
    setError(null)
    setEvent(res.data?.event || null)
    setRegistrations(Array.isArray(res.data?.registrations) ? res.data.registrations : [])
    setOthers(Array.isArray(res.data?.others) ? res.data.others : [])
  }, [id, activeLocation?.id, mine])

  useFocusEffect(useCallback(() => {
    if (!canView) { setLoading(false); return }
    setLoading(true)
    load().finally(() => setLoading(false))
  }, [canView, load]))

  async function onRefresh() { setRefreshing(true); await load(); setRefreshing(false) }

  const isRace = event?.isRace !== false
  const view = useMemo(() => buildDoorView(registrations, { filter, query }), [registrations, filter, query])
  const notOnList = useMemo(() => findOthers(others, query), [others, query])
  const searching = query.trim().length > 0
  const filterCount = { all: view.expected, out: view.expected - view.present, in: view.present }

  function patchMember(regId, memberId, patch) {
    setRegistrations((prev) => prev.map((r) => r.id !== regId ? r : {
      ...r, team: { ...r.team, team_members: r.team.team_members.map((m) => m.id === memberId ? { ...m, ...patch } : m) },
    }))
  }
  function patchTeam(regId, checked_in) {
    setRegistrations((prev) => prev.map((r) => r.id !== regId ? r : {
      ...r, team: { ...r.team, team_members: r.team.team_members.map((m) => ({ ...m, checked_in })) },
    }))
  }

  async function toggleMember(regId, member) {
    if (inFlight.current.has(member.id) || inFlight.current.has(regId)) return
    inFlight.current.add(member.id)
    const next = !member.checked_in
    setBusy((b) => ({ ...b, [member.id]: true }))
    patchMember(regId, member.id, { checked_in: next })
    try {
      let res = null
      try {
        res = next
          ? await checkInMember(id, { teamMemberId: member.id, registrationId: regId, locationId: activeLocation?.id, mine })
          : await undoCheckInMember(id, { teamMemberId: member.id, registrationId: regId, locationId: activeLocation?.id, mine })
      } catch {
        res = null
      }
      // Only an answer that says it landed keeps the row as tapped, and then
      // the row is set to what the server now holds (a roster read may have
      // landed in between). Anything else puts it back.
      if (res?.success === true) {
        patchMember(regId, member.id, next
          ? { checked_in: true, ...(res.data?.checked_in_at ? { checked_in_at: res.data.checked_in_at } : {}) }
          : { checked_in: false, checked_in_at: null })
      } else {
        patchMember(regId, member.id, { checked_in: !next })
      }
      setNotice(next
        ? doorOutcome(res, { name: member.name, at: checkedInAtLabel(res?.data?.checked_in_at, zone) })
        : undoOutcome(res, { name: member.name }))
    } finally {
      tapClock.current.tapDone()
      inFlight.current.delete(member.id)
      setBusy((b) => ({ ...b, [member.id]: false }))
    }
  }

  async function checkTeam(reg) {
    const members = reg.team.team_members
    if (inFlight.current.has(reg.id) || members.some((m) => inFlight.current.has(m.id))) return
    inFlight.current.add(reg.id)
    const prev = members.map((m) => ({ id: m.id, checked_in: m.checked_in }))
    setBusy((b) => ({ ...b, [reg.id]: true }))
    patchTeam(reg.id, true)
    try {
      let res = null
      try {
        res = await checkInWholeTeam(id, { registrationId: reg.id, locationId: activeLocation?.id, mine })
      } catch {
        res = null
      }
      if (res?.success === true) {
        patchTeam(reg.id, true) // what the server now holds, whatever a read in between showed
      } else {
        setRegistrations((cur) => cur.map((r) => r.id !== reg.id ? r : {
          ...r, team: { ...r.team, team_members: r.team.team_members.map((m) => {
            const was = prev.find((p) => p.id === m.id); return was ? { ...m, checked_in: was.checked_in } : m
          }) },
        }))
      }
      setNotice(teamOutcome(res, { label: isRace && members.length > 1 ? reg.team.name : `${members.length} people` }))
    } finally {
      tapClock.current.tapDone()
      inFlight.current.delete(reg.id)
      setBusy((b) => ({ ...b, [reg.id]: false }))
    }
  }

  const noticeLook = notice ? (NOTICE[notice.tone] || NOTICE.bad) : null

  return (
    <View className="flex-1 bg-un1t-bg">
      <Stack.Screen options={{
        title: 'Check-in',
        headerLeft: () => <BackHeaderLeft label="Back" fallbackHref={mine ? `/events/mine/${id}` : `/events/${id}`} />,
        headerRight: () => (canView ? (
          <Pressable onPress={() => router.push(`/races/scan${q}`)} hitSlop={12} accessibilityRole="button" accessibilityLabel="Scan a ticket" className="min-h-[44px] min-w-[44px] active:opacity-60 flex-row items-center justify-center">
            <Ionicons name="scan-outline" size={20} color={colors.accent} />
            <Text className="text-un1t-accent text-row font-medium ml-1">Scan</Text>
          </Pressable>
        ) : null),
      }} />

      {!canView ? (
        <View className="py-16 items-center px-6">
          <Text className="text-row font-semibold text-un1t-text mt-3">Not available</Text>
          <Text className="text-[15px] text-un1t-subtle text-center mt-1">Check-in is only available where events are enabled for you.</Text>
        </View>
      ) : (
        <>
          <View className="px-4 pb-3 flex-row items-center justify-between">
            <Text className="text-row font-semibold text-un1t-text flex-1" numberOfLines={2}>{event?.name || 'Event'}</Text>
            <View className="flex-row items-center ml-3" accessible accessibilityLabel={`${view.present} of ${view.expected} checked in`}>
              <Ionicons name="people-outline" size={18} color={colors.subtle} />
              <Text className="text-section font-semibold text-un1t-text ml-1.5">{view.present} / {view.expected}</Text>
            </View>
          </View>

          <View className="px-4">
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder={isRace ? 'Search name, email or team…' : 'Search name or email…'}
              placeholderTextColor={colors.subtle}
              accessibilityLabel="Search attendees"
              className="min-h-[46px] bg-white border border-un1t-border rounded-[10px] px-3 py-2 text-[16px] text-un1t-text"
            />
            <View className="flex-row mt-2" accessibilityRole="tablist">
              {DOOR_FILTERS.map((f, i) => {
                const on = filter === f.key
                return (
                  <Pressable
                    key={f.key}
                    onPress={() => setFilter(f.key)}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: on }}
                    className={`${choiceClasses({ active: on })} flex-1 active:opacity-70 ${i > 0 ? 'ml-2' : ''}`}
                  >
                    <Text className={`text-center ${choiceTextClasses({ active: on })}`}>{f.label} {filterCount[f.key]}</Text>
                  </Pressable>
                )
              })}
            </View>
          </View>

          {notice ? (
            <View
              accessibilityRole="alert"
              accessibilityLiveRegion="polite"
              className={`mx-4 mt-3 pl-4 rounded-2xl flex-row items-center ${noticeLook.box}`}
            >
              <Ionicons name={noticeLook.icon} size={26} color={noticeLook.color} />
              <View className="flex-1 ml-2 py-3">
                <Text className={`text-section font-semibold ${noticeLook.text}`}>{notice.title}</Text>
                {notice.detail ? <Text className={`text-[15px] mt-0.5 ${noticeLook.text}`}>{notice.detail}</Text> : null}
              </View>
              <Pressable onPress={() => setNotice(null)} accessibilityRole="button" accessibilityLabel="Dismiss" className="w-[48px] min-h-[48px] items-center justify-center active:opacity-60">
                <Ionicons name="close" size={20} color={noticeLook.color} />
              </Pressable>
            </View>
          ) : null}

          <ScrollView
            contentContainerClassName="px-4 py-3 pb-10"
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />}
          >
            {error && <Notice tone="rose" className="mb-3">{error}</Notice>}

            {loading && !registrations.length ? (
              <View className="py-12 items-center"><ActivityIndicator color={colors.accent} /></View>
            ) : view.shown === 0 ? (
              <View className={`items-center px-6 ${notOnList.length ? 'py-6' : 'py-16'}`}>
                <Ionicons name="people-outline" size={28} color={colors.subtle} />
                <Text className="text-[15px] text-un1t-subtle text-center mt-2">
                  {searching ? 'No attendees match your search.'
                    : view.expected === 0 ? 'No attendees yet.'
                    : filter === 'out' ? 'Everyone is in.'
                    : filter === 'in' ? 'Nobody is checked in yet.'
                    : 'No attendees yet.'}
                </Text>
              </View>
            ) : view.groups.map((g) => {
              if (view.grouped && searching && g.entries.length === 0) return null
              const done = g.expected > 0 && g.present === g.expected
              return (
                <View key={g.key}>
                  {view.grouped ? (
                    <View className="flex-row items-center justify-between mt-3 mb-1" accessibilityRole="header">
                      <Text className="text-section font-semibold text-un1t-text flex-1" numberOfLines={2}>{g.title}</Text>
                      <Text className={`text-[15px] ml-2 ${done ? 'font-semibold text-tone-mint-ink' : 'text-un1t-subtle'}`}>
                        {done ? `All ${g.expected} in` : `${g.present} of ${g.expected} in`}
                      </Text>
                    </View>
                  ) : null}
                  {g.entries.map(({ reg, members }) => {
                    const everyone = reg.team?.team_members || []
                    const allIn = everyone.length > 0 && everyone.every((m) => m.checked_in)
                    const showName = isRace && everyone.length > 1
                    const teamBusy = !!busy[reg.id]
                    return (
                      <View key={reg.id} className="border-b border-un1t-border pt-2 pb-3">
                        <View className="flex-row items-center justify-between mb-1">
                          <View className="flex-1 min-w-0">
                            {showName ? <Text className="text-row font-semibold text-un1t-text" numberOfLines={2}>{reg.team?.name}</Text> : null}
                            {!view.grouped && reg.wave_label ? <Text className="text-[15px] text-un1t-subtle">{reg.wave_label}</Text> : null}
                          </View>
                          {everyone.length > 1 ? (
                            <Pressable
                              onPress={() => checkTeam(reg)}
                              disabled={allIn || teamBusy}
                              accessibilityRole="button"
                              accessibilityState={{ disabled: allIn || teamBusy }}
                              className="px-3 min-h-[44px] justify-center rounded-[10px] bg-un1t-control ml-2 active:bg-un1t-control-hover"
                            >
                              <Text className={`text-[15px] font-semibold ${allIn || teamBusy ? 'text-un1t-disabled-text' : 'text-un1t-text'}`}>{allIn ? 'All in' : 'Check in all'}</Text>
                            </Pressable>
                          ) : null}
                        </View>
                        {members.map((m) => {
                          const chip = payChip(m.pay)
                          return (
                            <Pressable
                              key={m.id}
                              onPress={() => toggleMember(reg.id, m)}
                              disabled={!!busy[m.id] || teamBusy}
                              accessibilityRole="checkbox"
                              accessibilityState={{ checked: !!m.checked_in, busy: !!busy[m.id] }}
                              accessibilityLabel={[m.name, m.checked_in ? 'checked in' : 'not checked in', chip?.label].filter(Boolean).join(', ')}
                              className={`flex-row items-center justify-between px-3 py-2 min-h-[52px] rounded-[10px] mt-1.5 active:opacity-70 ${m.checked_in ? 'bg-tone-mint' : 'bg-un1t-surface'}`}
                            >
                              <Text className={`flex-1 text-row font-medium ${m.checked_in ? 'text-tone-mint-ink' : 'text-un1t-text'}`} numberOfLines={2}>{m.name}</Text>
                              {chip ? <Chip label={chip.label} tone={chip.tone} /> : null}
                              <View className={`w-7 h-7 rounded-full items-center justify-center ml-2 ${m.checked_in ? 'bg-un1t-accent' : 'border-2 border-un1t-subtle bg-white'}`}>
                                {m.checked_in ? <Ionicons name="checkmark" size={18} color={colors.bg} /> : null}
                              </View>
                            </Pressable>
                          )
                        })}
                      </View>
                    )
                  })}
                </View>
              )
            })}

            {notOnList.length > 0 ? (
              <View className="mt-3">
                <SectionTitle className="mt-2">Not on the door list</SectionTitle>
                <Text className="text-[15px] text-un1t-subtle mt-0.5 mb-1">These entries cannot be checked in.</Text>
                {notOnList.map(({ key, reg, member, label }) => (
                  <View key={key} className="flex-row items-center py-2 min-h-[52px] border-t border-un1t-border">
                    <View className="flex-1 min-w-0">
                      <Text className="text-row text-un1t-text" numberOfLines={2}>{member.name}</Text>
                      {isRace && reg.team?.name && reg.team.name !== member.name ? <Text className="text-[15px] text-un1t-subtle" numberOfLines={1}>{reg.team.name}</Text> : null}
                    </View>
                    <Chip label={label} tone="bad" />
                  </View>
                ))}
              </View>
            ) : null}
          </ScrollView>
        </>
      )}
    </View>
  )
}

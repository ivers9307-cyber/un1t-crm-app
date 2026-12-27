// W19 — an event's entries on the phone: find an entry, then (managers) move
// it to another time of the same event or cancel it.
//
// The list is GET /api/events/[id]/teams, the staff web Teams page's own read.
// Both actions call the web's own routes (lib/event-tools-api.js) and every
// rule is theirs: who may do it, room in the new time, what cannot be moved or
// cancelled. Neither refunds or charges anything; refunds are made from Orders
// on the web, and the confirm step says so.
//
// Every action has a confirm step that names the entry and the effect, ends in
// a worded answer (lib/event-entries.js), and is followed by a fresh read of
// the list from the server: nothing on screen is changed by hand.
import { useState, useCallback, useMemo, useRef } from 'react'
import { View, ScrollView, Pressable, RefreshControl, ActivityIndicator } from 'react-native'
import { Text, TextInput } from '../../../../components/ui/Text'
import { useLocalSearchParams, Stack, useFocusEffect } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { useAuth } from '../../../../lib/auth-context'
import { canMobile } from '../../../../lib/permissions'
import BackHeaderLeft from '../../../../components/BackHeaderLeft'
import { Notice, Chip, ConfirmBlock } from '../../../../components/EventToolBits'
import { getEventEntries, getMoveTargets, moveEntry, cancelEntry } from '../../../../lib/event-tools-api'
import {
  canManageEntries, buildEntriesView, listLoadError, entryActions, entryName,
  cancelConfirm, cancelOutcome, moveChoices, moveConfirm, moveNotifyLabel, moveOutcome, OTHER_DATES_NOTE,
} from '../../../../lib/event-entries'
import { colors } from '../../../../lib/colors'

export default function MobileEventEntries() {
  const { id } = useLocalSearchParams()
  const { profile, activeLocation } = useAuth()
  const canView = canMobile(profile, 'races', activeLocation)
  const canManage = canView && canManageEntries(profile)
  const locationId = activeLocation?.id

  const [entries, setEntries] = useState(null) // null = not read yet
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(null)
  const [query, setQuery] = useState('')
  const [notice, setNotice] = useState(null)

  const [selectedId, setSelectedId] = useState(null)
  const [step, setStep] = useState('actions') // 'actions' | 'cancel' | 'times' | 'move'
  const [choices, setChoices] = useState(null) // moveChoices(), null while loading
  const [choice, setChoice] = useState(null) // the time picked
  const [notify, setNotify] = useState(true)
  const [force, setForce] = useState(false)
  const [busy, setBusy] = useState(false)
  // `busy` is state, so a second tap before the re-render still reads the old
  // one: this is what stops a double tap sending twice.
  const inFlight = useRef(false)
  const targetsAsk = useRef(0)

  const load = useCallback(async () => {
    const res = await getEventEntries(id, { locationId })
    if (res?.success !== true || !Array.isArray(res.data)) {
      setError(listLoadError(res, 'entries'))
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

  const view = useMemo(() => buildEntriesView(entries, { query }), [entries, query])
  const selected = useMemo(() => (selectedId ? buildEntriesView(entries).rows.find((r) => r.id === selectedId) || null : null), [entries, selectedId])

  async function onRefresh() { setRefreshing(true); await load(); setRefreshing(false) }

  function open(rowId) {
    targetsAsk.current += 1
    setSelectedId(rowId)
    setStep('actions'); setChoices(null); setChoice(null); setNotify(true); setForce(false)
  }
  function close() {
    if (inFlight.current) return
    targetsAsk.current += 1
    setSelectedId(null)
    setStep('actions'); setChoices(null); setChoice(null); setForce(false)
  }

  async function startMove() {
    if (!selected || inFlight.current) return
    setStep('times'); setChoices(null); setChoice(null); setForce(false); setNotify(true)
    // Only the latest ask is put on screen: an answer for an entry the person
    // has since left must not land under another entry.
    const ask = ++targetsAsk.current
    const res = await getMoveTargets(selected.id, { locationId })
    if (ask === targetsAsk.current) setChoices(moveChoices(res))
  }

  async function confirmCancel() {
    if (!selected || inFlight.current) return
    inFlight.current = true
    setBusy(true)
    const name = entryName(selected.reg)
    let res = null
    try {
      try {
        res = await cancelEntry(selected.id, { locationId })
      } catch {
        res = null
      }
      // Whatever the answer, the list is read again from the server before the
      // answer is shown: the screen never marks an entry cancelled by itself.
      await load()
    } finally {
      // Always given back, whatever threw: the buttons must never stay dead.
      inFlight.current = false
      setBusy(false)
    }
    setNotice(cancelOutcome(res, { name }))
    close()
  }

  async function confirmMove() {
    if (!selected || !choice || choices?.state !== 'ok' || inFlight.current) return
    inFlight.current = true
    setBusy(true)
    const name = entryName(selected.reg)
    let outcome = null
    try {
      let res = null
      try {
        res = await moveEntry(selected.id, { targetEventId: choices.eventId, targetWaveId: choice.id, notify, force, locationId })
      } catch {
        res = null
      }
      outcome = moveOutcome(res, { name, to: choice.text, notify })
      // A full time moved nothing: there is nothing new to read.
      if (outcome.kind !== 'wave_full') await load()
    } finally {
      inFlight.current = false
      setBusy(false)
    }
    if (!outcome) return
    if (outcome.kind === 'wave_full') {
      // The same confirm comes back saying the time is full, and the button
      // now says "Move anyway" (the web's own second step).
      setChoice({ ...choice, left: outcome.spotsLeft })
      setForce(true)
      return
    }
    setNotice(outcome)
    close()
  }

  const actions = selected ? entryActions(selected.reg, { canManage }) : null
  const searching = query.trim().length > 0

  return (
    <View className="flex-1 bg-un1t-bg">
      <Stack.Screen options={{ title: 'Entries', headerLeft: () => <BackHeaderLeft label="Event" fallbackHref={`/events/${id}`} /> }} />

      {!canView ? (
        <View className="py-16 items-center px-6">
          <Text className="text-base font-semibold text-un1t-text mt-3">Not available</Text>
          <Text className="text-[13px] text-un1t-subtle text-center mt-1">Entries are only shown where events are enabled for you.</Text>
        </View>
      ) : selected ? (
        <ScrollView contentContainerClassName="px-4 py-4 pb-12" keyboardShouldPersistTaps="handled">
          <Pressable onPress={close} disabled={busy} accessibilityRole="button" className="flex-row items-center min-h-[44px] mb-2 active:opacity-60">
            <Ionicons name="chevron-back" size={18} color={colors.accent} />
            <Text className="text-sm text-un1t-accent-hover ml-1">All entries</Text>
          </Pressable>

          {step === 'actions' ? (
            <View className="bg-white border border-un1t-border rounded-2xl p-4">
              <View className="flex-row items-center">
                <Text className="text-base font-semibold text-un1t-text flex-1" numberOfLines={2}>{selected.name}</Text>
                <Chip label={selected.chip.label} tone={selected.chip.tone} />
              </View>
              {selected.email ? <Text className="text-sm text-un1t-subtle mt-1" selectable>{selected.email}</Text> : null}
              <Text className="text-sm text-un1t-subtle mt-1">{selected.sub}</Text>
              {selected.placedInto ? <Text className="text-sm text-un1t-subtle mt-1">Placed in team {selected.placedInto}</Text> : null}
              {actions?.why ? <Text className="text-sm text-un1t-text mt-3">{actions.why}</Text> : null}
              {actions?.move ? (
                <Pressable onPress={startMove} accessibilityRole="button" className="mt-4 min-h-[48px] rounded-xl items-center justify-center flex-row border border-un1t-border active:opacity-60">
                  <Ionicons name="swap-horizontal-outline" size={18} color={colors.text} />
                  <Text className="text-base font-semibold text-un1t-text ml-2">Move to another time</Text>
                </Pressable>
              ) : null}
              {actions?.cancel ? (
                <Pressable onPress={() => setStep('cancel')} accessibilityRole="button" className="mt-2 min-h-[48px] rounded-xl items-center justify-center flex-row border border-un1t-border bg-un1t-bg active:opacity-60">
                  <Ionicons name="close-circle-outline" size={18} color={colors.danger} />
                  <Text className="text-base font-semibold text-un1t-danger ml-2">Cancel entry</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}

          {step === 'cancel' ? (
            <ConfirmBlock confirm={cancelConfirm(selected.reg)} busy={busy} onConfirm={confirmCancel} onBack={() => setStep('actions')} />
          ) : null}

          {step === 'times' ? (
            <View className="bg-white border border-un1t-border rounded-2xl p-4">
              <Text className="text-base font-semibold text-un1t-text" accessibilityRole="header">Move {selected.name} to which time?</Text>
              {!choices ? (
                <View className="py-6 items-center"><ActivityIndicator color={colors.subtle} /></View>
              ) : choices.state !== 'ok' ? (
                <Text className="text-sm text-un1t-text mt-3">{choices.note}</Text>
              ) : (
                <View className="mt-2">
                  {choices.times.map((t) => (
                    <Pressable
                      key={t.id}
                      onPress={() => { setChoice(t); setForce(false); setStep('move') }}
                      disabled={t.current}
                      accessibilityRole="button"
                      accessibilityState={{ disabled: t.current }}
                      accessibilityLabel={`${t.text}, ${t.hint}`}
                      className={`flex-row items-center justify-between px-3 min-h-[48px] rounded-xl border border-un1t-border mt-2 ${t.current ? 'opacity-50' : 'active:opacity-60'}`}
                    >
                      <Text className="text-base text-un1t-text flex-1" numberOfLines={1}>{t.text}</Text>
                      <Text className="text-sm text-un1t-subtle ml-2">{t.hint}</Text>
                    </Pressable>
                  ))}
                  <Text className="text-[13px] text-un1t-subtle mt-3">{OTHER_DATES_NOTE}</Text>
                </View>
              )}
              <Pressable onPress={() => setStep('actions')} accessibilityRole="button" className="mt-3 min-h-[48px] rounded-xl items-center justify-center border border-un1t-border active:opacity-60">
                <Text className="text-base text-un1t-text">Back</Text>
              </Pressable>
            </View>
          ) : null}

          {step === 'move' && choice ? (
            <ConfirmBlock
              confirm={moveConfirm(selected.reg, choice, { notify, leadFirstName: choices?.leadFirstName, force })}
              busy={busy}
              onConfirm={confirmMove}
              onBack={() => { setForce(false); setStep('times') }}
            >
              <Pressable
                onPress={() => setNotify((v) => !v)}
                disabled={busy}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: notify, disabled: busy }}
                className="flex-row items-center min-h-[48px] mt-3 active:opacity-60"
              >
                <View className={`w-6 h-6 rounded-md items-center justify-center ${notify ? 'bg-un1t-accent' : 'border border-un1t-border'}`}>
                  {notify ? <Ionicons name="checkmark" size={16} color={colors.bg} /> : null}
                </View>
                <Text className="text-sm text-un1t-text ml-3 flex-1">{moveNotifyLabel(choices?.leadFirstName)}</Text>
              </Pressable>
            </ConfirmBlock>
          ) : null}
        </ScrollView>
      ) : (
        <>
          <View className="px-4 pt-3">
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Find by name, email or team"
              placeholderTextColor={colors.subtle}
              accessibilityLabel="Find an entry"
              autoCapitalize="none"
              autoCorrect={false}
              className="bg-white border border-un1t-border rounded-xl px-3 py-2 text-sm text-un1t-text"
            />
          </View>

          <Notice notice={notice} onDismiss={() => setNotice(null)} />

          <ScrollView
            contentContainerClassName="px-4 py-3 pb-10"
            keyboardShouldPersistTaps="handled"
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.text} />}
          >
            {error ? (
              <View className="bg-tone-rose border border-tone-rose rounded-xl p-3 mb-3">
                <Text className="text-tone-rose-ink text-sm">{error}</Text>
                {entries ? <Text className="text-tone-rose-ink text-[13px] mt-1">This list may be out of date. Pull down to try again.</Text> : null}
              </View>
            ) : null}

            {loading && !entries ? (
              <View className="py-12 items-center"><ActivityIndicator /></View>
            ) : !entries ? null : view.rows.length === 0 ? (
              <View className="items-center px-6 py-16">
                <Ionicons name="people-outline" size={28} color={colors.subtle} />
                <Text className="text-sm text-un1t-subtle text-center mt-2">{searching ? 'No entry on this event matches.' : 'No entries yet.'}</Text>
              </View>
            ) : (
              <View>
                <Text className="text-[13px] text-un1t-subtle mb-2">
                  {searching ? `${view.rows.length} of ${view.total} entries` : `${view.total} ${view.total === 1 ? 'entry' : 'entries'}`}
                </Text>
                {view.capNote ? <Text className="text-[13px] text-un1t-text mb-2">{view.capNote}</Text> : null}
                {view.rows.map((row) => (
                  <Pressable
                    key={row.id}
                    onPress={() => open(row.id)}
                    accessibilityRole="button"
                    accessibilityLabel={`${row.name}, ${row.sub}, ${row.chip.label}`}
                    className="bg-white border border-un1t-border rounded-2xl px-3 py-2 min-h-[56px] mb-2 flex-row items-center active:opacity-70"
                  >
                    <View className="flex-1 min-w-0">
                      <Text className="text-sm font-semibold text-un1t-text" numberOfLines={1}>{row.name}</Text>
                      <Text className="text-[13px] text-un1t-subtle" numberOfLines={1}>{row.sub}</Text>
                    </View>
                    <Chip label={row.chip.label} tone={row.chip.tone} />
                    <Ionicons name="chevron-forward" size={16} color={colors.subtle} />
                  </Pressable>
                ))}
              </View>
            )}
          </ScrollView>
        </>
      )}
    </View>
  )
}

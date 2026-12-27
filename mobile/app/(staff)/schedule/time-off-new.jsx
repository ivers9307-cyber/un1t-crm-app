// Modal: Request time off.
//
// iOS-feeling form: large title, grouped settings rows. The type menu is
// gated by employment type (shared/time-off catalogue); dates are picked
// with a pure-JS tappable month calendar (components/MonthCalendar) — no
// native picker dependency, so the whole screen ships over-the-air.
//
// On submit, we hit POST /api/schedule/time-off and the server fans
// out a push notification to managers/owners at the location (see
// src/app/api/schedule/time-off/route.js).
//
// LEAVEPHONE.1 — before submitting, the coach sees the days the request will
// be charged (COUNTED BY THE SERVER, GET ?preview=1 — this screen does no day
// arithmetic), their holiday balance (employees only) and their own published
// shifts inside the range; after submitting, a confirmation. Every decision
// and every word of that is in lib/leave-form.js; this file renders it.
//
// AVAIL.3 — a contractor (or casual staff member) has no leave types left:
// "unavailable" moved into My availability. Reached anyway (an old link, a
// notification), the screen says so and offers My availability instead of
// showing an empty form. The gate is decided in lib/leave-form.js.

import { useState, useEffect, useRef } from 'react'
import { useRouter, Stack } from 'expo-router'
import {
  View, Pressable, ScrollView, ActivityIndicator,
  Alert, KeyboardAvoidingView, Platform,
} from 'react-native'
import { Text, TextInput } from '../../../components/ui/Text'
import Button from '../../../components/ui/Button'
import { useAuth } from '../../../lib/auth-context'
import { createTimeOffRequest, getMyAllowance, getMyTimeOff, getLeavePreview } from '../../../lib/schedule-api'
import {
  leavePreviewFrom, leaveDaysLabel, leaveDaysHint, leaveBalanceView, leaveBalanceLines, leaveClashSummary,
  submittedDays, leaveSubmittedMessage, leaveFormGate,
} from '../../../lib/leave-form'
import { createInFlightGuard } from '../../../lib/in-flight-guard'
import { studioTodayIso } from '../../../lib/dates'
import { zoneOfLocationRow } from '../../../lib/studio-zone'
import { timeOffTypesFor, defaultTimeOffTypeFor, isRestrictedEmployment } from 'shared/time-off'
import MonthCalendar from '../../../components/MonthCalendar'
import { colors } from '../../../lib/colors'
import { choiceClasses, choiceTextClasses } from '../../../lib/ui-styles'

export default function TimeOffNew() {
  const { profile } = useAuth()
  const gate = leaveFormGate(profile?.employment_type)
  if (gate) return <UseAvailabilityInstead gate={gate} />
  return <TimeOffForm />
}

function UseAvailabilityInstead({ gate }) {
  const router = useRouter()
  function close() {
    if (router.canGoBack()) router.back()
    else router.replace('/(tabs)/schedule')
  }
  return (
    <View className="flex-1 bg-un1t-bg px-4">
      <Stack.Screen
        options={{
          title: 'Time off',
          headerLeft: () => (
            <Pressable onPress={close} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close" className="min-h-[44px] justify-center">
              <Text className="text-base font-medium text-un1t-accent">Close</Text>
            </Pressable>
          ),
        }}
      />
      <View className="bg-un1t-surface rounded-2xl p-4">
        <Text accessibilityRole="header" className="text-base font-semibold text-un1t-text">{gate.title}</Text>
        <Text className="text-[15px] text-un1t-subtle mt-1">{gate.message}</Text>
        <Button label={gate.action} onPress={() => router.replace(gate.target)} className="mt-4" />
      </View>
    </View>
  )
}

function TimeOffForm() {
  const { activeLocation, profile } = useAuth()
  const router = useRouter()
  // ROSTER-FIX.7 — the studio's day, not the phone's. This is both the
  // calendar's minDate and the default range, so a device an hour behind
  // Dublin used to refuse to book leave for a day that had not started yet.
  // TZ.14: the active studio's zone, the server's day for this form (TZ.8a).
  const today = studioTodayIso(zoneOfLocationRow(activeLocation))
  // Type menu is gated by employment type — everyone who reaches this form
  // gets the four leave types (AVAIL.3: contractors + casual staff are gated
  // out above and sent to My availability).
  const types = timeOffTypesFor(profile?.employment_type)
  const [type, setType] = useState(defaultTimeOffTypeFor(profile?.employment_type))
  const [start, setStart] = useState(today)
  const [end, setEnd] = useState(today)
  const [reason, setReason] = useState('')
  const [submitting, setSubmitting] = useState(false)
  // A double tap on Submit must POST once. `submitting` is render state, so a
  // second tap inside the same frame still reads false; the latch is
  // synchronous. `sent` stays true after a success so nothing can be filed
  // twice from behind the confirmation.
  const submitGuard = useRef(null)
  if (submitGuard.current === null) submitGuard.current = createInFlightGuard()
  const sent = useRef(false)

  // LEAVEPHONE.1 — what the coach needs BEFORE they submit. All of it is
  // advisory: a failed read shows less, it never blocks the request (the
  // server still enforces balance and overlap on submit).
  const [allowance, setAllowance] = useState(null)
  const [myRequests, setMyRequests] = useState([])
  // false until the coach's own request list has really been read. A failed
  // read is "pending unknown", not "nothing pending": no balance card then.
  const [requestsKnown, setRequestsKnown] = useState(false)
  // The SERVER's answer for the current type + range: the days it would charge
  // and the coach's own published shifts inside it. The phone counts nothing.
  const [preview, setPreview] = useState(() => leavePreviewFrom(null))
  const [previewLoading, setPreviewLoading] = useState(true)
  const hasAllowance = !isRestrictedEmployment(profile?.employment_type)
  const allowanceYear = Number(String(start || today).slice(0, 4))

  // Balance: the allowance for the year the leave STARTS in, plus the coach's
  // own requests (the pending-days deduction the server applies). Contractors
  // and casual staff have no allowance, so nothing is fetched for them.
  useEffect(() => {
    if (!hasAllowance || !profile?.id) return undefined
    let live = true
    Promise.all([
      getMyAllowance({ year: allowanceYear, locationId: activeLocation?.id }),
      getMyTimeOff({ profileId: profile.id }),
    ]).then(([a, t]) => {
      if (!live) return
      const known = !!t?.success && Array.isArray(t.data)
      setAllowance(a?.success && a.data ? a.data : null)
      setMyRequests(known ? t.data : [])
      setRequestsKnown(known)
    }).catch(() => {
      if (live) { setAllowance(null); setMyRequests([]); setRequestsKnown(false) }
    })
    return () => { live = false }
  }, [hasAllowance, profile?.id, activeLocation?.id, allowanceYear])

  // Preview: refetched whenever the type or the range changes (the type
  // matters — holiday skips weekends, bank holidays and closures; the others
  // count calendar days). `live` drops a slow answer for a choice the coach
  // has already moved on from (and one that lands after the screen closed).
  // Same locationId the submit below files at. A server that does not know
  // preview=1 yet answers with the request list; leavePreviewFrom reads that
  // as "unknown" and the form still submits.
  useEffect(() => {
    let live = true
    setPreviewLoading(true)
    getLeavePreview({ type, startDate: start, endDate: end || start, locationId: activeLocation?.id })
      .then((res) => leavePreviewFrom(res), () => leavePreviewFrom(null))
      .then((next) => {
        if (!live) return
        setPreview(next)
        setPreviewLoading(false)
      })
    return () => { live = false }
  }, [type, start, end, activeLocation?.id])

  const balance = leaveBalanceLines(leaveBalanceView({
    employmentType: profile?.employment_type, allowance, requests: myRequests, requestsKnown, type,
    days: previewLoading ? null : preview.days, year: allowanceYear, profileId: profile?.id,
  }), type)
  const clashes = previewLoading ? null : leaveClashSummary(preview)
  const daysHint = leaveDaysHint(type)

  // Opened cold (a deep link, a notification) there is nothing to pop back to,
  // and a no-op back() after a success would leave this form on screen and
  // inert (`sent` is true). Same guard as issues/inbox/[id] and BackHeaderLeft.
  function leave() {
    if (router.canGoBack()) router.back()
    else router.replace('/(tabs)/schedule')
  }

  function submit() {
    if (sent.current) return undefined
    return submitGuard.current.run(sendRequest)
  }

  async function sendRequest() {
    // The calendar leaves `end` null after the first tap of a range (and for a
    // single-day pick); coalesce to start so a one-tap pick still submits and a
    // two-tap pick submits the full From–To range.
    const endDate = end || start
    if (start > endDate) {
      Alert.alert('Invalid dates', 'End date must be on or after start date.')
      return
    }
    setSubmitting(true)
    let res
    try {
      res = await createTimeOffRequest({
        type,
        startDate: start,
        endDate,
        reason,
        locationId: activeLocation?.id,
      })
    } catch (err) {
      // api() answers with an envelope rather than throwing; this is the belt.
      res = { success: false, error: `Network error: ${err?.message || err}` }
    } finally {
      setSubmitting(false)
    }
    if (!res?.success) {
      Alert.alert('Couldn’t submit', res?.error || 'Unknown error')
      return
    }
    sent.current = true
    // LEAVEPHONE.1 — say it worked. The form used to just close, which on a
    // slow link was indistinguishable from the tap not registering. The days
    // are the ones the POST actually charged (its own response), not a recount.
    const done = leaveSubmittedMessage({
      type, startIso: start, endIso: endDate, days: submittedDays(res), clashCount: clashes?.count || 0,
    })
    Alert.alert(done.title, done.message, [{ text: 'OK', onPress: leave }])
  }

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      className="flex-1 bg-un1t-bg"
    >
      <Stack.Screen
        options={{
          title: 'Request time off',
          headerLeft: () => (
            <Pressable onPress={leave} hitSlop={10} accessibilityRole="button" accessibilityLabel="Cancel, close without sending" className="min-h-[44px] justify-center">
              <Text className="text-base font-medium text-un1t-accent">Cancel</Text>
            </Pressable>
          ),
          headerRight: () => (
            <Pressable
              onPress={submit}
              disabled={submitting}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Submit time-off request"
              accessibilityState={{ disabled: submitting, busy: submitting }}
              className="min-h-[44px] min-w-[44px] items-center justify-center"
            >
              {submitting ? (
                <ActivityIndicator color={colors.accent} />
              ) : (
                <Text className="text-base font-semibold text-un1t-accent">Submit</Text>
              )}
            </Pressable>
          ),
        }}
      />

      <ScrollView contentContainerClassName="px-4 pt-1 pb-10" keyboardShouldPersistTaps="handled">
        {/* Type — a row of choices when several are allowed; a single
            static row when employment restricts to one (contractor/casual
            → "Unavailable"), since a one-option control is pointless. */}
        <Text className="text-[15px] font-medium text-un1t-text mb-1.5">Type</Text>
        {types.length > 1 ? (
          <View className="flex-row flex-wrap gap-2 mb-5">
            {types.map(t => (
              <Pressable
                key={t.value}
                onPress={() => setType(t.value)}
                accessibilityRole="button"
                accessibilityState={{ selected: type === t.value }}
                className={choiceClasses({ active: type === t.value })}
              >
                <Text className={choiceTextClasses({ active: type === t.value })}>
                  {t.label}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : (
          <View className="bg-un1t-surface rounded-2xl px-4 py-3 mb-5">
            <Text className="text-base text-un1t-text">
              {types[0]?.label}
            </Text>
          </View>
        )}

        {/* Dates — tappable month calendar (range select). Pure JS so it
            ships over-the-air; jump months from the header instead of
            stepping a day at a time. */}
        <Text className="text-[15px] font-medium text-un1t-text mb-1.5">Dates</Text>
        <View className="mb-5">
          <MonthCalendar
            startDate={start}
            endDate={end}
            minDate={today}
            onChange={({ start: s, end: e }) => { setStart(s); setEnd(e) }}
          />
        </View>

        {/* LEAVEPHONE.1 — the days this request is charged, COUNTED BY THE
            SERVER (preview=1). Never computed here: bank holidays and studio
            closures are free and only the server knows them. */}
        <View className="bg-un1t-surface rounded-2xl px-4 py-3 mb-3">
          <Text className="text-base text-un1t-text">{leaveDaysLabel({ loading: previewLoading, preview })}</Text>
          {daysHint ? <Text className="text-[15px] text-un1t-subtle mt-1">{daysHint}</Text> : null}
        </View>

        {/* Holiday balance — employees only; null for contractors (LEAVE.3). */}
        {balance && (
          <View className={`rounded-2xl px-4 py-3 mb-3 ${balance.short ? 'bg-tone-rose' : 'bg-un1t-surface'}`}>
            <Text className={`text-[15px] mb-1 ${balance.short ? 'text-tone-rose-ink' : 'text-un1t-subtle'}`}>{balance.heading}</Text>
            <Text className={`text-base font-semibold ${balance.short ? 'text-tone-rose-ink' : 'text-un1t-text'}`}>{balance.available}</Text>
            <Text className={`text-[15px] mt-1 ${balance.short ? 'text-tone-rose-ink' : 'text-un1t-subtle'}`}>{balance.breakdown}</Text>
            {balance.lieu ? (
              <Text className={`text-[15px] mt-1 ${balance.short ? 'text-tone-rose-ink' : 'text-un1t-subtle'}`}>{balance.lieu}</Text>
            ) : null}
            {balance.request ? (
              <Text className={`text-[15px] mt-2 ${balance.short ? 'text-tone-rose-ink' : 'text-un1t-text'}`}>{balance.request}</Text>
            ) : null}
            {balance.otherYear ? (
              <Text className={`text-[15px] mt-1 ${balance.short ? 'text-tone-rose-ink' : 'text-un1t-subtle'}`}>{balance.otherYear}</Text>
            ) : null}
          </View>
        )}

        {/* Own published shifts inside the range. leaveClashSummary is null
            unless the preview is KNOWN and non-empty: unknown must not read
            as "none". */}
        {clashes && (
          <View className="bg-tone-apricot rounded-2xl px-4 py-3 mb-3">
            <Text className="text-base font-semibold text-tone-apricot-ink">{clashes.heading}</Text>
            {clashes.lines.map((c) => (
              <Text key={c.id} className="text-[15px] text-tone-apricot-ink mt-1">{c.text}</Text>
            ))}
            {clashes.more ? <Text className="text-[15px] text-tone-apricot-ink mt-1">{clashes.more}</Text> : null}
            <Text className="text-[15px] text-tone-apricot-ink mt-2">{clashes.footer}</Text>
          </View>
        )}

        <Text className="text-[15px] font-medium text-un1t-text mt-2 mb-1.5">Reason (optional)</Text>
        <View className="bg-un1t-bg border border-un1t-border rounded-[10px] mb-3">
          <TextInput
            value={reason}
            onChangeText={setReason}
            multiline
            numberOfLines={4}
            accessibilityLabel="Reason, optional"
            placeholder="A short note for your manager…"
            placeholderTextColor={colors.subtle}
            className="px-4 py-3 text-base text-un1t-text min-h-[100px]"
            textAlignVertical="top"
          />
        </View>

        <Text className="text-[13px] text-un1t-subtle">
          Your manager will be notified. You can follow the request, see their reply and withdraw it
          while it is still pending under My leave on the Schedule tab.
        </Text>
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

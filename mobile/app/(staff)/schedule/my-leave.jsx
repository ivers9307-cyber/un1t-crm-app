// Modal: My leave (LEAVEPHONE.1).
//
// The coach's own time-off requests — pending, approved, declined, cancelled,
// expired — with the manager's review note. Until this screen the phone showed
// leave only as a card on the day it covers, so a DECLINED request and the
// reason for it were invisible. Reads GET /api/schedule/time-off through
// getMyTimeOff (service-role route; mobile never embeds profiles itself).
// Every decision and every word is in lib/my-leave.js; this file renders.

import { useState, useCallback, useRef } from 'react'
import { useRouter, Stack, useFocusEffect } from 'expo-router'
import { View, Pressable, ScrollView, ActivityIndicator, Alert, RefreshControl } from 'react-native'
import { Text } from '../../../components/ui/Text'
import Button from '../../../components/ui/Button'
import Notice from '../../../components/ui/Notice'
import SectionTitle from '../../../components/ui/SectionTitle'
import Tag from '../../../components/ui/Tag'
import { useAuth } from '../../../lib/auth-context'
import { getMyTimeOff, cancelTimeOffRequest, withdrawLeaveCancelRequest } from '../../../lib/schedule-api'
import {
  myLeaveSections, stillCancellable, myLeaveCancelOutcome, myLeaveWithdrawOutcome,
  MY_LEAVE_EMPTY, MY_LEAVE_CANCEL_CONFIRM, MY_LEAVE_NO_LONGER_PENDING, MY_LEAVE_WITHDRAW_CONFIRM,
} from '../../../lib/my-leave'
import { createInFlightGuard } from '../../../lib/in-flight-guard'
import { colors } from '../../../lib/colors'

// lib/my-leave.js names a status's colour; this is the tag it is drawn with.
const TONE = { amber: 'apricot', green: 'mint', red: 'rose', slate: 'neutral' }

export default function MyLeave() {
  const { activeLocation, profile } = useAuth()
  const router = useRouter()
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(null)
  const cancelGuard = useRef(null)
  if (cancelGuard.current === null) cancelGuard.current = createInFlightGuard()

  // Resolves the fresh rows, or null when the read failed (the cancel path
  // needs to tell "not pending any more" from "could not find out").
  const load = useCallback(async () => {
    if (!profile?.id) { setLoading(false); return null }
    // No locationId: leave covers the person, so the list is every request of
    // theirs wherever it was filed. profile_id keeps a MANAGER's list to their
    // own rows (the route would otherwise return their whole studio's), and
    // myLeaveSections drops anything that is not the caller's regardless.
    const res = await getMyTimeOff({ profileId: profile.id })
    setLoading(false)
    if (!res?.success) { setError(res?.error || 'Failed to load your leave'); return null }
    const fresh = Array.isArray(res.data) ? res.data : []
    setError(null)
    setRows(fresh)
    return fresh
  }, [profile?.id])

  useFocusEffect(useCallback(() => { load() }, [load]))

  async function refresh() {
    setRefreshing(true)
    try { await load() } finally { setRefreshing(false) }
  }

  function cancel(row) {
    Alert.alert(
      MY_LEAVE_CANCEL_CONFIRM.title,
      MY_LEAVE_CANCEL_CONFIRM.message,
      [
        { text: MY_LEAVE_CANCEL_CONFIRM.keep, style: 'cancel' },
        {
          text: MY_LEAVE_CANCEL_CONFIRM.confirm,
          style: 'destructive',
          onPress: () => cancelGuard.current.run(async () => {
            // Re-read first: a manager may have decided it while this list sat
            // on screen, and the server does not refuse every such cancel (see
            // lib/my-leave.js). Not pending any more = nothing is sent; the
            // fresh read has already redrawn the row as it now is. A failed
            // re-read (null) sends nothing either; load() has set the banner.
            const fresh = await load()
            if (fresh === null) return
            if (!stillCancellable(fresh, row.id, profile)) {
              Alert.alert(MY_LEAVE_NO_LONGER_PENDING.title, MY_LEAVE_NO_LONGER_PENDING.message)
              return
            }
            const res = await cancelTimeOffRequest(row.id, activeLocation?.id)
            // LEAVECANCEL.1 — not only failures: a manager's cancel that lands
            // on just-approved leave is a SUCCESS that cancelled nothing (an
            // owner was asked), and the outcome says so.
            const outcome = myLeaveCancelOutcome(res)
            if (outcome) Alert.alert(outcome.title, outcome.message)
            // Refresh on ANY outcome, so the list is what the server now holds.
            await load()
          }),
        },
      ],
    )
  }

  // LEAVECANCEL.1 — withdraw a request for an owner to cancel approved leave.
  // The leave stays approved either way; the server re-judges who may.
  function withdraw(row) {
    Alert.alert(
      MY_LEAVE_WITHDRAW_CONFIRM.title,
      MY_LEAVE_WITHDRAW_CONFIRM.message,
      [
        { text: MY_LEAVE_WITHDRAW_CONFIRM.keep, style: 'cancel' },
        {
          text: MY_LEAVE_WITHDRAW_CONFIRM.confirm,
          onPress: () => cancelGuard.current.run(async () => {
            const res = await withdrawLeaveCancelRequest(row.id, activeLocation?.id)
            const failed = myLeaveWithdrawOutcome(res)
            if (failed) Alert.alert(failed.title, failed.message)
            await load()
          }),
        },
      ],
    )
  }

  const sections = myLeaveSections(rows, profile)

  return (
    <View className="flex-1 bg-un1t-bg">
      <Stack.Screen
        options={{
          title: 'My leave',
          headerLeft: () => (
            <Pressable
              onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/schedule'))}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Close My leave"
              className="min-h-[44px] justify-center"
            >
              <Text className="text-base font-medium text-un1t-accent">Close</Text>
            </Pressable>
          ),
        }}
      />
      <ScrollView
        contentContainerClassName="px-4 pb-10"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.accent} />}
      >
        {error ? (
          <Notice tone="rose" className="mb-3">{error}</Notice>
        ) : null}

        {loading ? (
          <View className="py-10 items-center"><ActivityIndicator color={colors.accent} accessibilityLabel="Loading" /></View>
        ) : sections.length === 0 ? (
          error ? null : (
            <View className="py-10 items-center">
              <Text className="text-[15px] text-un1t-subtle text-center">{MY_LEAVE_EMPTY}</Text>
            </View>
          )
        ) : sections.map((section) => (
          <View key={section.key} className="mb-5">
            <SectionTitle className="mt-2 mb-1">{section.title}</SectionTitle>
            {section.rows.map((r, i) => (
              <View key={r.id} className={`py-3 ${i === 0 ? '' : 'border-t border-un1t-border'}`}>
                <Text className="text-base font-semibold text-un1t-text">{r.title}</Text>
                <Text className="text-[15px] text-un1t-text mt-0.5">{r.summary}</Text>
                <Tag tone={TONE[r.tone] || 'neutral'} className="mt-1.5">{r.statusLabel}</Tag>
                {r.reason ? <Text className="text-[15px] text-un1t-subtle mt-1.5">{r.reason}</Text> : null}
                {r.note ? (
                  <View className="mt-2 rounded-xl bg-un1t-surface px-3 py-2">
                    <Text className="text-[13px] text-un1t-subtle">{r.noteHeading}</Text>
                    <Text className="text-[15px] text-un1t-text mt-0.5">{r.note}</Text>
                  </View>
                ) : null}
                {r.cancelNote ? (
                  <Text className="text-[15px] text-tone-apricot-ink mt-2">{r.cancelNote}</Text>
                ) : null}
                {r.canWithdrawCancel ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    label={MY_LEAVE_WITHDRAW_CONFIRM.confirm}
                    onPress={() => withdraw(r)}
                    accessibilityLabel={`${MY_LEAVE_WITHDRAW_CONFIRM.confirm} cancellation request: ${r.title}, ${r.range}`}
                    className="self-start mt-3"
                  />
                ) : null}
                {r.canCancel ? (
                  <Button
                    variant="quietDanger"
                    size="sm"
                    label={MY_LEAVE_CANCEL_CONFIRM.confirm}
                    onPress={() => cancel(r)}
                    accessibilityLabel={`${MY_LEAVE_CANCEL_CONFIRM.confirm}: ${r.title}, ${r.range}`}
                    className="self-start mt-3"
                  />
                ) : null}
              </View>
            ))}
          </View>
        ))}
      </ScrollView>
    </View>
  )
}

// Membership screen (MEMBER-MEMBERSHIP.1): the plan a member holds at each of
// their studios, its status, the credits left, the renewal or end date, and a
// Pay now link when a payment is overdue and the studio already has a payment
// link open for it.
//
// READ-ONLY (ruling pulse-scope-no-booking): this app never reserves, pauses or
// cancels. The one thing a member can do here is open the pay link.
//
// Data: GET /api/me/membership on the CRM (crmApi), which answers from the same
// readers Mia's get_my_membership and get_my_payment_reminder use, so this
// screen and the WhatsApp agent cannot disagree. The member is resolved from
// the session on the server; nothing sent from here chooses whose data is read.
//
// Every wording and layout decision lives in lib/member/membership-display.js
// (tested under the root vitest). The rule it keeps: a fact that could not be
// read is "We couldn't load this just now", never "no membership", zero
// credits or "nothing owed"; and an answer that could not be loaded is the
// retry state, never the empty one.

import { useState, useCallback, useRef } from 'react'
import { View, Text, Pressable, ScrollView, ActivityIndicator, RefreshControl, Alert } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useFocusEffect, useRouter } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import * as WebBrowser from 'expo-web-browser'
import * as Linking from 'expo-linking'
import { crmApi } from '../../../lib/member/api'
import Card from '../../../components/member/ui/Card'
import Button from '../../../components/member/ui/Button'
import ErrorRetry from '../../../components/member/ErrorRetry'
import { PEARL } from '../../../lib/member/brand'
import {
  membershipScreen, safePayUrl, UNREADABLE_TEXT, EMPTY_TITLE, EMPTY_TEXT, FOOTNOTE,
} from '../../../lib/member/membership-display'

/**
 * Open the pay link without leaving the app: SFSafariViewController on iOS,
 * Chrome Custom Tabs on Android. The system browser is the fallback for a
 * device with no in-app browser. https only, checked again here.
 * Resolves true when a page was opened.
 */
async function openPayLink(rawUrl) {
  const url = safePayUrl(rawUrl)
  if (!url) return false
  try {
    await WebBrowser.openBrowserAsync(url)
    return true
  } catch {
    // fall through to the system browser
  }
  const canOpen = await Linking.canOpenURL(url).catch(() => false)
  if (canOpen) {
    const opened = await Linking.openURL(url).then(() => true).catch(() => false)
    if (opened) return true
  }
  Alert.alert('Couldn’t open the payment page', 'Please try again, or contact the studio.')
  return false
}

export default function Membership() {
  const router = useRouter()

  const [screen, setScreen] = useState(null) // membershipScreen() result
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [opening, setOpening] = useState(null) // card key whose pay page is opening
  const requestRef = useRef(0)
  const loadedRef = useRef(false)

  const load = useCallback(async () => {
    const request = ++requestRef.current
    // Spinner on the first load only: coming back to the screen refetches
    // quietly and never blanks a membership that is already on screen.
    if (!loadedRef.current) setLoading(true)
    // crmApi never throws for a host failure; the catch covers anything else.
    const res = await crmApi('/api/me/membership').catch(() => null)
    if (request !== requestRef.current) return // a newer load has started
    loadedRef.current = true
    setScreen(membershipScreen(res))
    setLoading(false)
  }, [])

  const onRefresh = useCallback(async () => {
    setRefreshing(true)
    await load()
    setRefreshing(false)
  }, [load])

  useFocusEffect(
    useCallback(() => { load() }, [load])
  )

  const pay = useCallback(async (card) => {
    if (opening) return
    setOpening(card.key)
    try {
      const opened = await openPayLink(card.notice?.url)
      // Back from the payment page: read the membership again.
      if (opened) await load()
    } finally {
      setOpening(null)
    }
  }, [opening, load])

  return (
    <SafeAreaView className="flex-1 bg-iron-bg" edges={['left', 'right']}>
      <ScrollView
        contentContainerClassName="p-5 pb-24"
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#F1EEE7" />
        }
      >

        {/* Back */}
        <Pressable
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel="Back"
          className="flex-row items-center gap-1 mb-4 self-start active:opacity-60"
        >
          <Ionicons name="chevron-back-outline" size={18} color="#B3B2AC" />
          <Text className="text-sm font-body text-chalk-2">Back</Text>
        </Pressable>

        {/* Header */}
        <Text className="text-2xl font-display-bold text-chalk">Membership</Text>
        <Text className="mt-1 text-sm font-body text-chalk-2">
          Your plan and where it stands.
        </Text>

        {loading || !screen ? (
          <View className="mt-12 items-center" accessibilityLabel="Loading your membership">
            <ActivityIndicator color="#F1EEE7" size="large" />
          </View>
        ) : screen.state === 'error' ? (
          <View className="mt-6">
            <ErrorRetry message={screen.message} onPress={load} />
          </View>
        ) : screen.state === 'empty' ? (
          <View className="mt-6 rounded-[20px] border border-dashed border-iron-hairline p-6 items-center">
            <Ionicons name="card-outline" size={20} color="#727170" />
            <Text className="mt-2 text-sm font-body-semibold text-chalk text-center">{EMPTY_TITLE}</Text>
            <Text className="mt-1 text-sm font-body text-chalk-2 text-center">{EMPTY_TEXT}</Text>
          </View>
        ) : (
          <View className="mt-6 gap-3">
            {screen.cards.map((card) => (
              <MembershipCard
                key={card.key}
                card={card}
                showStudioName={screen.showStudioNames}
                busy={opening === card.key}
                disabled={Boolean(opening)}
                onPay={() => pay(card)}
              />
            ))}
            <Text className="mt-1 px-1 text-xs font-body text-chalk-3">{FOOTNOTE}</Text>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  )
}

// ── One studio's card ────────────────────────────────────────────────────────

function MembershipCard({ card, showStudioName, busy, disabled, onPay }) {
  return (
    <Card>
      {showStudioName && card.studioName ? (
        <Text className="mb-2 font-mono text-[10px] uppercase text-chalk-3" style={{ letterSpacing: 2 }}>
          {card.studioName}
        </Text>
      ) : null}

      {card.unknown ? (
        <>
          <Text className="text-base font-display-bold text-chalk">{card.title}</Text>
          <Text className="mt-1 text-sm font-body text-chalk-2">{UNREADABLE_TEXT}.</Text>
        </>
      ) : (
        <>
          <View className="flex-row items-start gap-3">
            <Text className="flex-1 text-base font-display-bold text-chalk">{card.title}</Text>
            {card.chip ? <StatusChip chip={card.chip} /> : null}
          </View>

          {card.rows.length > 0 ? (
            <View className="mt-3">
              {card.rows.map((row, i) => (
                <View
                  key={row.label}
                  accessible
                  accessibilityLabel={`${row.label}: ${row.value}`}
                  className={`flex-row items-start justify-between gap-4 py-2.5${
                    i < card.rows.length - 1 ? ' border-b border-iron-hairline' : ''
                  }`}
                >
                  <Text className="text-sm font-body text-chalk-3">{row.label}</Text>
                  <Text
                    className={`flex-1 text-right text-sm ${
                      row.unreadable ? 'font-body text-chalk-2' : 'font-body-medium text-chalk'
                    }`}
                  >
                    {row.value}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}

          {card.notice ? (
            <PaymentNotice notice={card.notice} busy={busy} disabled={disabled} onPay={onPay} />
          ) : null}
        </>
      )}
    </Card>
  )
}

// Quiet states never take volt (it is the earned accent): a running membership
// rests on chalk, one that needs the member on the resting pearl.
function StatusChip({ chip }) {
  if (chip.tone === 'attention') {
    return (
      <View
        className="rounded-full border px-2.5 py-1"
        style={{ borderColor: PEARL + '59', backgroundColor: PEARL + '1A' }}
      >
        <Text className="text-xs font-body-semibold" style={{ color: PEARL }}>{chip.label}</Text>
      </View>
    )
  }
  if (chip.tone === 'live') {
    return (
      <View className="rounded-full bg-iron-raised px-2.5 py-1">
        <Text className="text-xs font-body-semibold text-chalk">{chip.label}</Text>
      </View>
    )
  }
  return (
    <View className="rounded-full border border-iron-hairline px-2.5 py-1">
      <Text className="text-xs font-body-medium text-chalk-2">{chip.label}</Text>
    </View>
  )
}

// A calm notice: pearl-tinted like the Coaching card on the You tab, never red.
function PaymentNotice({ notice, busy, disabled, onPay }) {
  return (
    <View
      className="mt-4 rounded-2xl border p-4"
      style={{ borderColor: PEARL + '59', backgroundColor: PEARL + '1A' }}
    >
      <View className="flex-row items-center gap-2">
        <Ionicons name="card-outline" size={16} color={PEARL} />
        <Text className="text-sm font-body-semibold text-chalk">{notice.title}</Text>
      </View>
      <Text className="mt-1.5 text-sm font-body text-chalk">{notice.text}</Text>
      <Text className="mt-1 text-xs font-body text-chalk-2">{notice.hint}</Text>
      {notice.kind === 'pay' ? (
        <View className="mt-3">
          <Button
            title={notice.buttonTitle}
            accessibilityLabel={notice.buttonLabel}
            accessibilityHint="Opens the payment page"
            onPress={onPay}
            busy={busy}
            disabled={disabled}
          />
        </View>
      ) : null}
    </View>
  )
}

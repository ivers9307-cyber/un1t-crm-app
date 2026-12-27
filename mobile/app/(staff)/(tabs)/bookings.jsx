// NOTIF.2 — Bookings tab. Operator view of today + tomorrow's
// confirmed bookings at the active location.
//
// Surface design: two day-buckets (Today, Tomorrow), each a list of
// time-sorted rows with the customer, event type, and a tap-to-call
// affordance. Pull-to-refresh.
//
// New bookings still get created on the web Calendly hub — there's
// no "create" CTA here. The push-reminder cron deep-links a tap
// straight into a booking detail screen (mobile/app/bookings/[id].jsx).

import { useState, useEffect, useCallback, useMemo } from 'react'
import {
  View, ScrollView, Pressable, RefreshControl,
  ActivityIndicator, Linking,
} from 'react-native'
import { Text } from '../../../components/ui/Text'
import { useRouter, useFocusEffect } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { useAuth } from '../../../lib/auth-context'
import {
  listUpcomingBookings, groupByDate, formatBookingTime,
} from '../../../lib/bookings-api'
import { Notice, SectionTitle } from '../../../components/ui'
import TabletConstrained from '../../../components/TabletConstrained'
import { colors } from '../../../lib/colors'

function todayIso() {
  // Device-local day. Acceptable proxy for "location's day" because
  // the operator opening this view is physically at the studio.
  const d = new Date()
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function addDays(iso, n) {
  const [y, m, d] = iso.split('-').map(Number)
  const dt = new Date(y, m - 1, d)
  dt.setDate(dt.getDate() + n)
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`
}

function BookingRow({ booking, onPress }) {
  const evt = booking.event_type
  const customer = booking.customer_name
    || (booking.contact ? `${booking.contact.first_name || ''} ${booking.contact.last_name || ''}`.trim() : '')
    || 'Guest'
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      className="border-t border-un1t-border px-4 py-3 active:bg-un1t-surface"
    >
      <View className="flex-row items-start gap-3">
        <View className="flex-1">
          <Text className="text-base font-semibold text-un1t-text" numberOfLines={2}>
            {customer}
          </Text>
          <View className="mt-0.5 flex-row items-center gap-2">
            {/* The colour the studio gave this kind of booking. */}
            <View className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: evt?.color || colors.subtle }} />
            <Text className="flex-1 text-[15px] text-un1t-subtle">
              {evt?.name || 'Booking'}
            </Text>
          </View>
        </View>
        <Text className="text-base font-semibold text-un1t-text" style={{ fontVariant: ['tabular-nums'] }}>
          {formatBookingTime(booking.start_time)}
        </Text>
      </View>
      {booking.customer_phone && (
        <Pressable
          onPress={(e) => {
            e.stopPropagation?.()
            Linking.openURL(`tel:${booking.customer_phone}`)
          }}
          accessibilityRole="button"
          accessibilityLabel={`Call ${customer}`}
          className="min-h-[44px] flex-row items-center gap-1.5 self-start pr-3 active:opacity-70"
        >
          <Ionicons name="call-outline" size={18} color={colors.accent} />
          <Text className="text-[15px] font-medium text-un1t-accent">{booking.customer_phone}</Text>
        </Pressable>
      )}
      {booking.customer_email && (
        <View className={`flex-row items-center gap-1.5 ${booking.customer_phone ? '' : 'mt-1.5'}`}>
          <Ionicons name="mail-outline" size={18} color={colors.subtle} />
          <Text className="flex-1 text-[15px] text-un1t-subtle" numberOfLines={1}>
            {booking.customer_email}
          </Text>
        </View>
      )}
      {booking.notes && (
        <Text className="mt-1.5 text-[15px] text-un1t-subtle" numberOfLines={2}>
          {booking.notes}
        </Text>
      )}
    </Pressable>
  )
}

function DayHeader({ label, count }) {
  return (
    <SectionTitle
      className="mt-4 mb-2 px-4"
      right={(
        <Text className="text-[13px] text-un1t-subtle">
          {count} {count === 1 ? 'booking' : 'bookings'}
        </Text>
      )}
    >
      {label}
    </SectionTitle>
  )
}

export default function Bookings() {
  const { activeLocation } = useAuth()
  const router = useRouter()
  const [bookings, setBookings] = useState([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(null)

  const today = useMemo(() => todayIso(), [])
  const tomorrow = useMemo(() => addDays(today, 1), [today])

  const load = useCallback(async () => {
    if (!activeLocation) return
    setError(null)
    const res = await listUpcomingBookings({
      locationId: activeLocation.id,
      today,
      daysAhead: 1,
    })
    if (!res.success) setError(res.error || 'Failed to load bookings')
    setBookings(res.success ? res.data : [])
  }, [activeLocation, today])

  useEffect(() => {
    setLoading(true)
    load().finally(() => setLoading(false))
  }, [load])

  // Re-fetch on tab focus so today/tomorrow's bookings reflect changes made
  // elsewhere (web calendar, or a "View as user" switch) without a manual
  // pull-to-refresh.
  useFocusEffect(useCallback(() => { load() }, [load]))

  async function onRefresh() {
    setRefreshing(true)
    await load()
    setRefreshing(false)
  }

  const byDate = useMemo(() => groupByDate(bookings), [bookings])
  const todays = byDate[today] || []
  const tomorrows = byDate[tomorrow] || []

  return (
    <TabletConstrained className="flex-1 bg-un1t-bg">
      <ScrollView
        contentContainerClassName="pb-24"
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />
        }
      >
        {error && (
          <Notice tone="rose" className="mx-4 mb-3">{error}</Notice>
        )}

        {loading ? (
          <View className="py-12 items-center">
            <ActivityIndicator color={colors.accent} />
          </View>
        ) : bookings.length === 0 ? (
          <View className="py-16 items-center px-6">
            <Ionicons name="calendar-clear-outline" size={32} color={colors.subtle} />
            <Text className="mt-3 text-center text-base font-semibold text-un1t-text">
              No bookings in the next 24 hours
            </Text>
            <Text className="mt-1 text-center text-[15px] text-un1t-subtle">
              Pull down to refresh.
            </Text>
          </View>
        ) : (
          <>
            <DayHeader label="Today" count={todays.length} />
            {todays.length === 0 ? (
              <Text className="mb-2 px-4 text-[15px] text-un1t-subtle">Nothing else today.</Text>
            ) : (
              todays.map(b => (
                <BookingRow
                  key={b.id}
                  booking={b}
                  onPress={() => router.push(`/bookings/${b.id}`)}
                />
              ))
            )}

            <DayHeader label="Tomorrow" count={tomorrows.length} />
            {tomorrows.length === 0 ? (
              <Text className="px-4 text-[15px] text-un1t-subtle">Nothing tomorrow.</Text>
            ) : (
              tomorrows.map(b => (
                <BookingRow
                  key={b.id}
                  booking={b}
                  onPress={() => router.push(`/bookings/${b.id}`)}
                />
              ))
            )}
          </>
        )}
      </ScrollView>
    </TabletConstrained>
  )
}

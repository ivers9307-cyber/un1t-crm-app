// NOTIF.2 — Booking detail screen. Read-only view of a single
// booking. Push-notification taps land here via the booking_id in
// the data payload (wired in mobile/app/_layout.jsx).
//
// Mobile is intentionally read-only — operators reschedule /
// cancel from the web Calendly hub (mig 074), where they can also
// see Calendly's underlying state.

import { useEffect, useState, useCallback } from 'react'
import {
  View, ScrollView, ActivityIndicator, Linking,
  RefreshControl,
} from 'react-native'
import { Text } from '../../../components/ui/Text'
import { useLocalSearchParams, useRouter, Stack } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { getBooking, formatBookingTime } from '../../../lib/bookings-api'
import { dateOnlyLabel } from '../../../lib/studio-zone'
import { crmBookingStatusMeta } from '../../../lib/contact-command-centre'
import { Button, ListRow, SectionTitle } from '../../../components/ui'
import BackHeaderLeft from '../../../components/BackHeaderLeft'
import { colors } from '../../../lib/colors'

export default function BookingDetail() {
  const { id } = useLocalSearchParams()
  const router = useRouter()
  const [booking, setBooking] = useState(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(null)

  const load = useCallback(async () => {
    if (!id) return
    setError(null)
    const res = await getBooking(String(id))
    if (!res.success) setError(res.error || 'Failed to load booking')
    setBooking(res.success ? res.data : null)
  }, [id])

  useEffect(() => {
    setLoading(true)
    load().finally(() => setLoading(false))
  }, [load])

  async function onRefresh() {
    setRefreshing(true)
    await load()
    setRefreshing(false)
  }

  // Booking detail is the only screen in its sub-stack, so iOS won't
  // auto-render a back chevron — we have to opt in via headerLeft.
  // The fallback handles cold-start deep-links from a notification
  // tap (no previous screen on the stack → router.back() is a noop).
  const headerOptions = {
    headerLeft: () => <BackHeaderLeft label="Bookings" fallbackHref="/(tabs)/bookings" />,
  }

  if (loading) {
    return (
      <View className="flex-1 bg-un1t-bg items-center justify-center">
        <Stack.Screen options={{ ...headerOptions, title: 'Booking' }} />
        <ActivityIndicator color={colors.accent} />
      </View>
    )
  }

  if (error || !booking) {
    return (
      <View className="flex-1 bg-un1t-bg items-center justify-center px-6">
        <Stack.Screen options={{ ...headerOptions, title: 'Booking' }} />
        <Ionicons name="alert-circle-outline" size={32} color={colors.danger} />
        <Text className="mt-2 text-center text-row text-un1t-text">{error || 'Booking not found'}</Text>
        <Button variant="secondary" label="Go back" onPress={() => router.back()} className="mt-4" />
      </View>
    )
  }

  const evt = booking.event_type
  const customer = booking.customer_name
    || (booking.contact ? `${booking.contact.first_name || ''} ${booking.contact.last_name || ''}`.trim() : '')
    || 'Guest'

  return (
    <ScrollView
      className="flex-1 bg-un1t-bg"
      contentContainerClassName="px-4 pb-10"
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />
      }
    >
      <Stack.Screen options={{ ...headerOptions, title: evt?.name || 'Booking' }} />
      <Text className="text-section font-semibold text-un1t-text">{customer}</Text>

      <View className="mt-3 rounded-2xl bg-un1t-surface px-4">
        <ListRow
          first
          left={<Ionicons name="calendar-outline" size={22} color={colors.accent} />}
          title={dateOnlyLabel(booking.booking_date) || 'No date'}
        />
        <ListRow
          left={<Ionicons name="time-outline" size={22} color={colors.accent} />}
          title={`${formatBookingTime(booking.start_time)} – ${formatBookingTime(booking.end_time)}`}
        />
        <ListRow
          left={<Ionicons name="information-circle-outline" size={22} color={colors.accent} />}
          title={crmBookingStatusMeta(booking.status)?.label || 'No status'}
        />
      </View>

      {(booking.customer_phone || booking.customer_email) && (
        <>
          <SectionTitle>Contact</SectionTitle>
          {booking.customer_phone && (
            <ListRow
              first
              left={<Ionicons name="call-outline" size={22} color={colors.accent} />}
              title={booking.customer_phone}
              right={null}
              onPress={() => Linking.openURL(`tel:${booking.customer_phone}`)}
              accessibilityLabel={`Call ${booking.customer_phone}`}
            />
          )}
          {booking.customer_email && (
            <ListRow
              first={!booking.customer_phone}
              left={<Ionicons name="mail-outline" size={22} color={colors.accent} />}
              title={booking.customer_email}
              right={null}
              onPress={() => Linking.openURL(`mailto:${booking.customer_email}`)}
              accessibilityLabel={`Email ${booking.customer_email}`}
            />
          )}
        </>
      )}

      {booking.notes && (
        <>
          <SectionTitle>Notes</SectionTitle>
          <Text className="text-[15px] leading-[21px] text-un1t-text">{booking.notes}</Text>
        </>
      )}

      <Text className="mt-6 text-center text-[13px] text-un1t-subtle">
        To reschedule or cancel, open this booking on the web.
      </Text>
    </ScrollView>
  )
}

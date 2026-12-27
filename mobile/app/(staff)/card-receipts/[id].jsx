// SPEND.P3 (mobile) — company-card receipt detail.
//
// Read-only view of one of the caller's submissions: the details they
// gave (submitted date, card last-4, note, location), a status line, and
// a "View receipt" button (opens the signed URL in the external browser
// via expo-web-browser). There are NO approve / decline / revoke actions
// — once submitted, the bookkeeper reads the amount / merchant / date /
// VAT off the photo and files it to Xero downstream in /invoices.
//
// Uses BackHeaderLeft because this screen is pushed from the
// /card-receipts list across the tab→stack navigator boundary, so iOS
// won't auto-render a chevron.

import { useState, useEffect, useCallback } from 'react'
import {
  View, ScrollView, Pressable, ActivityIndicator,
  Alert, RefreshControl,
} from 'react-native'
import { Text } from '../../../components/ui/Text'
import Button from '../../../components/ui/Button'
import Notice from '../../../components/ui/Notice'
import { useLocalSearchParams, useRouter, useFocusEffect, Stack } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import * as WebBrowser from 'expo-web-browser'
import {
  getCardReceipt, getCardReceiptUrl, formatSubmittedAt,
} from '../../../lib/card-receipts-api'
import BackHeaderLeft from '../../../components/BackHeaderLeft'
import { colors } from '../../../lib/colors'

export default function CardReceiptDetailScreen() {
  const { id } = useLocalSearchParams()
  const router = useRouter()
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(null)
  const [receiptLoading, setReceiptLoading] = useState(false)

  const fetchDetail = useCallback(async () => {
    setError(null)
    const r = await getCardReceipt(id)
    if (r.success === false) {
      setError(r.error || 'Failed to load')
    } else {
      setData(r.data)
    }
  }, [id])

  useEffect(() => {
    setLoading(true)
    fetchDetail().finally(() => setLoading(false))
  }, [fetchDetail])
  useFocusEffect(useCallback(() => { fetchDetail() }, [fetchDetail]))

  async function onRefresh() {
    setRefreshing(true)
    await fetchDetail()
    setRefreshing(false)
  }

  async function handleViewReceipt() {
    setReceiptLoading(true)
    try {
      const r = await getCardReceiptUrl(id)
      if (r.success && r.url) {
        await WebBrowser.openBrowserAsync(r.url)
      } else {
        Alert.alert('Receipt unavailable', r.error || 'Unknown error')
      }
    } finally {
      setReceiptLoading(false)
    }
  }

  if (loading) {
    return (
      <View className="flex-1 bg-un1t-bg items-center justify-center">
        <ActivityIndicator color={colors.accent} />
      </View>
    )
  }
  if (error || !data) {
    return (
      <View className="flex-1 bg-un1t-bg items-center justify-center p-6">
        <Text className="text-[15px] text-tone-rose-ink">{error || 'Not found'}</Text>
        <Button label="Back" variant="ghost" onPress={() => router.back()} className="mt-2" />
      </View>
    )
  }

  return (
    <>
      <Stack.Screen
        options={{
          title: 'Receipt',
          headerLeft: () => <BackHeaderLeft label="Card receipts" fallbackHref="/card-receipts" />,
        }}
      />
      <ScrollView
        className="flex-1 bg-un1t-bg"
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 32 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />}
      >
        {/* Details */}
        <View className="bg-un1t-surface rounded-2xl p-4 mb-4">
          <Text className="text-[13px] text-un1t-subtle mb-0.5">Submitted</Text>
          <Text className="text-base text-un1t-text mb-3">{formatSubmittedAt(data.submitted_at)}</Text>

          {data.card_last4 ? (
            <>
              <Text className="text-[13px] text-un1t-subtle mb-0.5">Card</Text>
              <Text className="text-base text-un1t-text mb-3">•••• {data.card_last4}</Text>
            </>
          ) : null}

          {data.notes ? (
            <>
              <Text className="text-[13px] text-un1t-subtle mb-0.5">Note</Text>
              <Text className="text-base text-un1t-text mb-3">{data.notes}</Text>
            </>
          ) : null}

          {data.location?.name ? (
            <>
              <Text className="text-[13px] text-un1t-subtle mb-0.5">Studio</Text>
              <Text className="text-base text-un1t-text">{data.location.name}</Text>
            </>
          ) : null}
        </View>

        {/* Status line */}
        <Notice tone="apricot" title="With accounts" className="mb-4">The bookkeeper will file it to Xero.</Notice>

        {/* Receipt view */}
        <Pressable
          onPress={handleViewReceipt}
          disabled={receiptLoading}
          accessibilityRole="button"
          accessibilityState={{ disabled: receiptLoading, busy: receiptLoading }}
          className="min-h-[56px] bg-un1t-surface rounded-2xl p-4 flex-row items-center active:bg-un1t-control-hover"
        >
          <View className="w-10 h-10 rounded-full bg-un1t-selected items-center justify-center">
            {receiptLoading
              ? <ActivityIndicator color={colors.accent} />
              : <Ionicons name="document-text" size={20} color={colors.accent} />}
          </View>
          <View className="flex-1 ml-3">
            <Text className="text-base font-semibold text-un1t-text">View receipt</Text>
            <Text className="text-[15px] text-un1t-subtle">Opens in your browser</Text>
          </View>
          <Ionicons name="open-outline" size={18} color={colors.subtle} />
        </Pressable>
      </ScrollView>
    </>
  )
}

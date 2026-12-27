// Invoices tab — contractor's own submissions list + a "New invoice"
// FAB. Submit form lives at /invoices/new; detail at /invoices/[id].
//
// Visible only when user.employment_type === 'contractor' (gated in
// (tabs)/_layout.jsx via Tabs.Screen href: null).

import { useState, useEffect, useCallback } from 'react'
import {
  View, ScrollView, Pressable, RefreshControl,
  ActivityIndicator,
} from 'react-native'
import { Text } from '../../../components/ui/Text'
import ListRow from '../../../components/ui/ListRow'
import Notice from '../../../components/ui/Notice'
import Tag from '../../../components/ui/Tag'
import { useRouter, useFocusEffect } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { listInvoices, periodLabel } from '../../../lib/invoices-api'
import TabletConstrained from '../../../components/TabletConstrained'
// INVOICEREVIEW.2 — lifecycle label (queued / sent to Xero / paid) from
// the server; decisions in lib/invoice-review.js.
import { invoiceStatusBadge } from '../../../lib/invoice-review'
import { colors } from '../../../lib/colors'

export default function InvoicesScreen() {
  const router = useRouter()
  const [invoices, setInvoices] = useState([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(null)

  const fetchList = useCallback(async () => {
    setError(null)
    const r = await listInvoices()
    if (r.success === false) {
      setError(r.error || 'Failed to load')
      setInvoices([])
    } else {
      setInvoices(r.data || [])
    }
  }, [])

  useEffect(() => {
    setLoading(true)
    fetchList().finally(() => setLoading(false))
  }, [fetchList])

  // Re-fetch on tab refocus so a freshly submitted invoice from
  // /invoices/new lands in the list immediately.
  useFocusEffect(useCallback(() => { fetchList() }, [fetchList]))

  async function onRefresh() {
    setRefreshing(true)
    await fetchList()
    setRefreshing(false)
  }

  return (
    <View className="flex-1 bg-un1t-bg">
      {/* STUDIO-IPAD.3 — constrain the list to a readable max-width on
          iPad. Floating action button stays anchored to the device
          edge (outside the constrained block) which is the right
          behaviour for "always reachable thumb target." */}
      <TabletConstrained className="flex-1">
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 96 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />}
      >
        <Text className="text-[15px] text-un1t-subtle mb-5">
          Submit your monthly invoice as a PDF. Approved invoices are queued for our accountant and then paid;
          declined ones come back with notes for adjustment.
        </Text>

        {loading ? (
          <View className="py-16 items-center">
            <ActivityIndicator color={colors.accent} />
          </View>
        ) : error ? (
          <Notice tone="rose">{error}</Notice>
        ) : invoices.length === 0 ? (
          <View className="py-12 items-center">
            <Ionicons name="document-text-outline" size={32} color={colors.subtle} />
            <Text className="text-[15px] text-un1t-subtle mt-2 text-center">
              No invoices yet. Tap the + button to submit your first.
            </Text>
          </View>
        ) : (
          invoices.map((inv, i) => {
            const badge = invoiceStatusBadge(inv)
            return (
              <ListRow
                key={inv.id}
                first={i === 0}
                onPress={() => router.push(`/invoices/${inv.id}`)}
                title={periodLabel(inv.period_start)}
                detail={inv.status === 'declined' && inv.decline_reason ? (
                  <Text className="mt-0.5 text-[15px] text-un1t-subtle" numberOfLines={2}>
                    &ldquo;{inv.decline_reason}&rdquo;
                  </Text>
                ) : null}
                tags={<Tag tone={badge.tag}>{badge.label}</Tag>}
                right={(
                  <Text className="text-base font-semibold text-un1t-text">
                    €{Number(inv.invoice_amount).toFixed(2)}
                  </Text>
                )}
              />
            )
          })
        )}
      </ScrollView>
      </TabletConstrained>

      {/* Floating "new invoice" button */}
      <Pressable
        onPress={() => router.push('/invoices/new')}
        accessibilityRole="button"
        accessibilityLabel="New invoice"
        className="absolute bottom-6 right-4 w-14 h-14 rounded-2xl bg-un1t-accent items-center justify-center shadow-lg active:bg-un1t-accent-hover"
        style={{ shadowColor: colors.text, shadowOpacity: 0.2, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 6 }}
      >
        <Ionicons name="add" size={28} color={colors.bg} />
      </Pressable>
    </View>
  )
}

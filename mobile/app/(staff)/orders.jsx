// W2 — Orders (revenue) read view. Mirrors the web Orders page: revenue
// across race signups + car deposits at the active studio. Read-only on
// mobile (refund + retry-chain drill-in stay on web). Gated by
// canMobile(orders); the GET /api/orders route re-checks MANAGER_ROLES +
// hasPermission('orders') server-side regardless.
import { useState, useCallback } from 'react'
import { View, ScrollView, Pressable, RefreshControl, ActivityIndicator } from 'react-native'
import { Text } from '../../components/ui/Text'
import Button from '../../components/ui/Button'
import ListRow from '../../components/ui/ListRow'
import Notice from '../../components/ui/Notice'
import Tag from '../../components/ui/Tag'
import { Stack, useFocusEffect } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { useAuth } from '../../lib/auth-context'
import { canMobile } from '../../lib/permissions'
import { listOrders, formatMoney, orderSourceLabel, orderDateLabel } from '../../lib/orders-api'
import BackHeaderLeft from '../../components/BackHeaderLeft'
import { tabItemClasses, tabTextClasses } from '../../lib/ui-styles'
import { colors } from '../../lib/colors'

const STATUS_TABS = [
  { key: null, label: 'All' },
  { key: 'completed', label: 'Completed' },
  { key: 'pending', label: 'Pending' },
  { key: 'failed', label: 'Failed' },
  { key: 'refunded', label: 'Refunded' },
  { key: 'recovered', label: 'Recovered' },
  { key: 'abandoned', label: 'Abandoned' },
]
const STATUS = {
  completed: { tone: 'mint', label: 'Completed' },
  pending:   { tone: 'apricot', label: 'Pending' },
  failed:    { tone: 'rose', label: 'Failed' },
  abandoned: { tone: 'neutral', label: 'Abandoned' },
  recovered: { tone: 'mint', label: 'Recovered' },
  refunded:  { tone: 'neutral', label: 'Refunded' },
}
const PAGE = 50

export default function OrdersScreen() {
  const { profile, activeLocation } = useAuth()
  const canView = canMobile(profile, 'orders', activeLocation)

  const [orders, setOrders] = useState([])
  const [counts, setCounts] = useState({})
  const [total, setTotal] = useState(0)
  const [status, setStatus] = useState(null)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState(null)

  const fetchPage = useCallback(async (nextPage, replace) => {
    const res = await listOrders({ locationId: activeLocation?.id, status, page: nextPage, limit: PAGE })
    if (res.success === false) { setError(res.error || 'Failed to load'); if (replace) { setOrders([]); setTotal(0); setCounts({}) } return }
    setError(null)
    setCounts(res.counts || {})
    setTotal(res.total || 0)
    setOrders(prev => (replace ? (res.data || []) : [...prev, ...(res.data || [])]))
    setPage(nextPage)
  }, [activeLocation?.id, status])

  // Reload on focus + whenever the status filter changes (fetchPage closes
  // over `status`, so changing it re-runs this effect).
  useFocusEffect(useCallback(() => {
    if (!canView) { setLoading(false); return }
    setLoading(true)
    fetchPage(1, true).finally(() => setLoading(false))
  }, [canView, fetchPage]))

  async function onRefresh() { setRefreshing(true); await fetchPage(1, true); setRefreshing(false) }
  async function loadMore() {
    if (loadingMore || orders.length >= total) return
    setLoadingMore(true)
    await fetchPage(page + 1, false)
    setLoadingMore(false)
  }

  const allCount = Object.values(counts).reduce((a, b) => a + (b || 0), 0)

  return (
    <View className="flex-1 bg-un1t-bg">
      <Stack.Screen options={{ title: 'Orders', headerLeft: () => <BackHeaderLeft label="More" fallbackHref="/(tabs)/more" /> }} />

      {!canView ? (
        <View className="py-16 items-center px-6">
          <Text className="text-base font-semibold text-un1t-text mt-3">Not available</Text>
          <Text className="text-[15px] text-un1t-subtle text-center mt-1">Orders is manager, owner and master only.</Text>
        </View>
      ) : (
        <>
          {/* Status filter strip */}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="px-2 pb-2" style={{ flexGrow: 0 }}>
            {STATUS_TABS.map(t => {
              const active = status === t.key
              const n = t.key ? (counts[t.key] || 0) : allCount
              return (
                <Pressable
                  key={t.key || 'all'}
                  onPress={() => { if (status !== t.key) { setStatus(t.key); setLoading(true) } }}
                  className={tabItemClasses({ active })}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: active }}
                >
                  <Text className={tabTextClasses({ active })}>{t.label}{n ? ` ${n}` : ''}</Text>
                </Pressable>
              )
            })}
          </ScrollView>

          <ScrollView
            contentContainerClassName="px-4 pb-10"
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />}
          >
            {error && <Notice tone="rose" className="mb-3">{error}</Notice>}

            {loading ? (
              <View className="py-12 items-center"><ActivityIndicator color={colors.accent} /></View>
            ) : orders.length === 0 ? (
              <View className="py-16 items-center px-6">
                <Ionicons name="cash-outline" size={30} color={colors.subtle} />
                <Text className="text-base font-semibold text-un1t-text mt-3">No orders</Text>
                <Text className="text-[15px] text-un1t-subtle text-center mt-1">Revenue at {activeLocation?.name || 'this studio'} shows up here.</Text>
              </View>
            ) : (
              <>
                {orders.map((o, i) => {
                  const st = STATUS[o.status] || { tone: 'apricot', label: o.status }
                  return (
                    <ListRow
                      key={o.id}
                      first={i === 0}
                      title={o.contact_name || o.contact_email || 'Customer'}
                      detail={`${orderSourceLabel(o.source_type)} · ${orderDateLabel(o.created_at)}`}
                      right={<Text className="text-base font-semibold text-un1t-text">{formatMoney(o.amount_cents, o.currency)}</Text>}
                      tags={<Tag tone={st.tone}>{st.label}</Tag>}
                    />
                  )
                })}

                {orders.length < total ? (
                  <Button
                    label={`Load more · ${orders.length} of ${total}`}
                    variant="secondary"
                    onPress={loadMore}
                    disabled={loadingMore}
                    loading={loadingMore}
                    className="mt-3"
                  />
                ) : (
                  <Text className="text-center text-[13px] text-un1t-subtle mt-3">{total} order{total === 1 ? '' : 's'}</Text>
                )}
              </>
            )}
          </ScrollView>
        </>
      )}
    </View>
  )
}

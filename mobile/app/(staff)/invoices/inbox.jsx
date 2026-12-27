// W2 — invoices approver inbox (owner / master). The role-aware GET
// /api/invoices returns the active studio's review queue for owner/master
// (the contractor Invoices tab shows their own). Tabs by status; tap a
// row to review the PDF and approve / decline on the detail screen.
import { useState, useCallback, useMemo } from 'react'
import { View, ScrollView, RefreshControl, ActivityIndicator } from 'react-native'
import { Text } from '../../../components/ui/Text'
import ListRow from '../../../components/ui/ListRow'
import Notice from '../../../components/ui/Notice'
import Tabs from '../../../components/ui/Tabs'
import Tag from '../../../components/ui/Tag'
import { useRouter, Stack, useFocusEffect } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { useAuth } from '../../../lib/auth-context'
import { canMobile } from '../../../lib/permissions'
import { listInvoices, periodLabel } from '../../../lib/invoices-api'
import BackHeaderLeft from '../../../components/BackHeaderLeft'
import { colors } from '../../../lib/colors'

const TABS = [
  { key: 'submitted', label: 'Awaiting' },
  { key: 'approved', label: 'Approved' },
  { key: 'declined', label: 'Declined' },
]
// Owner-approval flips status to `awaiting_accountant_review` (the
// INVOICES-QUEUE.1 two-step: owner approves, then a bookkeeper signs off
// to Xero on web). From the owner's view that IS "approved", so the
// Approved tab covers both it and the final `approved` state.
const STATUS_FOR_TAB = {
  submitted: ['submitted'],
  approved: ['approved', 'awaiting_accountant_review'],
  declined: ['declined'],
}
const STATUS = {
  submitted: { label: 'Awaiting review', tone: 'apricot' },
  awaiting_accountant_review: { label: 'Approved', tone: 'mint' },
  approved:  { label: 'Approved', tone: 'mint' },
  declined:  { label: 'Declined', tone: 'rose' },
  revoked:   { label: 'Revoked', tone: 'neutral' },
}

export default function InvoicesInbox() {
  const { profile, activeLocation } = useAuth()
  const router = useRouter()
  const canView = canMobile(profile, 'invoices_inbox', activeLocation)

  const [all, setAll] = useState([])
  const [tab, setTab] = useState('submitted')
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(null)

  const load = useCallback(async () => {
    setError(null)
    const r = await listInvoices()
    if (r.success === false) { setError(r.error || 'Failed to load'); setAll([]); return }
    setAll(Array.isArray(r.data) ? r.data : [])
  }, [])

  useFocusEffect(useCallback(() => {
    if (!canView) { setLoading(false); return }
    load().finally(() => setLoading(false))
  }, [canView, load]))

  const rows = useMemo(() => all.filter(i => (STATUS_FOR_TAB[tab] || [tab]).includes(i.status)), [all, tab])
  const awaiting = useMemo(() => all.filter(i => i.status === 'submitted').length, [all])

  async function onRefresh() { setRefreshing(true); await load(); setRefreshing(false) }

  return (
    <View className="flex-1 bg-un1t-bg">
      <Stack.Screen options={{ title: 'Invoices inbox', headerLeft: () => <BackHeaderLeft label="More" fallbackHref="/(tabs)/more" /> }} />

      {!canView ? (
        <View className="py-16 items-center px-6">
          <Text className="text-base font-semibold text-un1t-text mt-3">Not available</Text>
          <Text className="text-[15px] text-un1t-subtle text-center mt-1">The invoices inbox is owner/master only.</Text>
        </View>
      ) : (
        <>
          <View className="px-2 pb-2">
            <Tabs
              value={tab}
              onChange={(key) => { setTab(key); setLoading(true) }}
              tabs={TABS.map(t => ({ key: t.key, label: t.key === 'submitted' && awaiting > 0 ? `${t.label} ${awaiting}` : t.label }))}
            />
          </View>

          <ScrollView
            contentContainerClassName="px-4 pb-10"
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />}
          >
            {error && <Notice tone="rose" className="mb-3">{error}</Notice>}

            {loading ? (
              <View className="py-12 items-center"><ActivityIndicator color={colors.accent} /></View>
            ) : rows.length === 0 ? (
              <View className="py-16 items-center px-6">
                <Ionicons name="receipt-outline" size={30} color={colors.subtle} />
                <Text className="text-base font-semibold text-un1t-text mt-3">{tab === 'submitted' ? 'Nothing to review' : 'None here'}</Text>
                <Text className="text-[15px] text-un1t-subtle text-center mt-1">Invoices at {activeLocation?.name || 'this studio'} show up here.</Text>
              </View>
            ) : (
              rows.map((inv, i) => {
                const s = STATUS[inv.status] || STATUS.submitted
                return (
                  <ListRow
                    key={inv.id}
                    first={i === 0}
                    onPress={() => router.push(`/invoices/${inv.id}`)}
                    title={inv.contractor?.full_name || 'Contractor'}
                    detail={periodLabel(inv.period_start)}
                    tags={<Tag tone={s.tone}>{s.label}</Tag>}
                    right={<Text className="text-base font-semibold text-un1t-text">€{Number(inv.invoice_amount).toFixed(2)}</Text>}
                  />
                )
              })
            )}
          </ScrollView>
        </>
      )}
    </View>
  )
}

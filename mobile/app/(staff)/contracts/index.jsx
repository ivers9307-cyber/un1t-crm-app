// Contracts list — the recipient's own. Same shape as the web
// /account/contracts page: pending (issued/viewed) at the top
// under "Action required", everything else under "Archive".
//
// Pulls via the existing /api/contracts route which is RLS-
// filtered to recipient-self for this caller.

import { useState, useEffect, useCallback } from 'react'
import { View, FlatList, RefreshControl, ActivityIndicator } from 'react-native'
import { Text } from '../../../components/ui/Text'
import { Ionicons } from '@expo/vector-icons'
import { useRouter, useFocusEffect, Stack } from 'expo-router'
import { listContracts } from '../../../lib/contracts-api'
import { useBrand } from '../../../lib/use-brand'
import { useLocationZoneResolver } from '../../../lib/use-studio-zone'
import { studioDateLabel } from '../../../lib/studio-zone'
import { ListRow, Notice, SectionTitle, Tag } from '../../../components/ui'
import BackHeaderLeft from '../../../components/BackHeaderLeft'
import { colors } from '../../../lib/colors'

const STATUS_LABEL = {
  issued:   { text: 'Awaiting signature', tone: 'apricot' },
  viewed:   { text: 'Awaiting signature', tone: 'apricot' },
  signed:   { text: 'Signed',             tone: 'mint' },
  declined: { text: 'Declined',           tone: 'rose' },
  revoked:  { text: 'Withdrawn',          tone: 'neutral' },
}


export default function ContractsList() {
  const router = useRouter()
  // W1.S5 — the studio that issues contracts (active location); bare "your
  // studio" until the brand loads, never a gym literal.
  const { companyName } = useBrand()
  // TZ.14 (D3) — each contract's dates on its issuing studio's calendar.
  const zoneOf = useLocationZoneResolver()
  const fmtDate = (iso, locationId) => studioDateLabel(iso, zoneOf(locationId))
  const [rows, setRows] = useState(null)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(null)

  const load = useCallback(async () => {
    setError(null)
    const res = await listContracts()
    if (res.success) {
      setRows(res.data || [])
    } else {
      setError(res.error || 'Failed to load')
      setRows([])
    }
  }, [])

  // Refresh on focus so signing on detail then bouncing back here
  // shows the updated status.
  useFocusEffect(useCallback(() => {
    load()
  }, [load]))

  // Initial load (focus effect fires too but this avoids the
  // momentary blank screen).
  useEffect(() => {
    load()
  }, [load])

  async function onRefresh() {
    setRefreshing(true)
    await load()
    setRefreshing(false)
  }

  // contracts/index is reached from the More tab, so iOS won't
  // auto-render a back chevron — opt in explicitly (cross-navigator
  // push convention, see CLAUDE.md "iOS auto-back-button").
  const headerOptions = {
    headerLeft: () => <BackHeaderLeft label="More" fallbackHref="/(tabs)/more" />,
  }

  if (rows == null) {
    return (
      <View className="flex-1 bg-un1t-bg items-center justify-center">
        <Stack.Screen options={{ ...headerOptions, title: 'Your contracts' }} />
        <ActivityIndicator color={colors.accent} />
      </View>
    )
  }

  if (error) {
    return (
      <View className="flex-1 bg-un1t-bg px-4">
        <Stack.Screen options={{ ...headerOptions, title: 'Your contracts' }} />
        <Notice tone="rose" title="Couldn't load contracts" onAction={load} actionLabel="Try again">{error}</Notice>
      </View>
    )
  }

  if (rows.length === 0) {
    return (
      <View className="flex-1 bg-un1t-bg items-center justify-center px-8">
        <Stack.Screen options={{ ...headerOptions, title: 'Your contracts' }} />
        <Ionicons name="document-text-outline" size={32} color={colors.subtle} />
        <Text className="mt-3 text-center text-base font-semibold text-un1t-text">
          No contracts on file yet.
        </Text>
        <Text className="mt-1 text-center text-[15px] text-un1t-subtle">
          When {companyName || 'your studio'} issues you a contract, you'll see it here.
        </Text>
      </View>
    )
  }

  const pending = rows.filter(r => r.status === 'issued' || r.status === 'viewed')
  const archive = rows.filter(r => r.status !== 'issued' && r.status !== 'viewed')

  // Build a flat list with section headers — easier than SectionList
  // here because each section has its own count.
  const items = []
  if (pending.length > 0) {
    items.push({ kind: 'header', label: `Action required (${pending.length})`, key: 'h-pending' })
    pending.forEach(c => items.push({ kind: 'row', row: c, key: c.id }))
  }
  if (archive.length > 0) {
    items.push({ kind: 'header', label: 'Archive', key: 'h-archive' })
    archive.forEach(c => items.push({ kind: 'row', row: c, key: c.id }))
  }

  return (
    <>
      <Stack.Screen options={{ ...headerOptions, title: 'Your contracts' }} />
      <FlatList
      className="flex-1 bg-un1t-bg"
      contentContainerClassName="pb-10"
      data={items}
      keyExtractor={i => i.key}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />
      }
      renderItem={({ item }) => {
        if (item.kind === 'header') {
          return (
            <SectionTitle className="mt-4 mb-2 px-4">{item.label}</SectionTitle>
          )
        }
        const c = item.row
        const badge = STATUS_LABEL[c.status] || { text: c.status, tone: 'neutral' }
        return (
          <ListRow
            onPress={() => router.push(`/contracts/${c.id}`)}
            className="px-4"
            title={c.template?.name || 'Contract'}
            detail={`Issued ${fmtDate(c.issued_at, c.location_id)}${c.signed_at ? ` · Signed ${fmtDate(c.signed_at, c.location_id)}` : ''}`}
            tags={<Tag tone={badge.tone}>{badge.text}</Tag>}
          />
        )
      }}
    />
    </>
  )
}

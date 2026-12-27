// MOBILE-RADAR — read-only radar glance.
//
// A headline-numbers view of the churn radar, reached from the
// More tab. Read-only by design: the scored member/contact lists and
// every triage action (win-back, quarantine, cleanup) stay on the web
// radar. This screen shows the summary counts, the week-over-week
// trend (once the weekly snapshot crons have run), and the outreach /
// follow-up effectiveness lines.
//
// It renders for a user with the mobile churn_radar permission; the More-tab
// row that routes here is gated on the same key. CONTACTLOG.2 retired the
// Lead Radar half (the web board's "Not contacted" filter replaces it).

import { useState, useEffect, useCallback } from 'react'
import {
  View, ScrollView, RefreshControl, ActivityIndicator,
} from 'react-native'
import { Text } from '../../../components/ui/Text'
import { Stack } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { useAuth } from '../../../lib/auth-context'
import { canMobile } from '../../../lib/permissions'
import { fetchRadarGlance } from '../../../lib/radar-api'
import { overdueValueNote, overdueValueText } from '../../../lib/arrears-estimate-label'
import BackHeaderLeft from '../../../components/BackHeaderLeft'
import { colors } from '../../../lib/colors'

// Whole euros — the glance never needs cent precision.
function fmtMoney(cents) {
  return `€${Math.round((Number(cents) || 0) / 100).toLocaleString('en-IE')}`
}

function fmtCount(n) {
  return String(Number(n) || 0)
}

// One metric row spec: how to read + colour each line.
//   goodDir: 'up' | 'down' | null — which delta direction is "good"
//   money:   format the value + delta as euros
const CHURN_ROWS = [
  { label: 'Active base',     key: 'activeBase',         goodDir: 'up'   },
  { label: 'At risk',        key: 'atRisk',             goodDir: 'down' },
  { label: 'High risk',      key: 'highRisk',           goodDir: 'down' },
  { label: 'Overdue',        key: 'overdue',            goodDir: 'down' },
  { label: 'Paused',         key: 'paused',             goodDir: null   },
  { label: 'Quarantine',     key: 'quarantine',         goodDir: 'down' },
  { label: 'Revenue at risk', key: 'revenueAtRiskCents', goodDir: 'down', money: true },
  { label: 'Overdue value',  key: 'overdueValueCents',  goodDir: 'down', money: true },
]

// ▲ / ▼ delta vs last week. Green when the move is in the good
// direction, red when bad, grey when the metric has no good direction
// or hasn't moved. Null trend (no snapshot yet) renders nothing.
function TrendDelta({ delta, goodDir, money }) {
  if (delta == null || !Number.isFinite(delta)) return null
  if (delta === 0) {
    return <Text className="text-[13px] text-un1t-muted mt-0.5">— no change</Text>
  }
  const up = delta > 0
  const good = goodDir && ((up && goodDir === 'up') || (!up && goodDir === 'down'))
  const bad = goodDir && !good
  const color = good ? 'text-un1t-accent' : bad ? 'text-un1t-danger' : 'text-un1t-muted'
  const mag = money ? fmtMoney(Math.abs(delta)) : Math.abs(delta)
  return (
    <Text className={`text-[13px] mt-0.5 ${color}`}>
      {up ? '▲' : '▼'} {mag} vs last wk
    </Text>
  )
}

function StatRow({ label, value, delta, goodDir, money, isLast }) {
  return (
    <View
      className={`flex-row items-center justify-between px-4 py-3 ${
        !isLast ? 'border-b border-un1t-border' : ''
      }`}
    >
      <Text className="text-sm text-un1t-subtle flex-1">{label}</Text>
      <View className="items-end">
        <Text className="text-base font-semibold text-un1t-text">{value}</Text>
        <TrendDelta delta={delta} goodDir={goodDir} money={money} />
      </View>
    </View>
  )
}

function RadarCard({ icon, title, subtitle, children }) {
  return (
    <View className="mb-6">
      <View className="flex-row items-center px-1 mb-2">
        <Ionicons name={icon} size={16} color={colors.subtle} style={{ marginRight: 6 }} />
        <Text className="text-[13px] font-semibold text-un1t-subtle">
          {title}
        </Text>
      </View>
      {subtitle && (
        <Text className="text-[13px] text-un1t-muted px-1 mb-2">{subtitle}</Text>
      )}
      <View className="bg-un1t-surface border border-un1t-border rounded-2xl overflow-hidden">
        {children}
      </View>
    </View>
  )
}

function EffectivenessLine({ text }) {
  return (
    <View className="px-4 py-3 border-t border-un1t-border bg-un1t-border/20">
      <Text className="text-[13px] text-un1t-subtle">{text}</Text>
    </View>
  )
}

export default function RadarGlance() {
  const { activeLocation, profile } = useAuth()
  const canChurn = !!profile && canMobile(profile, 'churn_radar', activeLocation)

  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(null)

  const load = useCallback(async () => {
    if (!activeLocation) return
    setError(null)
    const res = await fetchRadarGlance({ locationId: activeLocation.id })
    if (!res.success) {
      setError(res.error || 'Failed to load the radar')
      setData(null)
      return
    }
    setData(res.data || { churn: null })
  }, [activeLocation])

  useEffect(() => {
    setLoading(true)
    load().finally(() => setLoading(false))
  }, [load])

  async function onRefresh() {
    setRefreshing(true)
    await load()
    setRefreshing(false)
  }

  const churn = data?.churn || null

  return (
    <View className="flex-1 bg-un1t-bg">
      {/* radar/ is a single-screen sub-stack pushed from /more, so
          iOS won't auto-render a back chevron — opt in. */}
      <Stack.Screen
        options={{
          title: 'Radar',
          headerLeft: () => <BackHeaderLeft label="More" fallbackHref="/(tabs)/more" />,
        }}
      />

      <ScrollView
        contentContainerClassName="px-4 pt-4 pb-10"
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.text} />
        }
      >
        {error && (
          <View className="bg-tone-rose border border-tone-rose rounded-xl p-3 mb-3">
            <Text className="text-un1t-danger text-sm">{error}</Text>
          </View>
        )}

        {loading ? (
          <View className="py-16 items-center">
            <ActivityIndicator />
          </View>
        ) : (
          <>
            {churn && (
              <RadarCard
                icon="pulse-outline"
                title="Churn radar"
                subtitle="At-risk members across the active base."
              >
                {CHURN_ROWS.map((r, i) => (
                  <StatRow
                    key={r.key}
                    label={r.label}
                    value={r.key === 'overdueValueCents' ? overdueValueText(churn, fmtMoney) : r.money ? fmtMoney(churn[r.key]) : fmtCount(churn[r.key])}
                    delta={churn.trend?.deltas?.[r.key]}
                    goodDir={r.goodDir}
                    money={r.money}
                    isLast={i === CHURN_ROWS.length - 1 && !churn.recovery?.contacted}
                  />
                ))}
                {overdueValueNote(churn) && (
                  <Text className="text-[13px] text-un1t-subtle px-4 py-2">Overdue value {overdueValueNote(churn)}</Text>
                )}
                {churn.recovery?.contacted > 0 && (
                  <EffectivenessLine
                    text={`Outreach: ${churn.recovery.recovered} of ${churn.recovery.contacted} members contacted in the last 90 days came back training (${Math.round((churn.recovery.recoveryRate || 0) * 100)}%).`}
                  />
                )}
              </RadarCard>
            )}

            {data?.churnError && canChurn && (
              <View className="bg-tone-apricot border border-tone-apricot rounded-xl p-3 mb-6">
                <Text className="text-tone-apricot-ink text-[13px]">
                  Churn radar could not be loaded right now. Pull down to retry.
                </Text>
              </View>
            )}

            {!churn && !error && (
              <View className="py-16 items-center px-6">
                <Ionicons name="radio-outline" size={32} color={colors.subtle} />
                <Text className="text-base font-semibold text-un1t-text mt-3">
                  Nothing to show
                </Text>
                <Text className="text-[13px] text-un1t-subtle text-center mt-1">
                  The radar has no data for this location yet.
                </Text>
              </View>
            )}

            {churn && (
              <Text className="text-[13px] text-un1t-muted text-center mt-1 px-4">
                Read-only glance. Open the radar on the web to contact members
                or run win-backs.
              </Text>
            )}
          </>
        )}
      </ScrollView>
    </View>
  )
}

// INCPLAN.3 — one staff incentive plan, read-only: pay now, the tier each studio has reached, the
// quarter's KPIs with their status in words, pay due month by month, and the year's quarters. The same
// figures the web plan page shows, with the same words (shared/incentive-words). No entry, lock, reopen
// or end on the phone: those stay on the web, for an organisation admin.
//
// GET /api/incentive-plans/[id] decides who may see the plan (404 otherwise) and redacts it for the
// person reading: a holder never gets the profit minimum or result, or an event's sales. This screen
// reads the profit check by its state only, whatever else an answer carries.
//
// Unknown is never zero: a figure that is null says so in words.
import { useState, useEffect, useCallback } from 'react'
import { View, ScrollView, ActivityIndicator, RefreshControl } from 'react-native'
import { Text } from '../../../components/ui/Text'
import { useLocalSearchParams, Stack } from 'expo-router'
import {
  NOT_KNOWN, NOT_TRACKED, WORKED_OUT, euro, formatKpiValue, kpiLabel, kpiWaitsOnPerson, kpiStatusWords,
  ENDED, lastDayNote, bonusWords, paidTierWords, payDueMonthNote, nextTierWords, monthLabel, quarterLabel, profitCheckWords, quarterTotalWords,
} from 'shared/incentive-words'
import { useAuth } from '../../../lib/auth-context'
import { getPlan, planStudios } from '../../../lib/incentive-plans-api'
import BackHeaderLeft from '../../../components/BackHeaderLeft'
import { colors } from '../../../lib/colors'

const NOT_AVAILABLE = 'This plan is not available.'

// kpiStatusWords' tone, coloured as the web chips are (the words carry the meaning, never colour alone).
const TONES = {
  good: { bg: 'bg-tone-mint', fg: 'text-tone-mint-ink' },
  half: { bg: 'bg-tone-apricot', fg: 'text-tone-apricot-ink' },
  below: { bg: 'bg-tone-rose', fg: 'text-tone-rose-ink' },
  waiting: { bg: 'bg-un1t-selected', fg: 'text-un1t-accent-hover' },
  unknown: { bg: 'bg-tone-neutral', fg: 'text-un1t-subtle' },
}

function Chip({ words, tone = 'unknown' }) {
  const { bg, fg } = TONES[tone] || TONES.unknown
  return (
    <View className={`self-start rounded-full px-2 py-0.5 ${bg}`}>
      <Text className={`text-[13px] font-medium ${fg}`}>{words}</Text>
    </View>
  )
}

function Card({ title, note, children }) {
  return (
    <View className="bg-white border border-un1t-border rounded-2xl p-4 mb-3">
      {title ? <Text className="text-[15px] font-bold text-un1t-text" accessibilityRole="header">{title}</Text> : null}
      {note ? <Text className="text-[13px] text-un1t-subtle mt-0.5">{note}</Text> : null}
      <View className={title || note ? 'mt-2' : ''}>{children}</View>
    </View>
  )
}

// The label keeps its own width (up to just over half the line) and the value wraps in the rest: a long
// value ("Worked out once the year's quarters are signed off.") must never squeeze its label.
function Row({ label, value, strong = false }) {
  return (
    <View className="flex-row justify-between py-1">
      <Text className="text-sm text-un1t-subtle max-w-[55%] mr-3">{label}</Text>
      <Text className={`text-sm flex-1 text-right ${strong ? 'font-semibold' : ''} text-un1t-text`}>{value}</Text>
    </View>
  )
}

function Notice({ children }) {
  return (
    <View className="rounded-xl border border-tone-apricot bg-tone-apricot px-3 py-2 mb-3">
      <Text className="text-sm text-tone-apricot-ink">{children}</Text>
    </View>
  )
}

// Pay now: the month's total, then its lines (base, tier supplement, anything due this month). A plan
// that has ended pays nothing now: it says Ended with its last day, and Pay due below keeps what it paid.
function PayNow({ pay, nextTier, paidTier, unreadable, endedPlan }) {
  if (endedPlan) {
    const lastDay = lastDayNote(endedPlan)
    return (
      <Card title="Pay now">
        <Text className="text-xl font-extrabold text-un1t-text">{ENDED}</Text>
        {lastDay ? <Text className="text-sm text-un1t-subtle mt-1">{lastDay}</Text> : null}
      </Card>
    )
  }
  const lines = Array.isArray(pay?.lines) ? pay.lines : []
  return (
    <Card title="Pay now (provisional)">
      <Text className="text-2xl font-extrabold text-un1t-text">{euro(pay?.total) ?? NOT_KNOWN}</Text>
      {lines.length > 0
        ? lines.map((line, index) => <Row key={`${line.kind}:${index}`} label={line.label || ''} value={euro(line.amount) ?? NOT_KNOWN} />)
        : unreadable ? <Text className="text-[13px] text-un1t-subtle mt-1">{`${NOT_KNOWN}: the entered figures could not be read.`}</Text> : null}
      <Row label="Next tier" value={nextTierWords(nextTier, paidTier)} />
    </Card>
  )
}

// The tier being paid, then each studio's members this month and how far it is to the next tier.
function Tiers({ terms, studios, counts, paidTier, ended }) {
  const tiers = [...(terms?.tiers || [])].sort((a, b) => a.tier - b.tier)
  return (
    <Card title="Tier" note="This month, provisional">
      {ended ? null : <Row label="Paid now" value={paidTierWords(paidTier) ?? NOT_KNOWN} strong />}
      {studios.map((studio) => {
        const count = counts?.[studio.id]?.qualifying
        if (typeof count !== 'number') return <Row key={studio.id} label={studio.name} value={NOT_TRACKED} />
        const next = tiers.find((t) => typeof t.thresholds?.[studio.id] === 'number' && count < t.thresholds[studio.id])
        const toNext = next ? `${next.thresholds[studio.id] - count} to Tier ${next.tier}` : 'Top tier reached'
        return <Row key={studio.id} label={studio.name} value={`${count} ${count === 1 ? 'member' : 'members'} · ${toNext}`} />
      })}
    </Card>
  )
}

// `kpi` is the KPI with its terms' direction: a pass-or-fail one, like an entered one, waits on a person.
function KpiCell({ kpi, value, level, unread }) {
  const figure = value && typeof value === 'object' ? value.figure : value
  const shown = formatKpiValue(kpi.key, figure)
  const status = kpiStatusWords(level, { entered: !unread && kpiWaitsOnPerson(kpi) })
  return (
    <View className="flex-row items-center">
      {shown !== null ? <Text className="text-sm font-medium text-un1t-text mr-2">{shown}</Text> : null}
      {typeof value === 'boolean' ? <Text className="text-sm font-medium text-un1t-text mr-2">{value ? 'Passed' : 'Not passed'}</Text> : null}
      <Chip words={status.words} tone={status.tone} />
    </View>
  )
}

// The quarter's KPIs so far: each studio's figure and status for a per-studio KPI, one for a combined one.
function Kpis({ kpis, terms, studios, unknown }) {
  if (!Array.isArray(kpis) || kpis.length === 0) return null
  const termsByKey = new Map((terms?.kpis || []).map((t) => [t.key, t]))
  const eventsUnread = Array.isArray(unknown) && unknown.includes('events')
  return (
    <Card title="KPIs for the quarter so far" note="Provisional until signed off">
      {kpis.map((k) => {
        const unread = k.key === 'events' && eventsUnread
        const perStudio = k.scope === 'per_studio_half'
        const kpi = { ...(termsByKey.get(k.key) || k), key: k.key }
        return (
          <View key={k.key} className="border-t border-un1t-border pt-2 mt-2">
            <Text className="text-sm font-semibold text-un1t-text">{kpiLabel(k.key)}</Text>
            {k.left_out ? (
              <Text className="text-[13px] text-un1t-subtle mt-1">No events this quarter</Text>
            ) : perStudio ? (
              studios.map((studio) => (
                <View key={studio.id} className="flex-row justify-between items-center mt-1">
                  <Text className="text-[13px] text-un1t-subtle flex-1 mr-2">{studio.name}</Text>
                  {k.key === 'events' && k.values && typeof k.values === 'object' && !(studio.id in k.values)
                    ? <Text className="text-[13px] text-un1t-subtle">No events this quarter</Text>
                    : <KpiCell kpi={kpi} value={k.values?.[studio.id] ?? null} level={k.level?.[studio.id] ?? null} unread={unread} />}
                </View>
              ))
            ) : (
              <View className="flex-row justify-between items-center mt-1">
                <Text className="text-[13px] text-un1t-subtle flex-1 mr-2">All studios combined</Text>
                <KpiCell kpi={kpi} value={k.values ?? null} level={typeof k.level === 'string' ? k.level : null} unread={unread} />
              </View>
            )}
            <Row label="Earned so far" value={euro(k.earned) ?? NOT_KNOWN} />
          </View>
        )
      })}
    </Card>
  )
}

// Pay due month by month for the year so far; a locked month is what its lock stored.
function PayDue({ months, yearBonusDue }) {
  const list = Array.isArray(months) ? months : []
  if (list.length === 0 && !yearBonusDue) return null
  return (
    <Card title="Pay due" note="A provisional month can still change until it is locked.">
      {list.map((m) => (
        <View key={m.month} className="flex-row justify-between items-center py-1.5 border-t border-un1t-border">
          <View className="flex-1 mr-2">
            <Text className="text-sm font-medium text-un1t-text">{monthLabel(m.month)}</Text>
            <Text className="text-[13px] text-un1t-subtle">{payDueMonthNote(m)}</Text>
          </View>
          <Text className="text-sm font-semibold text-un1t-text">{euro(m.pay?.total) ?? NOT_KNOWN}</Text>
        </View>
      ))}
      {yearBonusDue ? (
        <View className="flex-row justify-between items-center py-1.5 border-t border-un1t-border">
          <View className="flex-1 mr-2">
            <Text className="text-sm font-medium text-un1t-text">{`KPI bonus for ${yearBonusDue.year}`}</Text>
            <Text className="text-[13px] text-un1t-subtle">All its quarters are signed off.</Text>
          </View>
          <Text className="text-sm font-semibold text-un1t-text">{euro(yearBonusDue.amount) ?? NOT_KNOWN}</Text>
        </View>
      ) : null}
    </Card>
  )
}

// A year's quarters: each quarter's KPI total and its profit check (by state only), then the year's bonus.
function Quarters({ year, quarters, yearBonus }) {
  if (!Array.isArray(quarters) || quarters.length === 0) return null
  return (
    <Card title={`Quarters of ${year}`}>
      {quarters.map((q) => (
        <View key={q.key} className="py-1.5 border-t border-un1t-border">
          <View className="flex-row justify-between items-center">
            <Text className="text-sm font-medium text-un1t-text flex-1 mr-2">
              {`${quarterLabel(q.key)}${q.closed ? '' : ' (so far, provisional)'}${q.status === 'locked' ? ' · Locked' : ''}`}
            </Text>
            <Text className="text-sm font-semibold text-un1t-text">{quarterTotalWords(q)}</Text>
          </View>
          <Text className="text-[13px] text-un1t-subtle">{`Profit check: ${profitCheckWords(q.profit_gate?.passed ?? null)}`}</Text>
        </View>
      ))}
      <Row label={`${year} bonus`} value={euro(yearBonus) ?? WORKED_OUT} strong />
    </Card>
  )
}

export default function PlanDetailScreen() {
  const { id } = useLocalSearchParams()
  const { locations } = useAuth()

  const [detail, setDetail] = useState(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(null)

  const load = useCallback(async () => {
    try {
      const doc = await getPlan(id)
      setError(null)
      setDetail(doc)
    } catch (err) {
      setError(err?.message || 'Failed to load')
    }
  }, [id])

  useEffect(() => {
    setLoading(true)
    load().finally(() => setLoading(false))
  }, [load])
  async function onRefresh() { setRefreshing(true); await load(); setRefreshing(false) }

  const header = <Stack.Screen options={{ title: 'Plan', headerLeft: () => <BackHeaderLeft label="Plans" fallbackHref="/plan" /> }} />

  if (loading) {
    return (
      <View className="flex-1 bg-un1t-bg items-center justify-center">
        {header}
        <ActivityIndicator color={colors.subtle} />
      </View>
    )
  }
  if (error || !detail) {
    return (
      <ScrollView
        className="flex-1 bg-un1t-bg"
        contentContainerStyle={{ flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.subtle} />}
      >
        {header}
        {error
          ? <Text className="text-sm text-tone-rose-ink text-center">{error}</Text>
          : <Text className="text-sm text-un1t-subtle text-center">{NOT_AVAILABLE}</Text>}
      </ScrollView>
    )
  }

  const { plan, person, version, measures } = detail
  const studios = planStudios(plan?.location_ids, locations)
  const unreadable = detail.inputs_unreadable === true
  const ended = detail.state === 'ended'
  const unknownCount = Array.isArray(measures?.unknown) ? measures.unknown.length : 0
  const bonus = bonusWords(detail.bonus_so_far, { unreadable })
  const previous = detail.previous_year

  return (
    <>
      {header}
      <ScrollView
        className="flex-1 bg-un1t-bg"
        contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.subtle} />}
      >
        <View className="mb-4">
          <Text className="text-2xl font-bold text-un1t-text" accessibilityRole="header">{person?.name ? `${person.name}’s plan` : 'Plan'}</Text>
          {plan?.role_label ? <Text className="text-sm text-un1t-subtle mt-1">{plan.role_label}</Text> : null}
          {measures?.month ? <Text className="text-[13px] text-un1t-muted mt-1">{`${monthLabel(measures.month)} · month to date (provisional)`}</Text> : null}
        </View>

        {unknownCount > 0 ? <Notice>{`Some figures could not be read just now. They show as “${NOT_TRACKED}”, never as zero.`}</Notice> : null}
        {unreadable ? <Notice>The figures typed in could not be read just now. Anything that depends on them shows as not known, never as zero.</Notice> : null}

        <PayNow pay={detail.pay} nextTier={detail.next_tier} paidTier={detail.paid_tier} unreadable={unreadable} endedPlan={ended ? plan : null} />
        <Card title="KPI bonus this year" note={bonus.note}>
          <Text className="text-xl font-extrabold text-un1t-text">{bonus.value}</Text>
        </Card>
        <Tiers terms={version?.terms} studios={studios} counts={measures?.byLocation} paidTier={detail.paid_tier} ended={ended} />
        <Kpis kpis={detail.kpis} terms={version?.terms} studios={studios} unknown={detail.kpis_unknown} />
        <PayDue months={detail.months} yearBonusDue={detail.year_bonus_due} />
        {previous ? <Quarters year={previous.year} quarters={previous.quarters} yearBonus={previous.year_bonus} /> : null}
        <Quarters year={detail.year} quarters={detail.quarters} yearBonus={detail.year_bonus} />
      </ScrollView>
    </>
  )
}

// PHONEMKT.1 — the parts the Ads report and Email results screens share.
import { useState } from 'react'
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, View } from 'react-native'
import { Text } from '../ui/Text'
import Notice from '../ui/Notice'
import { bestDay, dayLabel } from '../../lib/marketing-report'
import { colors } from '../../lib/colors'

/** A page that is pulled down to read again. */
export function ReportPage({ onRefresh, children }) {
  const [refreshing, setRefreshing] = useState(false)
  async function refresh() {
    setRefreshing(true)
    try { await onRefresh() } finally { setRefreshing(false) }
  }
  return (
    <ScrollView
      className="flex-1 bg-un1t-bg"
      contentContainerClassName="px-4 pb-10"
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.accent} />}
    >
      {children}
    </ScrollView>
  )
}

export function NotAvailable({ what, studio }) {
  return (
    <View className="flex-1 bg-un1t-bg items-center px-6 py-16">
      <Text className="text-row font-semibold text-un1t-text">Not available</Text>
      <Text className="mt-1 text-center text-[15px] text-un1t-subtle">{what} for you at {studio || 'this studio'}.</Text>
    </View>
  )
}

export function Quiet({ children, className = '' }) {
  return <Text className={`text-[15px] leading-[21px] text-un1t-subtle ${className}`.trim()}>{children}</Text>
}

/** A section's spinner or failure, or its content once `data` is there. */
export function Loaded({ report, children }) {
  if (report.loading) return <View className="items-center py-8"><ActivityIndicator color={colors.accent} accessibilityLabel="Loading" /></View>
  if (report.error) return <Notice tone="rose" onAction={report.reload} actionLabel="Try again">{report.error}</Notice>
  return report.data == null ? null : children(report.data)
}

/** A label, its figure and a bar. `percent` is 0 to 100. */
export function StepBar({ label, figure, percent, flagged = false }) {
  return (
    <View>
      <View className="flex-row items-baseline justify-between gap-3">
        <Text className="flex-1 text-[15px] text-un1t-text">{label}</Text>
        <Text className="text-[15px] font-semibold text-un1t-text">{figure}</Text>
      </View>
      <View className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-un1t-control">
        <View
          className="h-full rounded-full"
          style={{ width: `${Math.min(100, Math.max(0, percent))}%`, backgroundColor: flagged ? colors.tone.apricot.ink : colors.accent }}
        />
      </View>
    </View>
  )
}

const CHART_HEIGHT = 110

/** One bar a day. Press a day for its figure; until then it names the best one. */
export function DayBars({ title, days, field, format }) {
  const [picked, setPicked] = useState(null)
  const best = bestDay(days, field)
  const shown = days.find((d) => d.date === picked) || null
  const max = Number(best?.[field] ?? 0)
  const caption = shown
    ? `${dayLabel(shown.date)}: ${format(shown[field])}`
    : best ? `Most in a day: ${format(best[field])}, ${dayLabel(best.date)}` : 'None in this period'
  return (
    <View className="mb-3 rounded-2xl bg-un1t-surface p-4">
      <Text className="text-row font-semibold text-un1t-text" accessibilityRole="header">{title}</Text>
      <Text className="mt-0.5 text-[15px] text-un1t-subtle" accessibilityLiveRegion="polite">{caption}</Text>
      <View className="mt-3 flex-row items-end" style={{ height: CHART_HEIGHT, columnGap: 2 }}>
        {days.map((d) => {
          const value = Number(d[field]) || 0
          return (
            <Pressable
              key={d.date}
              onPress={() => setPicked(d.date === picked ? null : d.date)}
              accessibilityRole="button"
              accessibilityLabel={`${dayLabel(d.date)}, ${format(value)}`}
              className="h-full flex-1 justify-end"
            >
              <View
                className="rounded-t"
                style={{
                  height: value > 0 ? Math.max(3, Math.round((value / max) * CHART_HEIGHT)) : 1,
                  backgroundColor: value === 0 ? colors.border : d.date === picked ? colors.menu : colors.accent,
                }}
              />
            </Pressable>
          )
        })}
      </View>
      <View className="mt-1 flex-row justify-between">
        <Text className="text-[13px] text-un1t-subtle">{dayLabel(days[0].date)}</Text>
        {days.length > 1 ? <Text className="text-[13px] text-un1t-subtle">{dayLabel(days[days.length - 1].date)}</Text> : null}
      </View>
    </View>
  )
}

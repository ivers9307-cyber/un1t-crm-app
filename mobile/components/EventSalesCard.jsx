// W19 — the live sales card on the phone's event screen. Presentation only:
// every word and number on it comes from salesView (mobile/lib/event-sales.js),
// which reads GET /api/events/[id]/sales. Counts only: no money, no names.
//
// `res` is what api() returned, or null while the first read is out. A failed
// read says "unavailable"; it never draws zeros. The days are plain rows (a
// label, the count in words, and a bar drawn with two Views): no chart library.
import { View, ActivityIndicator } from 'react-native'
import { Text } from './ui/Text'
import { salesView, SALES_TITLE, SERIES_TITLE } from '../lib/event-sales'
import { colors } from '../lib/colors'

export default function EventSalesCard({ res, isRace = true }) {
  if (!res) {
    return (
      <View className="bg-un1t-surface rounded-2xl p-4 mb-4">
        <Text className="text-section font-semibold text-un1t-text mb-2" accessibilityRole="header">{SALES_TITLE}</Text>
        <ActivityIndicator color={colors.accent} />
      </View>
    )
  }
  const view = salesView(res, { isRace })
  // Refused at this studio: no card, which is not a read that failed.
  if (view.state === 'hidden') return null
  if (view.state !== 'ok') {
    return (
      <View className="bg-un1t-surface rounded-2xl p-4 mb-4">
        <Text className="text-section font-semibold text-un1t-text mb-1" accessibilityRole="header">{SALES_TITLE}</Text>
        <Text className="text-[15px] text-un1t-subtle">{view.note}</Text>
      </View>
    )
  }
  const series = view.series
  return (
    <View className="bg-un1t-surface rounded-2xl p-4 mb-4">
      <Text className="text-section font-semibold text-un1t-text mb-1" accessibilityRole="header">{SALES_TITLE}</Text>
      <Text className="text-[15px] text-un1t-subtle">{view.peopleLabel}</Text>
      <Text className="text-[28px] leading-[34px] font-semibold text-un1t-text">{view.people}</Text>
      <Text className="text-[15px] text-un1t-subtle">{view.bookings}</Text>
      {view.places ? (
        <Text className={`text-[15px] mt-2 ${view.places.full ? 'font-semibold text-un1t-text' : 'text-un1t-text'}`}>
          {view.places.full ? `Full: ${view.places.text}` : view.places.text}
        </Text>
      ) : null}
      {view.capped ? <Text className="text-[15px] text-un1t-subtle mt-2">{view.capped}</Text> : null}

      <View className="border-t border-un1t-border mt-3 pt-3">
        <Text className="text-row font-semibold text-un1t-text mb-0.5">{SERIES_TITLE}</Text>
        {series.state !== 'ok' ? (
          <Text className="text-[15px] text-un1t-subtle">{series.note}</Text>
        ) : (
          <View>
            <Text className="text-[15px] text-un1t-text mb-2">{series.summary}</Text>
            {series.rows.map((row) => (
              <View key={row.day} className="mb-2" accessible accessibilityLabel={`${row.label}${row.isEventDay ? ', event day' : ''}: ${row.text}`}>
                <View className="flex-row items-center justify-between">
                  <Text className="text-[15px] text-un1t-text shrink">{row.isEventDay ? `${row.label} · event day` : row.label}</Text>
                  <Text className="text-[15px] text-un1t-subtle ml-2">{row.text}</Text>
                </View>
                <View className="h-2 rounded-full bg-un1t-border mt-1 overflow-hidden">
                  {row.pct > 0 ? <View className="h-2 rounded-full bg-un1t-accent" style={{ width: `${row.pct}%` }} /> : null}
                </View>
              </View>
            ))}
            {series.earlier ? <Text className="text-[15px] text-un1t-subtle">{series.earlier}</Text> : null}
          </View>
        )}
      </View>
    </View>
  )
}

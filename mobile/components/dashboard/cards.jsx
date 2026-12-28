// Reusable building blocks for the three dashboards.
//
// KpiCard: a single number with a label, optionally with a tap target.
// KpiRow:  two KpiCards side-by-side (the iOS-native 2-up grid pattern).
// SectionHeader: the title above a list, with a count.
// PendingRow: a row in a "needs action" list with a leading icon, body
//             text, optional time, and a chevron.
// RequestRow: a row that is acted on in place. Its tags and its buttons are
//             under the words, so neither is ever squeezed by the other.

import { View, Pressable } from 'react-native'
import { Text } from '../ui/Text'
import SectionTitle from '../ui/SectionTitle'
import { Ionicons } from '@expo/vector-icons'
import { colors } from '../../lib/colors'

export function KpiCard({ label, value, sublabel, onPress, accent }) {
  const Wrap = onPress ? Pressable : View
  return (
    <Wrap
      onPress={onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      className="flex-1 bg-un1t-surface rounded-2xl p-4 active:bg-un1t-control-hover"
    >
      <Text className="text-[15px] text-un1t-subtle">
        {label}
      </Text>
      <Text className={`text-2xl font-semibold mt-0.5 ${accent || 'text-un1t-text'}`}>
        {value ?? '—'}
      </Text>
      {sublabel ? (
        <Text className="text-[13px] text-un1t-subtle mt-0.5">{sublabel}</Text>
      ) : null}
    </Wrap>
  )
}

export function KpiRow({ children }) {
  // Renders children with a small horizontal gap. Pass exactly two
  // KpiCards or a KpiCard + a placeholder <View />.
  return (
    <View className="flex-row mb-3" style={{ columnGap: 12 }}>
      {children}
    </View>
  )
}

export function SectionHeader({ title, action, count }) {
  return (
    <SectionTitle
      className="mt-5 mb-1"
      right={(
        <>
          {count != null && count > 0 ? (
            <View className="min-w-[24px] min-h-[24px] px-1.5 rounded-full bg-un1t-accent items-center justify-center">
              <Text className="text-[13px] font-semibold text-white">{count}</Text>
            </View>
          ) : null}
          {action}
        </>
      )}
    >
      {title}
    </SectionTitle>
  )
}

export function PendingRow({ icon, title, subtitle, time, onPress, isLast }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      className={`flex-row items-center gap-3 min-h-[56px] py-3 ${
        !isLast ? 'border-b border-un1t-border' : ''
      } ${onPress ? 'active:bg-un1t-surface' : ''}`}
    >
      {icon ? <Ionicons name={icon} size={22} color={colors.accent} /> : null}
      <View className="flex-1">
        <Text className="text-base font-medium text-un1t-text" numberOfLines={2}>
          {title}
        </Text>
        {subtitle ? (
          <Text className="text-[15px] text-un1t-subtle mt-0.5" numberOfLines={2}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {time ? (
        <Text className="text-[15px] font-semibold text-un1t-text">{time}</Text>
      ) : null}
      {onPress ? (
        <Ionicons name="chevron-forward" size={18} color={colors.subtle} />
      ) : null}
    </Pressable>
  )
}

/**
 * @param {object} props
 * @param {string} props.icon
 * @param {string} props.title
 * @param {Array<string|null|undefined>} [props.details]  one line each; empty ones are left out
 * @param {React.ReactNode} [props.tags]
 * @param {React.ReactNode} [props.actions]               buttons, on their own line
 * @param {boolean} [props.isLast]
 */
export function RequestRow({ icon, title, details = [], tags = null, actions = null, isLast = false }) {
  return (
    <View className={`flex-row items-start gap-3 py-3 ${!isLast ? 'border-b border-un1t-border' : ''}`}>
      <Ionicons name={icon} size={22} color={colors.accent} />
      <View className="flex-1">
        <Text className="text-base font-medium text-un1t-text">{title}</Text>
        {details.filter(Boolean).map((line, i) => (
          <Text key={i} className="text-[15px] text-un1t-subtle mt-0.5" numberOfLines={3}>{line}</Text>
        ))}
        {tags ? <View className="flex-row flex-wrap gap-1.5 mt-1.5">{tags}</View> : null}
        {actions ? <View className="flex-row flex-wrap gap-2 mt-2.5">{actions}</View> : null}
      </View>
    </View>
  )
}

export function ListCard({ children, empty, emptyText }) {
  if (empty) {
    return <Text className="text-[15px] text-un1t-subtle py-2">{emptyText || 'Nothing pending.'}</Text>
  }
  return <View>{children}</View>
}

export function formatCurrency(n) {
  if (n == null) return '—'
  if (n >= 1000) return `€${(n / 1000).toFixed(1)}k`
  return `€${Math.round(n)}`
}

export function formatPercent(n) {
  if (n == null) return '—'
  return `${n}%`
}

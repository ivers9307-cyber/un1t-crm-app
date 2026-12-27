// One pending approval, rendered from the uniform ApprovalItem shape returned
// by /api/approvals/pending — works for every category. Approve = one tap;
// Decline defers to the parent (which opens a reason sheet).
import { View, Pressable, ActivityIndicator } from 'react-native'
import { Text } from '../ui/Text'
import { Ionicons } from '@expo/vector-icons'
import { colors } from '../../lib/colors'

function formatAmount(amount, currency) {
  if (amount == null) return null
  const sym = currency === 'EUR' ? '€' : (currency ? `${currency} ` : '')
  return `${sym}${Number(amount).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

// `highlight` — amber ring marking the card a push tap was about
// (?focus= deep link from lib/notification-nav.js). Display-only.
// `children` — optional category-specific detail rendered above the buttons
// (INVOICEREVIEW.2: the contractor-invoice roster check).
export default function ApprovalCard({ item, busy, onApprove, onDecline, highlight, children }) {
  const amount = formatAmount(item.amount, item.currency)
  return (
    <View className={`bg-un1t-surface border rounded-2xl p-3.5 mb-2 ${highlight ? 'border-tone-apricot-ink' : 'border-un1t-border'}`}>
      <View className="flex-row items-start justify-between">
        <Text className="text-sm font-semibold text-un1t-text flex-1 mr-2" numberOfLines={1}>{item.title}</Text>
        {amount ? <Text className="text-sm font-semibold text-un1t-text">{amount}</Text> : null}
      </View>
      {item.subtitle ? <Text className="text-[13px] text-un1t-subtle mt-0.5" numberOfLines={2}>{item.subtitle}</Text> : null}
      {/* LEAVE.1 — server-provided advisory, e.g. "Clashes with 2 rostered shifts". */}
      {item.warning ? (
        <View className="flex-row items-center mt-1">
          <Ionicons name="warning-outline" size={11} color={colors.tone.apricot.ink} />
          <Text className="text-[13px] text-tone-apricot-ink ml-1" numberOfLines={1}>{item.warning}</Text>
        </View>
      ) : null}
      {item.meta ? (
        <View className="flex-row items-center mt-1">
          <Ionicons name="location-outline" size={11} color={colors.subtle} />
          <Text className="text-[13px] text-un1t-subtle ml-1" numberOfLines={1}>{item.meta}</Text>
        </View>
      ) : null}
      {children}
      <View className="flex-row gap-2 mt-2.5">
        <Pressable onPress={onApprove} disabled={busy}
          className="flex-1 flex-row items-center justify-center py-2 rounded-xl bg-un1t-accent active:opacity-80 disabled:opacity-50">
          {busy
            ? <ActivityIndicator color={colors.bg} />
            : <><Ionicons name="checkmark" size={15} color={colors.bg} /><Text className="text-sm font-semibold text-white ml-1">Approve</Text></>}
        </Pressable>
        <Pressable onPress={onDecline} disabled={busy}
          className="flex-1 flex-row items-center justify-center py-2 rounded-xl border border-un1t-border active:opacity-60 disabled:opacity-50">
          <Ionicons name="close" size={15} color={colors.danger} />
          <Text className="text-sm font-semibold text-un1t-danger ml-1">Decline</Text>
        </Pressable>
      </View>
    </View>
  )
}

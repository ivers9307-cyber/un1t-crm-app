// One pending approval, rendered from the uniform ApprovalItem shape returned
// by /api/approvals/pending — works for every category. Approve = one tap;
// Decline defers to the parent (which opens a reason sheet).
import { View } from 'react-native'
import { Text } from '../ui/Text'
import Button from '../ui/Button'
import { Ionicons } from '@expo/vector-icons'
import { colors } from '../../lib/colors'

function formatAmount(amount, currency) {
  if (amount == null) return null
  const sym = currency === 'EUR' ? '€' : (currency ? `${currency} ` : '')
  return `${sym}${Number(amount).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

// `words` — a category's own button labels (APPROVAL_WORDS).
// `highlight` — amber ring marking the card a push tap was about
// (?focus= deep link from lib/notification-nav.js). Display-only.
// `children` — optional category-specific detail rendered above the buttons
// (INVOICEREVIEW.2: the contractor-invoice roster check).
export default function ApprovalCard({ item, busy, onApprove, onDecline, highlight, children, words, metaIcon = 'location-outline' }) {
  const amount = formatAmount(item.amount, item.currency)
  return (
    <View className={highlight ? 'mx-1 my-2 rounded-2xl border-2 border-tone-apricot-ink px-3 py-4' : 'border-t border-un1t-border px-4 py-4'}>
      <View className="flex-row items-start justify-between">
        <Text className="text-section leading-6 font-semibold text-un1t-text flex-1 mr-2" numberOfLines={2}>{item.title}</Text>
        {amount ? <Text className="text-section leading-6 font-semibold text-un1t-text">{amount}</Text> : null}
      </View>
      {item.subtitle ? <Text className="text-[15px] text-un1t-subtle mt-0.5" numberOfLines={3}>{item.subtitle}</Text> : null}
      {/* LEAVE.1 — server-provided advisory, e.g. "Clashes with 2 rostered shifts". */}
      {item.warning ? (
        <View className="flex-row items-center mt-1">
          <Ionicons name="warning-outline" size={16} color={colors.tone.apricot.ink} />
          <Text className="flex-1 text-[15px] text-tone-apricot-ink ml-1.5" numberOfLines={2}>{item.warning}</Text>
        </View>
      ) : null}
      {item.meta ? (
        <View className="flex-row items-center mt-1">
          <Ionicons name={metaIcon} size={16} color={colors.subtle} />
          <Text className="flex-1 text-[15px] text-un1t-subtle ml-1.5" numberOfLines={1}>{item.meta}</Text>
        </View>
      ) : null}
      {children}
      {/* The buttons grow to fill the line and wrap when large text needs it. */}
      <View className="flex-row flex-wrap gap-2 mt-3">
        <Button
          label={words?.approve || 'Approve'}
          icon={<Ionicons name="checkmark" size={18} color={colors.bg} />}
          loading={busy}
          onPress={onApprove}
          className="grow"
        />
        <Button variant="quietDanger" label={words?.decline || 'Decline'} disabled={busy} onPress={onDecline} className="grow" />
      </View>
    </View>
  )
}

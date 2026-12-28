// APPROVALS-STUDIO.1 — one customer approval in the hub's Customers tab.
// Says what the customer wants, why it needs a human, and how urgent it is;
// Approve executes through the same atomic PATCH as web (Glofox booking +
// in-thread confirmation), Decline defers to the parent's reason sheet.
// Distinct from ThreadApprovalCard (the in-conversation render) — this one
// works from the /api/approvals/pending item shape and adds the urgency chip
// and an Open chat jump.
import { View, Pressable } from 'react-native'
import { Text } from '../ui/Text'
import Button from '../ui/Button'
import Tag from '../ui/Tag'
import { Ionicons } from '@expo/vector-icons'
import { router } from 'expo-router'
import { APPROVAL_KIND_LABELS } from 'shared/approval-cards'
import { urgencyChip } from '../../lib/approvals'
import { colors } from '../../lib/colors'

const CHIP_TONES = { danger: 'rose', warn: 'apricot', muted: 'neutral' }

export default function CustomerApprovalCard({ item, busy, onApprove, onDecline, onClear, highlight }) {
  const chip = urgencyChip(item)
  const kindLabel = APPROVAL_KIND_LABELS[item.kind] || 'Customer request'
  // AGENT-RETRY.2 — a failed execution renders in fix-&-retry mode: the
  // operator fixes the problem in Glofox first, then the button re-runs the
  // action through the same PATCH (decline on a failed row would 409, so
  // retry is the only decision offered).
  const isFailed = !!item.failed
  const summary = item.details?.summary || item.subtitle || null
  const threadHref = item.conversationId && item.channel === 'whatsapp'
    ? `/whatsapp/${item.conversationId}`
    : item.conversationId && item.channel === 'instagram'
      ? `/instagram/${item.conversationId}`
      : null

  return (
    <View className={highlight ? 'mx-1 my-2 rounded-2xl border-2 border-tone-apricot-ink px-3 py-4' : 'border-t border-un1t-border px-4 py-4'}>
      <View className="flex-row flex-wrap items-center gap-1.5 mb-2">
        <Tag tone={item.kind === 'cancellation' ? 'rose' : 'plum'}>{kindLabel}</Tag>
        {isFailed ? <Tag tone="rose">Failed</Tag> : null}
        {chip.label ? <Tag tone={CHIP_TONES[chip.tone] || 'neutral'} className="ml-auto">{chip.label}</Tag> : null}
      </View>
      <Text className="text-section font-semibold text-un1t-text" numberOfLines={2}>{item.contactName || 'Customer'}</Text>
      {summary ? <Text className="text-[15px] text-un1t-text mt-0.5" numberOfLines={3}>{summary}</Text> : null}
      {isFailed && item.failedWhy ? (
        <Text className="text-[15px] text-tone-rose-ink mt-0.5" numberOfLines={4}>{item.failedWhy}</Text>
      ) : null}
      {/* AGENT-FUNNEL-CREDITS.1 — why it was flagged + what the account can
          book with, so the decision needs no Glofox lookup. */}
      {!isFailed && item.why ? (
        <Text className="text-[15px] text-un1t-subtle mt-0.5" numberOfLines={4}>{item.why}</Text>
      ) : null}
      {item.accountLine ? (
        <Text className="text-[15px] font-semibold text-un1t-text mt-0.5" numberOfLines={2}>{item.accountLine}</Text>
      ) : null}
      {item.customerNote ? (
        <Text className="text-[15px] text-un1t-subtle mt-0.5" numberOfLines={2}>“{item.customerNote}”</Text>
      ) : null}
      {/* The buttons grow to fill the line and wrap when large text needs it. */}
      <View className="flex-row flex-wrap gap-2 mt-3">
        <Button
          label={isFailed ? 'Fixed it, retry' : 'Approve'}
          icon={<Ionicons name={isFailed ? 'refresh' : 'checkmark'} size={18} color={colors.bg} />}
          loading={busy}
          onPress={onApprove}
          className="grow"
        />
        {!isFailed ? (
          <Button variant="quietDanger" label="Decline" disabled={busy} onPress={onDecline} className="grow" />
        ) : null}
        {/* APPROVALSQ.2 — quiet clear: closes the request, tells the customer
            nothing. Quiet styling on purpose (not red, not green); the
            parent's sheet confirms. */}
        {onClear ? (
          <Button variant="secondary" label="Clear" disabled={busy} onPress={onClear} className="grow" />
        ) : null}
      </View>
      {threadHref ? (
        <Pressable
          onPress={() => router.push(threadHref)}
          accessibilityRole="button"
          accessibilityLabel="Open chat"
          className="mt-1 min-h-[44px] flex-row items-center self-start active:opacity-60"
        >
          <Ionicons name="chatbubble-outline" size={18} color={colors.accent} />
          <Text className="text-[15px] font-semibold text-un1t-accent ml-2">Open chat</Text>
        </Pressable>
      ) : null}
    </View>
  )
}

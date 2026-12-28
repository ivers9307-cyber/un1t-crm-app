// One shift block in Manage mode: header (name + capacity chip), the assigned
// coaches (tap a coach → parent opens an action sheet), and "+ Add coach".
import { View, Pressable } from 'react-native'
import { Text } from '../ui/Text'
import { Ionicons } from '@expo/vector-icons'
import { timeRange, studioTodayIso } from '../../lib/dates'
import { useStudioZone } from '../../lib/use-studio-zone'
import { effShiftStart, effShiftEnd, initials } from '../../lib/schedule-team'
import { blockFillState, emptyBlockText, liveBlockAssignments, assignmentWindow } from '../../lib/schedule-manage'
import { briefingOf } from 'shared/shift-briefing'
import { colors } from '../../lib/colors'

// MOBILESCHED.2 — empty and short are different chips, as on the web calendar:
// red "No coach", amber "1 of 2". Over capacity stays red. SHIFTTYPE.1 — an
// admin shift is slate "Admin", the web card's admin tone: never red or amber.
const CHIP_BG = { empty: 'bg-tone-rose', short: 'bg-tone-apricot', over: 'bg-tone-rose', admin: 'bg-tone-neutral', ok: 'bg-un1t-border' }
const CHIP_TX = { empty: 'text-tone-rose-ink', short: 'text-tone-apricot-ink', over: 'text-tone-rose-ink', admin: 'text-un1t-subtle', ok: 'text-un1t-subtle' }

// REPLACE.1b — offerControl (mobile/lib/offer-cards.js blockOfferControl):
// { kind: 'offer' } draws "Offer to team"; { kind: 'offered', label } draws the
// offer's state line, which opens the Withdraw sheet; null draws nothing.
export default function BlockCard({ block, busy, onAddCoach, onCoachPress, offerControl = null, onOffer, onOfferPress }) {
  const tpl = block.shift_templates
  // Live coaches only: a cancelled row is a tombstone, not someone on the shift.
  const coaches = liveBlockAssignments(block)
  // TZ.14 — Manage mode shows the active studio's blocks: its calendar's today.
  const tz = useStudioZone()
  const fill = blockFillState(block, studioTodayIso(tz))
  const briefing = briefingOf(block)
  return (
    <View className="bg-un1t-surface border border-un1t-border rounded-2xl p-4 mb-2">
      <View className="flex-row items-center justify-between mb-2">
        <Text className="text-base font-semibold text-un1t-text flex-1 mr-2" numberOfLines={1}>{tpl?.name || 'Shift'}</Text>
        <View className={`px-2 py-0.5 rounded-full ${CHIP_BG[fill.state]}`}>
          <Text className={`text-[13px] font-bold ${CHIP_TX[fill.state]}`}>{fill.label}</Text>
        </View>
      </View>
      <View className="flex-row items-center mb-2">
        <Ionicons name="time-outline" size={13} color={colors.subtle} />
        <Text className="text-sm text-un1t-subtle ml-1">
          {timeRange(effShiftStart(block), effShiftEnd(block))}
        </Text>
      </View>
      {/* BLOCKEDIT.1 — the shift's briefing, as its coaches read it. Edited on the web. */}
      {briefing ? (
        <View className="flex-row items-start mb-2">
          <Ionicons name="document-text-outline" size={13} color={colors.subtle} />
          <Text className="text-[13px] text-un1t-text ml-1 flex-1" numberOfLines={3}>{briefing}</Text>
        </View>
      ) : null}

      {coaches.length === 0 ? (
        <Text className="text-[13px] text-un1t-muted italic mb-1">{emptyBlockText(block)}</Text>
      ) : coaches.map((a) => {
        const adj = !!(a.start_time_override || a.end_time_override)
        const win = adj ? assignmentWindow(block, a) : null
        return (
          <Pressable key={a.id} onPress={() => onCoachPress(a)} disabled={busy}
            className="flex-row items-center py-1.5 active:opacity-60">
            <View className="w-7 h-7 rounded-full bg-un1t-border items-center justify-center mr-2">
              <Text className="text-[13px] font-semibold text-un1t-text">{initials(a.profiles?.full_name)}</Text>
            </View>
            <Text className="text-sm text-un1t-text flex-1" numberOfLines={1}>{a.profiles?.full_name || 'Unknown'}</Text>
            {adj ? <Text className="text-[13px] text-tone-apricot-ink mr-1">{timeRange(win.start, win.end)}</Text> : null}
            <Ionicons name="ellipsis-horizontal" size={16} color={colors.subtle} />
          </Pressable>
        )
      })}

      <Pressable onPress={onAddCoach} disabled={busy}
        className="flex-row items-center justify-center mt-2 py-2 rounded-xl border border-dashed border-un1t-border active:opacity-60">
        <Ionicons name="add" size={16} color={colors.text} />
        <Text className="text-sm font-medium text-un1t-text ml-1">Add coach</Text>
      </Pressable>

      {offerControl?.kind === 'offer' ? (
        <Pressable onPress={onOffer} disabled={busy} accessibilityRole="button"
          className="flex-row items-center justify-center mt-2 py-2 rounded-xl border border-un1t-border active:opacity-60">
          <Ionicons name="megaphone-outline" size={15} color={colors.text} />
          <Text className="text-sm font-medium text-un1t-text ml-1">Offer to team</Text>
        </Pressable>
      ) : null}
      {offerControl?.kind === 'offered' ? (
        <Pressable onPress={onOfferPress} disabled={busy} accessibilityRole="button"
          accessibilityHint="Opens the option to withdraw the offer"
          className="flex-row items-start mt-2 py-1.5 active:opacity-60">
          <Ionicons name="megaphone-outline" size={14} color={colors.subtle} />
          <Text className="text-[13px] text-un1t-subtle ml-1 flex-1" numberOfLines={2}>{offerControl.label}</Text>
        </Pressable>
      ) : null}
    </View>
  )
}

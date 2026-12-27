// One shift block in Manage mode: header (name + capacity chip), the assigned
// coaches (tap a coach → parent opens an action sheet), and "+ Add coach".
import { View, Pressable } from 'react-native'
import { Text } from '../ui/Text'
import Avatar from '../ui/Avatar'
import Button from '../ui/Button'
import Tag from '../ui/Tag'
import { Ionicons } from '@expo/vector-icons'
import { timeRange, studioTodayIso } from '../../lib/dates'
import { useStudioZone } from '../../lib/use-studio-zone'
import { effShiftStart, effShiftEnd } from '../../lib/schedule-team'
import { blockFillState, emptyBlockText, liveBlockAssignments, assignmentWindow } from '../../lib/schedule-manage'
import { briefingOf } from 'shared/shift-briefing'
import { colors } from '../../lib/colors'

// MOBILESCHED.2 — empty and short are different chips, as on the web calendar:
// rose "No coach", apricot "1 of 2". Over capacity stays rose. SHIFTTYPE.1 — an
// admin shift is neutral "Admin", the web card's admin tone: never rose or apricot.
const FILL_TONE = { empty: 'rose', short: 'apricot', over: 'rose', admin: 'neutral', ok: 'mint' }
// Buttons on the card's grey ground are white, so they show.
const ON_CARD = { backgroundColor: colors.bg }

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
    <View className="bg-un1t-surface rounded-2xl p-4 mb-3">
      <View className="flex-row items-start justify-between gap-2 mb-1">
        <Text className="text-base font-semibold text-un1t-text flex-1" numberOfLines={2}>{tpl?.name || 'Shift'}</Text>
        <Tag tone={FILL_TONE[fill.state]}>{fill.label}</Tag>
      </View>
      <View className="flex-row items-center mb-2">
        <Ionicons name="time-outline" size={16} color={colors.subtle} />
        <Text className="text-[15px] text-un1t-subtle ml-1.5">
          {timeRange(effShiftStart(block), effShiftEnd(block))}
        </Text>
      </View>
      {/* BLOCKEDIT.1 — the shift's briefing, as its coaches read it. Edited on the web. */}
      {briefing ? (
        <View className="flex-row items-start mb-2">
          <Ionicons name="document-text-outline" size={16} color={colors.subtle} />
          <Text className="text-[15px] text-un1t-text ml-1.5 flex-1" numberOfLines={3}>{briefing}</Text>
        </View>
      ) : null}

      {coaches.length === 0 ? (
        <Text className="text-[15px] text-un1t-subtle mb-1">{emptyBlockText(block)}</Text>
      ) : coaches.map((a) => {
        const adj = !!(a.start_time_override || a.end_time_override)
        const win = adj ? assignmentWindow(block, a) : null
        return (
          <Pressable key={a.id} onPress={() => onCoachPress(a)} disabled={busy}
            accessibilityRole="button" accessibilityHint="Opens what you can do with this shift"
            className="flex-row items-center gap-3 min-h-[48px] py-1.5 active:opacity-60">
            <Avatar name={a.profiles?.full_name} size={34} />
            <View className="flex-1">
              <Text className="text-base text-un1t-text" numberOfLines={2}>{a.profiles?.full_name || 'Unknown'}</Text>
              {adj ? <Text className="text-[13px] text-tone-apricot-ink">{timeRange(win.start, win.end)}</Text> : null}
            </View>
            <Ionicons name="ellipsis-horizontal" size={18} color={colors.subtle} />
          </Pressable>
        )
      })}

      <View className="flex-row flex-wrap gap-2 mt-2">
        <Button variant="secondary" size="sm" label="Add coach" onPress={onAddCoach} disabled={busy}
          icon={<Ionicons name="add" size={18} color={colors.accent} />} className="grow" style={ON_CARD} />
        {offerControl?.kind === 'offer' ? (
          <Button variant="secondary" size="sm" label="Offer to team" onPress={onOffer} disabled={busy}
            icon={<Ionicons name="megaphone-outline" size={17} color={colors.accent} />} className="grow" style={ON_CARD} />
        ) : null}
      </View>
      {offerControl?.kind === 'offered' ? (
        <Pressable onPress={onOfferPress} disabled={busy} accessibilityRole="button"
          accessibilityHint="Opens the option to withdraw the offer"
          className="flex-row items-center min-h-[44px] mt-1 py-1.5 active:opacity-60">
          <Ionicons name="megaphone-outline" size={16} color={colors.subtle} />
          <Text className="text-[15px] text-un1t-subtle ml-1.5 flex-1" numberOfLines={3}>{offerControl.label}</Text>
        </Pressable>
      ) : null}
    </View>
  )
}

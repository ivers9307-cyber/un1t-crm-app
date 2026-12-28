// Bottom-sheet picker of coaches: "Add coach" for a manager's block (the default), or "Ask a coach to cover" for a coach's targeted swap (title / emptyText props). Pure-presentational:
// receives the already-fetched staff array and, CANDIDATES.1, the ranked
// answer for the block; every decision is candidatePickerView's
// (mobile/lib/candidates-view.js, tested). Every row stays pickable.
import { View, Pressable, Modal, ScrollView, ActivityIndicator } from 'react-native'
import { Text } from '../ui/Text'
import Avatar from '../ui/Avatar'
import Button from '../ui/Button'
import SheetHeader from './SheetHeader'
import { candidatePickerView, CANDIDATE_TONE_CLASS } from '../../lib/candidates-view'
import { colors } from '../../lib/colors'

const EMPTY_VIEW = { ranked: false, note: null, waiting: false, error: null, rows: [] }

// onDismiss (optional, iOS only — Android never fires it): called once the
// sheet has FINISHED animating out. A caller that opens another Modal after a
// pick must wait for it; iOS refuses a present while this one is dismissing.
//
// error / onRetry (optional) — MANAGEMODE.1: the coach list failed to load.
// Shown instead of emptyText, which would tell the manager there are no
// coaches when the truth is the list never arrived. A ranked answer
// (CANDIDATES.1) replaces the list, so it also replaces that error.
//
// candidates / candidatesPending (optional) — CANDIDATES.1: the parsed
// answer of GET /api/schedule/blocks/[id]/candidates for THIS block, and
// whether it is still in flight (candidatesFor in lib/candidates-view.js).
export default function CoachPickerSheet({
  visible, block, locationId, staff, loading, error, onRetry, candidates = null, candidatesPending = false,
  onPick, onClose, onDismiss, title = 'Add coach', emptyText = 'No available coaches to add.',
}) {
  const view = block
    ? candidatePickerView({ answer: candidates, pending: candidatesPending, staff, block, locationId, loading, error })
    : EMPTY_VIEW
  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose} onDismiss={onDismiss}>
      <View className="flex-1 justify-end bg-black/50">
        <Pressable className="flex-1" onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" />
        <View className="bg-un1t-bg rounded-t-[22px] px-5 pt-3 pb-8" style={{ maxHeight: '70%' }}>
          <SheetHeader title={`${title}${block?.shift_templates?.name ? ` · ${block.shift_templates.name}` : ''}`} onClose={onClose} />
          {view.waiting ? (
            <View className="py-8 items-center"><ActivityIndicator color={colors.accent} accessibilityLabel="Loading" /></View>
          ) : view.error ? (
            <View className="py-6 items-center">
              <Text className="text-[15px] text-un1t-danger text-center">{view.error}</Text>
              {onRetry ? (
                <Button variant="secondary" label="Try again" onPress={onRetry} className="mt-3" />
              ) : null}
            </View>
          ) : view.rows.length === 0 ? (
            <Text className="text-[15px] text-un1t-subtle py-6 text-center">{emptyText}</Text>
          ) : (
            <>
              {view.note ? <Text className="text-[15px] text-un1t-subtle mb-2">{view.note}</Text> : null}
              <ScrollView>
                {view.rows.map((c) => (
                  <Pressable key={c.id} onPress={() => onPick(c)} accessibilityRole="button"
                    className="flex-row items-center gap-3 min-h-[56px] py-3 border-b border-un1t-border active:bg-un1t-surface">
                    <Avatar name={c.full_name} size={40} />
                    <View className="flex-1">
                      <Text className="text-base font-medium text-un1t-text" numberOfLines={2}>{c.full_name}</Text>
                      {c.reason ? (
                        <Text className={`text-[15px] mt-0.5 ${CANDIDATE_TONE_CLASS[c.tone] || CANDIDATE_TONE_CLASS.muted}`} numberOfLines={2}>{c.reason}</Text>
                      ) : null}
                      {c.role ? <Text className="text-[13px] mt-0.5 capitalize text-un1t-subtle">{String(c.role).replace(/_/g, ' ')}</Text> : null}
                    </View>
                  </Pressable>
                ))}
              </ScrollView>
            </>
          )}
        </View>
      </View>
    </Modal>
  )
}

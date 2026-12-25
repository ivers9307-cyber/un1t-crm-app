// The words and the tag for a Hyrox session's status and a block's difficulty.
import { Tag } from '@/components/ui'

export const DIAL_LABELS = {
  beginner_heavy: 'Beginner-heavy',
  mixed: 'Mixed',
  competitive: 'Competitive',
}

// apricot: a coach still has to read it. mint: ready. neutral: already out.
const STATUS_TONE = { draft: 'apricot', approved: 'mint', published: 'neutral' }

export function StatusChip({ status }) {
  // inline-block, because ::first-letter does nothing on a flex box.
  return <Tag tone={STATUS_TONE[status]} className="!inline-block first-letter:uppercase">{status}</Tag>
}

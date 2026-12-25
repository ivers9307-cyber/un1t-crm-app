// An order's state as a word in its colour, on the list and on the order.
import { Tag } from '@/components/ui'

const STATES = {
  completed: ['Completed', 'mint'],
  pending: ['Pending', 'apricot'],
  failed: ['Failed', 'rose'],
  abandoned: ['Abandoned', 'neutral'],
  recovered: ['Recovered', 'mint'],
  refunded: ['Refunded', 'plum'],
  cancelled: ['Cancelled', 'neutral'],
}

export default function OrderStatusTag({ status }) {
  const [label, tone] = STATES[status] || [status, 'neutral']
  return <Tag tone={tone}>{label}</Tag>
}

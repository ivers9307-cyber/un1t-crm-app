'use client'

// INBOXASSIGN.1 — the owner on a queue row, compactly: "You" or a first name.
// Renders nothing for an unowned row, so an unassigned queue stays quiet.
// `plain` drops the chip: a chat row already carries its one label (MSGLIST.1).

import { UserRound } from 'lucide-react'
import { Tag } from '@/components/ui'
import { ownerShortLabel } from '@/lib/inbox-owner'

export default function OwnerTag({ row, userId, plain = false }) {
  const label = ownerShortLabel(row, userId)
  if (!label) return null
  const mine = label === 'You'
  const title = mine ? 'Assigned to you' : (row?.assignee_name ? `Assigned to ${row.assignee_name}` : 'Assigned')
  if (plain) {
    return (
      <span data-testid="owner-tag" title={title} className="inline-flex min-w-0 max-w-[120px] items-center gap-1 text-sm text-un1t-subtle">
        <UserRound size={14} className="shrink-0" aria-hidden="true" />
        <span className="truncate">{label}</span>
      </span>
    )
  }
  return (
    <Tag
      tone={mine ? 'mint' : 'neutral'}
      icon={UserRound}
      data-testid="owner-tag"
      title={title}
      className="max-w-[104px] shrink-0"
    >
      <span className="truncate">{label}</span>
    </Tag>
  )
}

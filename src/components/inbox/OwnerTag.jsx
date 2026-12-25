'use client'

// INBOXASSIGN.1 — the owner on a queue row, compactly: "You" or a first name.
// Renders nothing for an unowned row, so an unassigned queue stays quiet.

import { UserRound } from 'lucide-react'
import { Tag } from '@/components/ui'
import { ownerShortLabel } from '@/lib/inbox-owner'

export default function OwnerTag({ row, userId }) {
  const label = ownerShortLabel(row, userId)
  if (!label) return null
  const mine = label === 'You'
  return (
    <Tag
      tone={mine ? 'mint' : 'neutral'}
      icon={UserRound}
      data-testid="owner-tag"
      title={mine ? 'Assigned to you' : (row?.assignee_name ? `Assigned to ${row.assignee_name}` : 'Assigned')}
      className="max-w-[104px] shrink-0"
    >
      <span className="truncate">{label}</span>
    </Tag>
  )
}

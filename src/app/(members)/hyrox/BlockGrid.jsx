'use client'
// The block, week by week: each session's status and focus, and what a week
// still needs (generating, approving).

import { Dumbbell, Check, ChevronRight } from 'lucide-react'
import { Button, Tag } from '@/components/ui'
import { StatusChip } from './session-status'

export default function BlockGrid({ weekRows, slotCols, sessions, sessionMap, nextUpId, canManage, expandingWeek, expandDisabled, batchApprovingWeek, onOpen, onExpandWeek, onApproveWeek }) {
  return (
    <ol className="mb-6 divide-y divide-un1t-border border-y border-un1t-border">
      {weekRows.map((week) => {
        const weekDrafts = sessions.filter((s) => s.week_no === week && s.status === 'draft')
        const weekComplete = slotCols.every((slot) => sessionMap.has(`${week}:${slot}`))
        const weekPartial = !weekComplete && slotCols.some((slot) => sessionMap.has(`${week}:${slot}`))
        return (
          <li key={week} className="flex flex-col gap-2 py-3 md:flex-row md:items-center md:gap-4">
            <h3 className="w-20 shrink-0 text-base font-semibold text-un1t-text">Week {week}</h3>
            <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-[repeat(auto-fit,minmax(200px,1fr))]">
              {slotCols.map((slot) => {
                const s = sessionMap.get(`${week}:${slot}`)
                if (!s) {
                  return (
                    <p key={slot} className="px-3 py-2 text-sm text-un1t-subtle">Session {slot}: not generated yet</p>
                  )
                }
                return (
                  <button
                    key={slot}
                    type="button"
                    onClick={() => onOpen(s.id)}
                    className="flex min-h-[44px] w-full min-w-0 items-center gap-2 rounded-lg px-3 py-2 text-left hover:bg-un1t-surface"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm text-un1t-subtle">Session {slot}</span>
                        <StatusChip status={s.status} />
                        {s.id === nextUpId && <Tag tone="plum">Next up</Tag>}
                      </span>
                      <span className="mt-0.5 block break-words text-sm font-medium text-un1t-text">{s.focus || '—'}</span>
                    </span>
                    <ChevronRight size={16} className="shrink-0 text-un1t-subtle" aria-hidden="true" />
                  </button>
                )
              })}
            </div>
            <div className="flex flex-wrap gap-2 empty:hidden md:w-40 md:shrink-0 md:flex-col md:items-end md:empty:block">
              {!weekComplete && canManage && (
                <Button
                  variant="secondary"
                  size="sm"
                  className="max-md:h-11"
                  icon={Dumbbell}
                  loading={expandingWeek === week}
                  disabled={expandDisabled}
                  onClick={() => onExpandWeek(week)}
                >
                  {weekPartial ? 'Finish week' : 'Generate'}
                </Button>
              )}
              {weekDrafts.length > 0 && (
                <Button
                  variant="secondary"
                  size="sm"
                  className="max-md:h-11"
                  icon={Check}
                  loading={batchApprovingWeek === week}
                  onClick={() => onApproveWeek(week)}
                >
                  Approve all ({weekDrafts.length})
                </Button>
              )}
            </div>
          </li>
        )
      })}
    </ol>
  )
}

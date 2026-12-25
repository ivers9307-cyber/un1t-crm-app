'use client'

import { Copy } from 'lucide-react'
import Button from '@/components/ui/Button'
import { COPY_MODE_OPTIONS } from '@/lib/roster-copy'
import { TOUCH } from './rota-styles'

// COPYEMPTY.1 — no coach on any shift this week: the copy is the next step, so
// it is the card's button (exact copy, no chooser).
export default function EmptyWeekCopy({ copying, onCopy, onFillUsual }) {
  return (
    <div
      data-testid="empty-week-copy"
      className="mb-4 flex flex-wrap items-center gap-3 rounded-xl bg-un1t-surface px-4 py-3 text-sm"
    >
      <div className="flex-1 min-w-[14rem]">
        <div className="font-semibold text-un1t-text">No coaches on this week yet</div>
        <div className="mt-0.5 text-un1t-subtle">
          Copy last week&apos;s coaches onto these shifts, then change what&apos;s different.
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          className={TOUCH}
          icon={Copy}
          loading={copying}
          onClick={() => onCopy('exact')}
          title={COPY_MODE_OPTIONS.find((o) => o.mode === 'exact')?.description}
        >
          Copy last week
        </Button>
        <Button
          size="sm"
          className={TOUCH}
          variant="ghost"
          disabled={copying}
          onClick={() => onCopy('template')}
          title={COPY_MODE_OPTIONS.find((o) => o.mode === 'template')?.description}
        >
          Use template times
        </Button>
        {onFillUsual && (
          <Button
            size="sm"
            className={TOUCH}
            variant="ghost"
            disabled={copying}
            onClick={onFillUsual}
            title="Put each shift's usual coaches on it. Anyone on leave, unable to work or already on another shift is skipped."
          >
            Fill usual coaches
          </Button>
        )}
      </div>
    </div>
  )
}

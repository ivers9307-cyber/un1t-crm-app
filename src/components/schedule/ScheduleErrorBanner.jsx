'use client'

// ROSTER-FIX.6a — the schedule screens all failed the same way: a fetch that
// threw or answered non-OK left `loading` true forever and said nothing, so
// the operator stared at "Loading requests..." with no idea the request had
// been refused (memory: discarded-error defect class). This is the one thing
// they render instead: what failed, in the server's own words where there are
// any, plus a retry and a dismiss.

import NoteStrip from '@/components/NoteStrip'
import { Button } from '@/components/ui'

export default function ScheduleErrorBanner({ title = 'Something went wrong', message, onRetry, onDismiss, busy }) {
  return (
    <NoteStrip className="mb-4" onDismiss={onDismiss}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1 basis-52">
          <p className="font-semibold">{title}</p>
          {message && <p className="mt-0.5">{message}</p>}
        </div>
        {onRetry && (
          <Button variant="secondary" size="sm" disabled={busy} onClick={() => onRetry()}>
            {busy ? 'Retrying…' : 'Retry'}
          </Button>
        )}
      </div>
    </NoteStrip>
  )
}

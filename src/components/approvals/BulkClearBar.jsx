'use client'

// APPROVALSQ.2 — the bar and the single confirm for clearing several Mia
// requests at once on /approvals. Each request is the same quiet clear a card
// sends on its own (PATCH status 'declined' + silent: true), one after another
// through the route, so the route's own permission check and 409 handling
// apply to every one. Nothing here sends a message to a customer.

import { useRef, useState } from 'react'
import { Button } from '@/components/ui'
import { CARD_INPUT, CARD_NOTE } from './card-styles'
import { withStudio } from '@/lib/approvals/studio-request'
import { bookingWarningCount, runBulkClear } from '@/lib/approvals/bulk-clear'

// `item` carries its own studio, so each request is judged at that studio.
async function clearOne(item, note) {
  const res = await fetch(`/api/agent/membership-requests/${item.id}`, withStudio(item, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'declined', silent: true, decision_note: note || null }),
  }))
  const json = await res.json()
  return { ok: !!(res.ok && json?.success) }
}

// `items` are the selected Mia items in list order. `onFinished({ cleared,
// failed })` runs once when every request has been tried.
export default function BulkClearBar({ items, onSelectAll, onCancel, onFinished }) {
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [note, setNote] = useState('')
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState(0)
  // The run's own total: the live selection can change while it runs.
  const [runTotal, setRunTotal] = useState(0)
  const inFlight = useRef(false)

  const n = items.length
  const told = bookingWarningCount(items)
  // The selection can empty under an open confirm (a chip switch): nothing to confirm.
  const showConfirm = confirmOpen && (n > 0 || running)

  async function confirm() {
    if (inFlight.current || n === 0) return
    inFlight.current = true
    setRunning(true)
    setProgress(0)
    const run = [...items]
    setRunTotal(run.length)
    let counter = 0
    let result = { cleared: [], failed: [] }
    try {
      result = await runBulkClear(run, {
        note: note.trim() || null,
        clearOne: (item, text) => {
          counter += 1
          setProgress(counter)
          return clearOne(item, text)
        },
      })
    } finally {
      inFlight.current = false
      setRunning(false)
      setConfirmOpen(false)
      setNote('')
      onFinished?.(result)
    }
  }

  return (
    <div className="space-y-3 rounded-xl bg-un1t-surface p-4 green:rounded-[14px]">
      <div className="flex flex-wrap items-center gap-2 max-md:[&>button]:min-h-[44px]">
        <span role="status" className="mr-2 text-sm font-semibold text-un1t-text max-md:w-full">
          {running ? `Clearing ${progress} of ${runTotal}` : `${n} selected`}
        </span>
        <Button type="button" size="sm" variant="secondary" disabled={running} onClick={onSelectAll}>
          Select all
        </Button>
        <Button type="button" size="sm" variant="secondary" disabled={running || n === 0} onClick={() => setConfirmOpen(true)}>
          Clear, don&apos;t notify
        </Button>
        <Button type="button" size="sm" variant="secondary" disabled={running} onClick={onCancel}>
          Cancel
        </Button>
      </div>

      {showConfirm && (
        <div className="max-w-xl space-y-3 border-t border-un1t-border pt-3">
          <p className="text-base font-semibold text-un1t-text">
            {n === 1 ? 'Clear 1 request without telling the customer?' : `Clear ${n} requests without telling the customers?`}
          </p>
          {told > 0 && (
            <p className={CARD_NOTE.warn}>
              {n === 1 && told === 1
                ? 'Mia told this customer the team would confirm. Clearing sends them nothing.'
                : `Mia told ${told} of these customers the team would confirm. Clearing sends them nothing.`}
            </p>
          )}
          <input
            type="text"
            value={note}
            disabled={running}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Note (optional)"
            aria-label="Note (optional)"
            className={`w-full ${CARD_INPUT}`}
          />
          <div className="flex flex-wrap gap-2 max-md:[&>button]:min-h-[44px] max-md:[&>button]:flex-1">
            <Button type="button" size="sm" disabled={running} onClick={confirm}>
              Clear {n} {n === 1 ? 'request' : 'requests'}, don&apos;t notify
            </Button>
            <Button type="button" size="sm" variant="secondary" disabled={running} onClick={() => setConfirmOpen(false)}>
              Back
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}

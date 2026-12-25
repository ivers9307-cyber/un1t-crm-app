'use client'

import { Button, Modal } from '@/components/ui'
import { CHOICE, TOUCH } from './rota-styles'

// GRIDEDIT.1 — the day's shifts at this studio the coach is not on yet.
// A full shift is shown but cannot be picked (the server would refuse it).
export default function GridAddShiftModal({ target, options, busy, onChoose, onClose }) {
  const day = target.dayLabel || target.date
  return (
    <Modal open onClose={onClose} title={`Add ${target.name}`} size="sm">
      <div>
        <p className="text-sm text-un1t-text mb-3">Pick a shift on {day}.</p>
        {options.length === 0 ? (
          <p className="text-sm text-un1t-subtle">No other shifts on this day. Add a shift from the Days view first.</p>
        ) : (
          <div className="space-y-2">
            {options.map((opt) => (
              <button
                key={opt.block_id}
                type="button"
                disabled={busy || opt.full}
                onClick={() => onChoose(opt.block_id)}
                className={CHOICE}
              >
                <div className="text-sm font-semibold text-un1t-text">{opt.time} · {opt.name}</div>
                <div className="text-xs text-un1t-subtle mt-0.5">
                  {opt.max !== null ? `${opt.assigned} of ${opt.max} coaches` : `${opt.assigned} coach${opt.assigned === 1 ? '' : 'es'}`}
                  {opt.full ? ' · full' : ''}
                </div>
              </button>
            ))}
          </div>
        )}
        <div className="flex justify-end mt-4">
          <Button variant="secondary" className={TOUCH} onClick={onClose}>Cancel</Button>
        </div>
      </div>
    </Modal>
  )
}

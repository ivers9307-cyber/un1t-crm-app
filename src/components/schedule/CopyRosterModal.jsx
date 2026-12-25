'use client'

import { Button, Modal } from '@/components/ui'
import { COPY_MODE_OPTIONS } from '@/lib/roster-copy'
import { CHOICE, TOUCH } from './rota-styles'

// COPYMODES.1 — "Exact copy" (a carbon copy of the source period) vs "From
// templates" (the same coaches on each template slot at its defined times).
// Choosing an option runs the copy straight away; Cancel / Esc do nothing.
export default function CopyRosterModal({ job, onChoose, onClose }) {
  const title = job.period === 'week' ? 'Copy last week' : 'Copy last month'
  return (
    <Modal open onClose={onClose} title={title} size="sm">
      <div>
        <p className="text-sm text-un1t-text mb-3">
          Copy {job.sourceLabel} into {job.targetLabel}.
        </p>
        <div className="space-y-2">
          {COPY_MODE_OPTIONS.map((opt) => (
            <button
              key={opt.mode}
              type="button"
              onClick={() => onChoose(opt.mode)}
              className={CHOICE}
            >
              <div className="text-sm font-semibold text-un1t-text">{opt.label}</div>
              <div className="text-xs text-un1t-subtle mt-0.5">{opt.description}</div>
            </button>
          ))}
        </div>
        <p className="text-xs text-un1t-subtle mt-3">
          Coaches already on {job.targetLabel} keep their times.
        </p>
        <div className="flex justify-end mt-4">
          <Button variant="secondary" className={TOUCH} onClick={onClose}>Cancel</Button>
        </div>
      </div>
    </Modal>
  )
}

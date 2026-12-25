'use client'

import { Check } from 'lucide-react'
import { Button } from '@/components/ui'
import { INPUT } from '@/components/field-classes'
import { TOUCH } from './rota-styles'

// BULK-ASSIGN.1 — sits fixed at the bottom so the operator can keep clicking
// shifts. Cancel leaves select mode and clears the selection.
export default function BulkAssignBar({ selectedCount, staff, staffUnavailable, profileId, onProfile, busy, onAssign, onCancel, toast }) {
  return (
    <div className="fixed bottom-[var(--phone-bar,0px)] left-0 right-0 z-40 border-t border-un1t-border bg-un1t-bg shadow-2xl">
      <div className="max-w-7xl mx-auto px-4 py-3 flex items-center gap-3 flex-wrap">
        <div className="flex items-center gap-2 text-sm">
          <Check size={18} className="text-un1t-accent" aria-hidden="true" />
          <span className="font-semibold text-un1t-text">
            {selectedCount === 0
              ? 'Click shifts on the calendar to select'
              : `${selectedCount} shift${selectedCount === 1 ? '' : 's'} selected`}
          </span>
        </div>
        <div className="flex-1 min-w-[200px]">
          <select
            value={profileId}
            onChange={(e) => onProfile(e.target.value)}
            // ROSTERLOAD.1 — no coach list, no picker: the reason goes in
            // the placeholder rather than an empty dropdown.
            disabled={selectedCount === 0 || busy || Boolean(staffUnavailable)}
            title={staffUnavailable || undefined}
            aria-label="Coach to assign"
            className={`w-full ${INPUT}`}
          >
            <option value="">{staffUnavailable ? 'Coach list could not be loaded' : 'Select a coach'}</option>
            {staff.map((s) => (
              <option key={s.id} value={s.id}>{s.full_name}</option>
            ))}
          </select>
        </div>
        <Button className={TOUCH} onClick={onAssign} disabled={!profileId || selectedCount === 0 || busy}>
          {busy ? 'Assigning…' : `Assign to ${selectedCount || 0}`}
        </Button>
        <Button variant="secondary" className={TOUCH} onClick={onCancel} disabled={busy}>Cancel</Button>
      </div>
      {toast && (
        <div key={toast.id} data-toast-id={toast.id} className={`max-w-7xl mx-auto px-4 pb-3 text-sm font-medium ${
          toast.kind === 'error' ? 'text-tone-rose-ink' :
          toast.kind === 'warning' ? 'text-tone-apricot-ink' :
          'text-tone-mint-ink'
        }`}>
          {toast.message}
        </div>
      )}
    </div>
  )
}

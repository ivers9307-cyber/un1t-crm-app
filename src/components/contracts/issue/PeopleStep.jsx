'use client'
// Step 1: who the contract is for, and which template.
import { Search } from 'lucide-react'
import { Button, Field } from '@/components/ui'
import { INPUT } from '../../field-classes'
import { CARD_NOTE } from '../../approvals/card-styles'
import { FORM_ACTIONS, TOUCH } from '../look'

export default function PeopleStep({ wizard }) {
  const {
    filteredStaff, profileIds, setProfileIds, toggleRecipient, recipientFilter, setRecipientFilter,
    templateId, setTemplateId, eligibleTemplates, canAdvanceStep1, setStep,
  } = wizard
  const picked = profileIds.length
  return (
    <div className="space-y-6">
      <fieldset>
        <div className="mb-2 flex min-h-[36px] flex-wrap items-center justify-between gap-2">
          <legend className="float-left text-sm font-medium text-un1t-text green:text-[15px] green:font-semibold">Recipients</legend>
          {picked > 0 && (
            <div className="flex items-center gap-2 text-sm text-un1t-subtle">
              <span aria-live="polite">{picked} recipient{picked === 1 ? '' : 's'} selected.</span>
              <Button size="sm" variant="ghost" className={TOUCH} onClick={() => setProfileIds([])}>Clear ({picked})</Button>
            </div>
          )}
        </div>
        <div className="relative mb-2">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-un1t-subtle" aria-hidden="true" />
          <input
            type="text"
            aria-label="Filter the people"
            value={recipientFilter}
            onChange={(e) => setRecipientFilter(e.target.value)}
            placeholder="Filter by name, email, or employment type…"
            className={`w-full !pl-9 ${INPUT}`}
          />
        </div>
        <div className="max-h-80 divide-y divide-un1t-border overflow-y-auto rounded-lg border border-un1t-border">
          {filteredStaff.length === 0 ? (
            <p className="p-4 text-sm text-un1t-subtle">
              {recipientFilter.trim()
                ? <>No staff match &quot;{recipientFilter}&quot;.</>
                : 'No staff in this template\'s organisation.'}
            </p>
          ) : filteredStaff.map((s) => (
            <label key={s.id} className="flex min-h-[44px] cursor-pointer items-center gap-3 px-3 py-2 text-sm text-un1t-text hover:bg-un1t-surface has-[:checked]:bg-un1t-selected green:text-[15px]">
              <input
                type="checkbox"
                checked={profileIds.includes(s.id)}
                onChange={() => toggleRecipient(s.id)}
                className="h-4 w-4 shrink-0 accent-un1t-accent"
              />
              <span className="min-w-0 break-words font-medium">
                {s.full_name}
                <small className="block text-xs font-normal text-un1t-subtle">{s.email} · {employmentWords(s.employment_type)}</small>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <Field id="contract-template" label="Template">
        {(p) => (
          <select {...p} value={templateId} onChange={(e) => setTemplateId(e.target.value)} disabled={picked === 0} className={`w-full ${INPUT}`}>
            <option value="">{picked > 0 ? 'Pick a template…' : 'Pick at least one recipient first'}</option>
            {eligibleTemplates.map((t) => <option key={t.id} value={t.id}>{t.name} (v{t.version})</option>)}
          </select>
        )}
      </Field>
      {picked > 0 && eligibleTemplates.length === 0 && (
        <p className={CARD_NOTE.warn}>
          No active templates match every selected recipient&apos;s employment type and
          organisation. Create one first, or narrow the selection.
        </p>
      )}

      <div className={`justify-end ${FORM_ACTIONS}`}>
        <Button disabled={!canAdvanceStep1()} onClick={() => setStep(2)}>Next</Button>
      </div>
    </div>
  )
}

const employmentWords = (type) => ({ fte: 'FTE', contractor: 'Contractor' }[type] || type || 'unknown')

// Where Meta's review stands: the status with its reason, resubmit and appeal,
// and what has happened to the template so far.
import { Button } from '@/components/ui'
import FormSection from '@/components/FormSection'
import { TEXT_LINK } from '@/components/field-classes'
import { inWords, MANAGER_URL } from './status'

export default function ReviewHistory({ template, events, isRejectedOrPaused, canResubmit, resubmitting, onResubmit }) {
  if (!template || !(isRejectedOrPaused || events.length > 0)) return null
  return (
    <FormSection
      title={isRejectedOrPaused ? inWords(template.status) : 'History'}
      hint={isRejectedOrPaused ? template.rejection_reason : null}
      action={isRejectedOrPaused && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <a href={MANAGER_URL} target="_blank" rel="noopener noreferrer" className={`${TEXT_LINK} inline-flex items-center text-sm max-md:min-h-[44px]`}>Appeal in WhatsApp Manager ↗</a>
          {/* WATPLROLE.1 — resubmit is MANAGER_ROLES only; the appeal
              link (Meta's own page) stays for everyone, as in the list. */}
          {canResubmit && (
            <Button loading={resubmitting} onClick={onResubmit} className="max-md:min-h-[44px]">
              {resubmitting ? 'Resubmitting…' : 'Edit & resubmit'}
            </Button>
          )}
        </div>
      )}
    >
      {events.length > 0 && (
        <div>
          {isRejectedOrPaused && <h3 className="mb-1 text-sm font-semibold text-un1t-text">History</h3>}
          <ul className="divide-y divide-un1t-border">
            {events.map((e, i) => (
              <li key={i} className="flex flex-wrap items-baseline justify-between gap-x-4 py-2 text-sm">
                <span className="min-w-0 break-words text-un1t-subtle">
                  <span className="font-medium text-un1t-text">{e.kind === 'status' ? inWords(e.to_value) : `${inWords(e.kind)}: ${e.from_value ? `${inWords(e.from_value)} to ` : ''}${inWords(e.to_value)}`}</span>
                  {e.reason ? `. ${e.reason}` : ''}
                </span>
                <span className="text-un1t-subtle">{new Date(e.created_at).toLocaleString('en-IE', { dateStyle: 'medium', timeStyle: 'short' })}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </FormSection>
  )
}

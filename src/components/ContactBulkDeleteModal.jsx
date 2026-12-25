'use client'

// ContactBulkDeleteModal — confirm + fire bulk delete from the
// contacts table action bar.
//
// Pattern matches ContactEditDeleteActions: type DELETE to confirm
// (single per-contact uses the contact's first name; bulk uses a
// fixed sentinel since "type each name" is impractical and "type
// the count" is too easy to guess in a slip).
//
// Response handling: the API returns a per-row breakdown
// (deleted / blocked / forbidden / missing, plus MAIL-GDPR.1's
// scrub_warnings — deleted, but some mail could not be anonymised).
// The modal stays open after the request so the operator can read
// the breakdown, dismiss it themselves, then refresh the page list.

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Trash2 } from 'lucide-react'
import { Button, Modal, Stat } from '@/components/ui'
import { INPUT } from './field-classes'
import { scrubIncompleteRows } from '@/lib/scrub-warnings'

const CONFIRM_WORD = 'DELETE'

export default function ContactBulkDeleteModal({ contacts, onClose, onDeleted }) {
  const router = useRouter()
  const [confirm, setConfirm] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [result, setResult] = useState(null)
  const [error, setError] = useState(null)

  const ids = contacts.map(c => c.id)
  const forbiddenRows = result?.forbidden || []
  const roleRows = forbiddenRows.filter(r => r.reason === 'Role')
  const wrongLocationRows = forbiddenRows.filter(r => r.reason !== 'Role')
  const canSubmit = confirm.trim().toUpperCase() === CONFIRM_WORD && !submitting

  async function fire() {
    setSubmitting(true)
    setError(null)
    try {
      const r = await fetch('/api/contacts/bulk-delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contact_ids: ids }),
      })
      const j = await r.json()
      if (!r.ok || j.success === false) {
        setError(j.error || `Bulk delete failed (${r.status})`)
        return
      }
      setResult(j.data)
      // Tell the parent to clear selection so the next page-refresh
      // doesn't show the doomed-but-not-yet-removed rows highlighted.
      if (onDeleted) onDeleted()
    } catch (e) {
      setError(e.message || 'Network error')
    } finally {
      setSubmitting(false)
    }
  }

  const plural = `${contacts.length} contact${contacts.length === 1 ? '' : 's'}`

  function closeAndRefresh() {
    onClose()
    router.refresh()
  }

  return (
    <Modal
      open
      onClose={() => !submitting && (result ? closeAndRefresh() : onClose())}
      title={result ? 'Bulk delete complete' : `Delete ${plural}?`}
      footer={result ? <Button onClick={closeAndRefresh}>Done</Button> : (
        <Button variant="danger" icon={Trash2} onClick={fire} loading={submitting} disabled={!canSubmit}>
          {submitting ? 'Deleting…' : `Delete ${plural}`}
        </Button>
      )}
    >
      {!result && (
        <div className="space-y-4 text-sm">
          <p className="text-un1t-text">This cannot be undone.</p>
          <div>
            <h3 className="mb-1 font-semibold text-un1t-text">Selected</h3>
            <ul className="max-h-32 space-y-0.5 overflow-auto text-un1t-text">
              {contacts.slice(0, 12).map(c => (
                <li key={c.id}>{c.name || c.email || c.id}</li>
              ))}
              {contacts.length > 12 && (
                <li className="text-un1t-subtle">…and {contacts.length - 12} more</li>
              )}
            </ul>
          </div>
          <div className="space-y-2 border-t border-un1t-border pt-3 text-un1t-subtle">
            <div><strong className="text-un1t-text">Will be deleted:</strong> deals, notes, activities, sequence enrolments, send history.</div>
            <div><strong className="text-un1t-text">Will stay (unlinked):</strong> bookings, orders, race registrations, race payments. Revenue history is preserved.</div>
            {/* MAIL-GDPR.1 / #1606 — mail is scrubbed on the same doctrine as
                WhatsApp (contact-mail-erasure.js); MAIL-GDPR.2 also archives
                the redacted tickets (status='closed'). Tickets + messages are
                anonymised in place, attachments are hard-deleted. */}
            <div><strong className="text-un1t-text">Will be redacted:</strong> WhatsApp conversations + messages, and mail (conversations, messages, attachments) — PII (phone, profile name, addresses, subject, message body, media, attachments) is wiped, conversation threads stay for audit (GDPR right-to-erasure). Redacted mail conversations are also archived, so they leave Inbox, Sent and Needs reply.</div>
          </div>
          <div>
            <label htmlFor="bulk-delete-confirm" className="mb-1.5 block text-un1t-text">
              Type <strong>{CONFIRM_WORD}</strong> to confirm:
            </label>
            <input
              id="bulk-delete-confirm"
              type="text"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              disabled={submitting}
              className={`${INPUT} w-full`}
            />
          </div>
          {error && <p role="alert" className="font-medium text-un1t-danger">{error}</p>}
        </div>
      )}

      {result && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Stat label="Deleted" value={result.deleted} />
            <Stat label="Requested" value={result.requested} />
          </div>

          {result.blocked?.length > 0 && (
            <Section
              title={`Blocked (${result.blocked.length})`}
              hint="WhatsApp history blocks deletion. Merge first, then retry."
              rows={result.blocked}
              tone="apricot"
            />
          )}
          {/* ROLESWEEP.1c — the route judges MANAGER_ROLES at each row's own
              location, so a row can be skipped for the caller's ROLE there
              (reason 'Role'). Switching studio does not change that, so a
              Role skip gets its own group without the switch advice. */}
          {wrongLocationRows.length > 0 && (
            <Section
              title={`Skipped — wrong location (${wrongLocationRows.length})`}
              hint="These belong to a different studio. Switch active location to delete them."
              rows={wrongLocationRows}
              tone="rose"
            />
          )}
          {roleRows.length > 0 && (
            <Section
              title={`Skipped: your role at their studio (${roleRows.length})`}
              hint="Your role at the contact's studio does not allow deleting contacts. A manager or owner there can delete them."
              rows={roleRows.map(r => ({ ...r, reason: 'Role does not allow delete' }))}
              tone="rose"
            />
          )}
          {result.missing?.length > 0 && (
            <Section
              title={`Not found (${result.missing.length})`}
              hint="Probably already deleted. No action needed."
              rows={result.missing.map(id => ({ id, name: id, reason: 'Already gone' }))}
              tone="neutral"
            />
          )}
          {/* MAIL-GDPR.1 — these ARE deleted (counted above); what failed is
              a mail statement, so inbox rows still carry their details. */}
          {result.scrub_warnings?.length > 0 && (
            <Section
              title={`Deleted, mail scrub incomplete (${result.scrub_warnings.length})`}
              hint="Gone from the CRM, but some of their mail could not be anonymised and still carries their details. Fix the cause and re-check the inbox by hand; details are in the server log."
              rows={scrubIncompleteRows(result.scrub_warnings)}
              tone="apricot"
            />
          )}
        </div>
      )}
    </Modal>
  )
}

const TONES = {
  apricot: 'bg-tone-apricot text-tone-apricot-ink',
  rose: 'bg-tone-rose text-tone-rose-ink',
  neutral: 'bg-tone-neutral text-tone-neutral-ink',
}

function Section({ title, hint, rows, tone }) {
  return (
    <div className={`rounded-lg p-3 text-sm ${TONES[tone] || TONES.neutral}`}>
      <div className="mb-1 font-semibold">{title}</div>
      {hint && <div className="mb-2">{hint}</div>}
      <ul className="max-h-32 space-y-0.5 overflow-auto">
        {rows.slice(0, 12).map(r => (
          <li key={r.id}><strong>{r.name}</strong>: {r.reason}</li>
        ))}
        {rows.length > 12 && <li>…and {rows.length - 12} more</li>}
      </ul>
    </div>
  )
}

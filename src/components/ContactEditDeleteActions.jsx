'use client'

// Edit + Delete buttons for the contact profile page header.
//
// Edit just navigates to /contacts/[id]/edit (manager+).
// Delete opens a two-step modal:
//   1. Fetch /api/contacts/[id]/impact to show counts of dependent
//      rows split by delete-rule (cascade vs preserved).
//   2. Operator types the contact's first name to confirm. Submit
//      DELETEs the row and routes back to /contacts.
//
// Owner-only for Delete (gated server-side; the button just hides
// for non-owners as a UI hint).

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { Pencil, Trash2 } from 'lucide-react'
import { Button, Loading, Modal } from '@/components/ui'
import { FIELD, Notice, TOUCH } from '@/components/contact/profile-ui'
import { summariseScrubWarnings } from '@/lib/scrub-warnings'

export default function ContactEditDeleteActions({ contact, canEdit, canDelete }) {
  const router = useRouter()
  const [confirming, setConfirming] = useState(false)
  const [impact, setImpact] = useState(null)
  const [impactError, setImpactError] = useState(null)
  const [confirmName, setConfirmName] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState(null)
  // DELBLOCK.1 — the DELETE route now refuses (409) when an FK would block
  // it, and returns the blocking rows. The impact fetch that opened this
  // dialog can be stale by the time the button is clicked (someone else adds
  // a person_group), so this is a second, later answer, not a duplicate of
  // the "Blocking" section above — render it where the operator is looking.
  const [deleteBlockers, setDeleteBlockers] = useState([])
  // MAIL-GDPR.1 — a SUCCESSFUL delete can carry `data.scrub_warnings`: the
  // contact row is gone but a mail statement failed, so inbox rows still hold
  // their details. Shown here, before navigating, because after the push
  // there is no page to show it on. It never blocks: the delete has happened.
  const [scrubSummary, setScrubSummary] = useState(null)

  const expected = (contact.first_name || contact.name?.split(' ')[0] || contact.email || '').trim()

  async function openConfirm() {
    setConfirming(true)
    setImpact(null)
    setImpactError(null)
    setConfirmName('')
    setDeleteError(null)
    setDeleteBlockers([])
    try {
      const r = await fetch(`/api/contacts/${contact.id}/impact`, { cache: 'no-store' })
      const j = await r.json()
      if (!r.ok || j.success === false) {
        setImpactError(j.error || `Failed to load impact (${r.status})`)
      } else {
        setImpact(j.data)
      }
    } catch (e) {
      setImpactError(e.message || 'Network error')
    }
  }

  async function doDelete() {
    setDeleting(true)
    setDeleteError(null)
    setDeleteBlockers([])
    try {
      const r = await fetch(`/api/contacts/${contact.id}`, { method: 'DELETE' })
      const j = await r.json()
      if (!r.ok || j.success === false) {
        setDeleteError(j.error || `Delete failed (${r.status})`)
        // DELBLOCK.1 — a 409 carries the rows that blocked it. Nothing was
        // scrubbed or deleted, which is the part worth showing plainly:
        // without this the refusal reads like a failed delete.
        setDeleteBlockers(Array.isArray(j.data?.block_delete) ? j.data.block_delete : [])
        setDeleting(false)
        return
      }
      const summary = summariseScrubWarnings(j.data?.scrub_warnings)
      if (summary) {
        setScrubSummary(summary)
        setDeleting(false)
        return
      }
      leave()
    } catch (e) {
      setDeleteError(e.message || 'Network error')
      setDeleting(false)
    }
  }

  function leave() {
    router.push('/contacts')
    router.refresh()
  }

  // Once the row is gone this page is stale, so every way out of the dialog
  // leaves it; before that, closing just closes.
  function dismiss() {
    if (deleting) return
    if (scrubSummary) leave()
    else setConfirming(false)
  }

  return (
    <>
      {canEdit && (
        <Button as={Link} href={`/contacts/${contact.id}/edit`} variant="secondary" size="sm" icon={Pencil} className={TOUCH}>
          Edit
        </Button>
      )}
      {canDelete && (
        <Button type="button" variant="ghost" size="sm" icon={Trash2} onClick={openConfirm} className={`!text-un1t-danger ${TOUCH}`}>
          Delete
        </Button>
      )}

      <Modal
        open={confirming}
        onClose={dismiss}
        dismissable={!deleting}
        title={scrubSummary ? `${contact.name} deleted` : `Delete ${contact.name}?`}
      >
        {!scrubSummary && <p className="mb-4 text-sm text-un1t-subtle">This cannot be undone.</p>}

        {scrubSummary && (
          <div className="space-y-3">
            <Notice tone="apricot" className="space-y-1">
              <p className="font-semibold">The contact was deleted, but the mail scrub was incomplete.</p>
              <p>
                {scrubSummary.text}. Those mail rows still carry the person&apos;s details — fix the cause
                and re-check the inbox by hand. The details are in the server log.
              </p>
            </Notice>
            <Button type="button" onClick={leave} className="w-full">
              Continue
            </Button>
          </div>
        )}

        {!scrubSummary && impactError && (
          <Notice className="mb-3">{impactError}</Notice>
        )}

        {!scrubSummary && !impact && !impactError && (
          <Loading size="sm" inline label="Calculating impact…" />
        )}

        {!scrubSummary && impact && (
          <div className="text-sm text-un1t-subtle space-y-3 mb-4">
            {/* IMPACTCAT.1 — a preview that failed to look must not read as
                a confident zero. Set when the catalog function is
                unavailable or a count errored. */}
            {impact.partial && (
              <Notice tone="apricot">
                Some dependent records could not be counted, so this list may be incomplete.
              </Notice>
            )}

            {impact.redact_on_delete?.length > 0 && (
              <div>
                <div className="mb-1 text-sm font-semibold text-tone-apricot-ink">Will be redacted</div>
                <ul className="space-y-0.5 text-sm">
                  {impact.redact_on_delete.map(t => (
                    <li key={`${t.table}.${t.column}`}>
                      {t.count} {t.label}
                    </li>
                  ))}
                </ul>
                <p className="mt-1 text-xs text-un1t-subtle">
                  Phone, profile name, message bodies, and media URLs are wiped. Conversation thread + timestamps stay for audit (GDPR right-to-erasure). Redacted mail conversations are also archived, so they leave Inbox, Sent and Needs reply.
                </p>
              </div>
            )}

            {impact.block_delete?.length > 0 && (
              <div>
                <div className="mb-1 text-sm font-semibold text-un1t-danger">Blocking</div>
                <ul className="space-y-0.5 text-sm">
                  {impact.block_delete.map(t => (
                    <li key={`${t.table}.${t.column}`}>
                      {t.count} {t.label}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {impact.cascade_on_delete?.length > 0 && (
              <div>
                <div className="mb-1 text-sm font-semibold text-un1t-text">Will be deleted</div>
                <ul className="space-y-0.5 text-sm">
                  {impact.cascade_on_delete.map(t => (
                    <li key={`${t.table}.${t.column}`}>
                      {t.count} {t.label}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {impact.keep_on_delete?.length > 0 && (
              <div>
                <div className="mb-1 text-sm font-semibold text-un1t-text">Will stay (unlinked)</div>
                <ul className="space-y-0.5 text-sm">
                  {impact.keep_on_delete.map(t => (
                    <li key={`${t.table}.${t.column}`}>
                      {t.count} {t.label}
                    </li>
                  ))}
                </ul>
                <p className="mt-1 text-xs text-un1t-subtle">
                  These rows preserve revenue / event history but lose the contact link.
                </p>
              </div>
            )}

            {/* IMPACTCAT.1 — "Safe to delete" is an assertion, so it needs
                a complete count behind it. Without the !partial guard a
                contact with nothing in the 21 legacy tables renders the
                caution above AND this line, which contradict each other. */}
            {impact.total_rows === 0 && !impact.partial && (
              <p>No dependent rows. Safe to delete.</p>
            )}
          </div>
        )}

        {!scrubSummary && impact && impact.block_delete?.length === 0 && (
          <div className="space-y-3">
            <div>
              <label htmlFor="delete-confirm-name" className="mb-1 block text-sm text-un1t-subtle">
                Type <strong className="text-un1t-text">{expected}</strong> to confirm:
              </label>
              <input
                id="delete-confirm-name"
                type="text"
                value={confirmName}
                onChange={(e) => setConfirmName(e.target.value)}
                disabled={deleting}
                className={FIELD}
              />
            </div>
            {deleteError && (
              <Notice className="space-y-1" role="alert">
                <p>{deleteError}</p>
                {deleteBlockers.length > 0 && (
                  <>
                    <ul className="space-y-0.5">
                      {deleteBlockers.map(t => (
                        <li key={`${t.table}.${t.column}`}>
                          {t.count} {t.label}
                        </li>
                      ))}
                    </ul>
                    <p>Nothing was deleted or redacted.</p>
                  </>
                )}
              </Notice>
            )}
            <Button
              type="button"
              variant="danger"
              icon={Trash2}
              loading={deleting}
              onClick={doDelete}
              disabled={confirmName.trim() !== expected}
              className="w-full"
            >
              {deleting ? 'Deleting…' : 'Permanently delete'}
            </Button>
          </div>
        )}
      </Modal>
    </>
  )
}

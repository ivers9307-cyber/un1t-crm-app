// InvoicesManager — role-aware page body for /schedule/invoices.
//
// One component, two surfaces:
//   - Contractor (any non-owner/master role): submit form at the
//     top, list of their own past submissions below.
//   - Owner / master: review queue at the top (Submitted), then
//     historical Approved + Declined tabs. Click any row to open
//     it beside the list: PDF preview, scheduled hours, estimated
//     cost vs invoiced amount, and Decline/Approve.
//
// We intentionally don't have two routes — same URL, the user just
// sees what's relevant to them. Avoids the "where do I go?"
// question for masters who are also contractors.

'use client'

import { useState, useEffect, useMemo } from 'react'
import { AlertTriangle, FileText, RefreshCw } from 'lucide-react'
import { Button, EmptyState, Loading, PageHeader } from '@/components/ui'
import { hasPermission } from '@/lib/permissions'
import { chipClasses } from './field-classes'
import { LIST } from './requests/row-styles'
import InvoiceRow from './contractor-invoices/InvoiceRow'
import SubmitInvoiceForm from './contractor-invoices/SubmitInvoiceForm'
import InvoiceDetail from './contractor-invoices/InvoiceDetail'

// Approver = master/owner by default, OR anyone explicitly granted the
// approvals_contractor_invoices key. Mirrors the authoritative predicate
// in src/lib/approvals/providers/contractor-invoices.js (permissionKey:
// 'approvals_contractor_invoices'), which is what the Money hub's
// Contractor-invoices tab (src/app/(money)/layout.js) and the /approvals
// dashboard both gate visibility on — this component used to only check
// role, so a manager granted the key could see + click the tab but land
// on the "not set up as a contractor" fallback below. The role check
// stays as an OR (not a replace) so master/owner keep working even if
// their per-user permissions blob is missing/stale.
const isApprover = (user) => (
  hasPermission(user, 'approvals_contractor_invoices')
  || user?.role === 'master' || user?.role === 'owner'
)

// Contractor = the only employment_type allowed to submit invoices.
// Hide the upload form from FTEs and any other employment shape.
const isContractor = (user) => user?.employment_type === 'contractor'

const TABS = [
  { id: 'submitted', label: 'Awaiting review', empty: 'No invoices awaiting review.' },
  { id: 'approved', label: 'Approved', empty: 'No approved invoices yet.' },
  { id: 'declined', label: 'Declined', empty: 'No declined invoices.' },
  { id: 'revoked', label: 'Revoked', empty: "No revoked invoices. Contractors haven't pulled any submissions back." },
]

export default function InvoicesManager({ user }) {
  const reviewerMode = isApprover(user)
  const canSubmit = isContractor(user)
  const [invoices, setInvoices] = useState(null) // null until a load works
  const [loadError, setLoadError] = useState(null)
  const [loading, setLoading] = useState(true)
  const [activeTab, setActiveTab] = useState(reviewerMode ? 'submitted' : 'all')
  const [selectedId, setSelectedId] = useState(null)

  async function fetchList() {
    setLoading(true)
    setLoadError(null)
    try {
      const res = await fetch('/api/invoices', { cache: 'no-store' })
      const data = await res.json()
      if (!data.success) throw new Error(data.error || 'Something went wrong.')
      setInvoices(data.data || [])
    } catch (e) {
      setInvoices(null)
      setLoadError(e?.message || 'Something went wrong.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { fetchList() }, [])

  const grouped = useMemo(() => (invoices === null ? null : {
    submitted: invoices.filter(i => i.status === 'submitted'),
    // INVOICES-QUEUE.1 — the "Approved" tab now includes both the
    // legacy 'approved' state (in-flight items at the old direct-
    // to-Xero path) AND the new 'awaiting_accountant_review' state
    // (owner approved, queued for accountant). Both represent
    // "owner has approved this" from the operator's POV — the
    // distinction matters to the bookkeeper, not to the
    // contractor or approver browsing this list.
    approved: invoices.filter(i => i.status === 'approved' || i.status === 'awaiting_accountant_review'),
    declined: invoices.filter(i => i.status === 'declined'),
    revoked: invoices.filter(i => i.status === 'revoked'),
    all: invoices,
  }), [invoices])

  const context = reviewerMode
    ? 'Review submitted invoices against scheduled hours, then approve to queue them for the accountant or decline with a reason.'
    : canSubmit
      ? 'Submit your monthly invoice as a PDF. Approved invoices are queued for our accountant and then paid; declined ones come back with notes for adjustment.'
      : 'This area is for contractor invoice submissions and approvals.'
  const shown = grouped?.[activeTab] || []

  return (
    <div className="max-w-5xl">
      <PageHeader title="Contractor invoices" context={context} />

      {/* Neither contractor nor approver — show a friendly note and nothing else.
          ScheduleTabs hides the tab entirely for these users, so this is a
          defence-in-depth path (direct URL, role flip, etc.). */}
      {!canSubmit && !reviewerMode && (
        <EmptyState
          icon={<FileText size={24} />}
          title="You don't have access to invoice submission or review."
          description="If you should be set up as a contractor, ask an owner to update your profile."
        />
      )}

      {/* Submit form — only visible to staff with employment_type =
          'contractor'. FTEs and admin roles never invoice this way,
          so the form would just be confusing noise for them. */}
      {canSubmit && <div className="mb-8"><SubmitInvoiceForm user={user} onSubmitted={fetchList} /></div>}

      {/* Contractors see their own submissions; approvers see the review
          queue and the decided ones. */}
      {(canSubmit || reviewerMode) && (
        <section>
          {reviewerMode ? (
            <div className="mb-4 flex flex-wrap gap-2">
              {TABS.map((t) => (
                <button key={t.id} type="button" aria-pressed={activeTab === t.id} onClick={() => setActiveTab(t.id)} className={chipClasses(activeTab === t.id)}>
                  {/* No count until it is known. */}
                  {grouped ? `${t.label} · ${grouped[t.id].length}` : t.label}
                </button>
              ))}
            </div>
          ) : (
            <div className="mb-2 flex items-center justify-between gap-3">
              <h2 className="text-base font-semibold text-un1t-text">My submissions{grouped && ` · ${invoices.length}`}</h2>
              <Button type="button" variant="ghost" size="sm" icon={RefreshCw} onClick={fetchList}>Refresh</Button>
            </div>
          )}

          {loading ? (
            <Loading />
          ) : loadError ? (
            <div role="alert">
              <EmptyState
                tone="rose"
                icon={<AlertTriangle size={24} />}
                title="The invoices did not load"
                description={loadError}
                action={<Button type="button" variant="secondary" onClick={fetchList}>Try again</Button>}
              />
            </div>
          ) : shown.length === 0 ? (
            <EmptyState icon={<FileText size={24} />} title={reviewerMode ? TABS.find((t) => t.id === activeTab).empty : 'No invoices yet.'} />
          ) : (
            <ul className={LIST}>
              {shown.map((inv) => (
                <InvoiceRow
                  key={inv.id}
                  invoice={inv}
                  reviewerMode={reviewerMode}
                  selected={inv.id === selectedId}
                  onOpen={() => setSelectedId(inv.id)}
                />
              ))}
            </ul>
          )}
        </section>
      )}

      {selectedId && (
        <InvoiceDetail
          key={selectedId}
          invoiceId={selectedId}
          reviewerMode={reviewerMode}
          zone={user?.activeLocation?.timezone || null}
          onClose={() => setSelectedId(null)}
          onChanged={fetchList}
        />
      )}
    </div>
  )
}

// Other files and tests import these two from here.
export { RosterCheckNotes } from './RosterCheckNotes'
export { formatDay } from './contractor-invoices/dates'

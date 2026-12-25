'use client'

// One expense claim, opened beside the list: its items and receipts, and the
// buttons for whoever is looking.

import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, ExternalLink, Plus, Trash2 } from 'lucide-react'
import { resolveZone } from '@/lib/location-time'
import { EXPENSE_CATEGORY_LABELS } from '@/lib/fte-expenses'
import { Button, EmptyState, Field, Loading, SidePanel, Tag } from '@/components/ui'
import { INPUT } from '../field-classes'
import { CARD_LINK, CARD_NOTE, PANEL_BUTTONS } from '../approvals/card-styles'
import { LIST } from '../requests/row-styles'
import { NOTE_TONE, TAG_TONE } from '../requests/lifecycle-tone'
import { useAsk } from '../use-ask'
import AddItemForm from './AddItemForm'
import { euro, formatItemDate, formatPeriod, resolveLifecycle } from './claim-words'

export default function ClaimPanel({ claimId, userId, onClose, onChange }) {
  const [claim, setClaim] = useState(null)
  const [loadError, setLoadError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [addingItem, setAddingItem] = useState(false)
  const [declining, setDeclining] = useState(false)
  const [reason, setReason] = useState('')
  const [ask, askDialog] = useAsk()

  // Never throws: a decision that went through must not read as failed because
  // the read after it did.
  const load = useCallback(async () => {
    setLoadError(null)
    try {
      const r = await fetch(`/api/expenses/${claimId}`)
      const j = await r.json()
      if (!j.success) throw new Error(j.error || 'Something went wrong.')
      setClaim(j.data)
    } catch (e) {
      setClaim(null)
      setLoadError(e?.message || 'Something went wrong.')
    }
  }, [claimId])
  useEffect(() => { load() }, [load])

  // Resolves true when it went through.
  async function action(path, body, method = 'POST') {
    setBusy(true); setError(null)
    try {
      const r = await fetch(path, {
        method,
        headers: body ? { 'content-type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      })
      const j = await r.json()
      if (!j.success) throw new Error(j.error || `Failed (${r.status})`)
      await load()
      onChange?.()
      return true
    } catch (e) {
      setError(e.message)
      return false
    } finally { setBusy(false) }
  }

  async function deleteItem(item) {
    if (!(await ask({
      title: 'Remove this item?',
      body: `${item.vendor || EXPENSE_CATEGORY_LABELS[item.category]}, ${euro(item.amount)}. Its receipt goes with it.`,
      confirmLabel: 'Remove item', cancelLabel: 'Keep it', danger: true,
    }))) return
    await action(`/api/expenses/${claimId}/items/${item.id}`, null, 'DELETE')
  }

  async function viewReceipt(itemId) {
    setError(null)
    try {
      const r = await fetch(`/api/expenses/${claimId}/items/${itemId}/receipt`)
      const j = await r.json()
      if (!j.success) throw new Error(j.error || 'The receipt could not be opened.')
      window.open(j.url, '_blank', 'noopener')
    } catch (e) { setError(e.message) }
  }

  async function decline() {
    if (await action(`/api/expenses/${claimId}/decline`, { reason: reason.trim() })) {
      setDeclining(false)
      setReason('')
    }
  }

  const isMine = claim?.profile_id === userId
  const canEdit = Boolean(claim) && isMine && claim.status === 'draft'
  const canRevoke = Boolean(claim) && isMine && claim.status === 'submitted'
  const canApprove = Boolean(claim) && !isMine && claim.status === 'submitted'
  const lifecycle = claim && resolveLifecycle(claim)

  let buttons = null
  if (canEdit && !addingItem) {
    buttons = (
      <div className={PANEL_BUTTONS}>
        <Button type="button" variant={claim.item_count > 0 ? 'secondary' : 'primary'} icon={Plus} onClick={() => { setError(null); setAddingItem(true) }}>Add item</Button>
        {claim.item_count > 0 && (
          <Button type="button" loading={busy} onClick={() => action(`/api/expenses/${claimId}/submit`)}>Submit for approval</Button>
        )}
      </div>
    )
  } else if (canRevoke) {
    buttons = (
      <div className={PANEL_BUTTONS}>
        <Button type="button" variant="secondary" loading={busy} onClick={() => action(`/api/expenses/${claimId}/revoke`)}>Revoke</Button>
      </div>
    )
  } else if (canApprove && declining) {
    buttons = (
      <>
        <Field id="expense-decline-reason" label="Decline reason (required)">
          {(p) => <textarea {...p} rows={2} autoFocus value={reason} disabled={busy} onChange={(e) => setReason(e.target.value)} maxLength={1000} className={`w-full ${INPUT}`} />}
        </Field>
        <div className={PANEL_BUTTONS}>
          <Button type="button" variant="secondary" disabled={busy} onClick={() => { setDeclining(false); setReason(''); setError(null) }}>Cancel</Button>
          <Button type="button" variant="danger" loading={busy} disabled={!reason.trim()} onClick={decline}>Send decline</Button>
        </div>
      </>
    )
  } else if (canApprove) {
    buttons = (
      <div className={PANEL_BUTTONS}>
        <Button type="button" variant="secondary" disabled={busy} onClick={() => { setError(null); setDeclining(true) }}>Decline</Button>
        <Button type="button" loading={busy} onClick={() => action(`/api/expenses/${claimId}/approve`)}>Approve</Button>
      </div>
    )
  }

  return (
    <SidePanel
      open
      onClose={onClose}
      size="lg"
      title={claim ? `${claim.profile?.full_name ? `${claim.profile.full_name} · ` : ''}${formatPeriod(claim.period_start)}` : 'Expense claim'}
      dismissOnBackdrop={!addingItem && !reason.trim()}
      footer={claim && (buttons || error) ? (
        <div className="space-y-3 border-t border-un1t-border pt-4">
          {error && <p role="alert" className={CARD_NOTE.bad}>{error}</p>}
          {buttons}
        </div>
      ) : null}
    >
      {loadError ? (
        <div role="alert">
          <EmptyState
            tone="rose"
            icon={<AlertTriangle size={24} />}
            title="The claim did not load"
            description={loadError}
            action={<Button type="button" variant="secondary" onClick={load}>Try again</Button>}
          />
        </div>
      ) : !claim ? (
        <Loading />
      ) : (
        <div className="space-y-5">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <span className="text-[30px] font-bold leading-none tabular-nums text-un1t-text">{euro(claim.total_amount)}</span>
              <Tag tone={TAG_TONE[lifecycle.tone] || 'neutral'}>{lifecycle.label}</Tag>
            </div>
            <p className="text-sm text-un1t-subtle">
              Including {euro(claim.total_vat_amount)} VAT{claim.location?.name && ` · ${claim.location.name}`}
            </p>
          </div>

          {claim.notes && (
            <p className="whitespace-pre-wrap break-words text-sm text-un1t-text"><strong>Notes:</strong> {claim.notes}</p>
          )}
          {claim.status === 'declined' && claim.decline_reason && (
            <div className={CARD_NOTE.bad}><strong>Decline reason:</strong> {claim.decline_reason}</div>
          )}
          {/* EXPENSELIFE.1 — where the approved claim actually is, from
              the per-item queue rows. `detail` appears only when the items
              disagree (e.g. "1 of 2 sent to Xero, 1 of 2 paid"). */}
          {claim.status === 'awaiting_accountant_review' && (
            <ApprovedLifecycleNote lifecycle={lifecycle} isSelf={claim.viewer_role === 'self'} />
          )}

          <section className="space-y-2">
            <h3 className="text-base font-semibold text-un1t-text">Items</h3>
            {claim.items.length === 0 ? (
              <p className="text-sm text-un1t-subtle">No items yet.</p>
            ) : (
              <ul className={LIST}>
                {claim.items.map((it) => (
                  <li key={it.id} className="flex items-start gap-3 py-3 text-sm">
                    <div className="min-w-0 flex-1">
                      <div className="font-medium text-un1t-text">{it.vendor || EXPENSE_CATEGORY_LABELS[it.category]}</div>
                      <div className="text-un1t-subtle">
                        {formatItemDate(it.expense_date)}{it.vendor && ` · ${EXPENSE_CATEGORY_LABELS[it.category]}`}
                      </div>
                      {it.description && <div className="break-words text-un1t-subtle">{it.description}</div>}
                      {it.receipt_path ? (
                        <button type="button" onClick={() => viewReceipt(it.id)} className={`mt-0.5 gap-1 ${CARD_LINK}`}>
                          View receipt <ExternalLink size={14} aria-hidden="true" />
                        </button>
                      ) : <div className="text-un1t-subtle">No receipt</div>}
                    </div>
                    <div className="shrink-0 text-right tabular-nums">
                      <div className="font-semibold text-un1t-text">{euro(it.amount)}</div>
                      <div className="text-un1t-subtle">{euro(it.vat_amount)} VAT</div>
                    </div>
                    {canEdit && (
                      <Button
                        type="button" variant="ghost" size="icon" icon={Trash2} disabled={busy}
                        onClick={() => deleteItem(it)}
                        aria-label={`Remove ${it.vendor || EXPENSE_CATEGORY_LABELS[it.category]}, ${euro(it.amount)}`}
                      />
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {canEdit && addingItem && (
            <AddItemForm
              claimId={claimId}
              timeZone={resolveZone(claim.location?.timezone)}
              onCancel={() => setAddingItem(false)}
              onSaved={() => { setAddingItem(false); load(); onChange?.() }}
            />
          )}
        </div>
      )}
      {askDialog}
    </SidePanel>
  )
}

const LIFECYCLE_NOTE = {
  queued_for_accountant: 'The accountant checks it before it goes to Xero.',
  sent_to_xero: 'The accountant has sent it to Xero.',
  paid: 'The bill is marked paid in Xero.',
  rejected_by_accountant: 'The manager approved it, but the accountant rejected it. Check with the accountant before resubmitting.',
  voided_in_xero: 'The bill was voided in Xero.',
  approved_not_queued: 'The approval is recorded, but it has not reached the accountant queue yet. An admin needs to check the queue.',
  approved: '',
}
function ApprovedLifecycleNote({ lifecycle, isSelf }) {
  return (
    <div className={CARD_NOTE[NOTE_TONE[lifecycle.tone] || 'neutral']}>
      <strong>{lifecycle.label}.</strong> {LIFECYCLE_NOTE[lifecycle.key] || ''}
      {lifecycle.detail && <span className="mt-0.5 block">Items: {lifecycle.detail}.</span>}
      {isSelf && lifecycle.key !== 'rejected_by_accountant' && lifecycle.key !== 'approved_not_queued' && (
        <span className="mt-0.5 block">No further action needed from you.</span>
      )}
    </div>
  )
}

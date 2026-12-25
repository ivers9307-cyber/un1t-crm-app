'use client'

import { useState } from 'react'
import { todayStrIn } from '@/lib/location-time'
import { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LABELS } from '@/lib/fte-expenses'
import { Button, Field } from '@/components/ui'
import { INPUT } from '../field-classes'
import { CARD_NOTE, PANEL_BUTTONS } from '../approvals/card-styles'

// One line of a claim, sent as a multipart upload. The receipt is only
// attached here: reading it happens later, in the accountant's invoices queue
// (INVOICES-QUEUE.1 PR 3).
export default function AddItemForm({ claimId, timeZone, onCancel, onSaved }) {
  // TZ.8b — the item date defaults to the claim's studio's today.
  const today = todayStrIn(timeZone)
  const [form, setForm] = useState({
    expense_date: today, category: 'travel', vendor: '', description: '',
    amount: '', vat_amount: '', receipt: null,
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const set = (key) => (e) => setForm((prev) => ({ ...prev, [key]: e.target.value }))

  async function submit() {
    setBusy(true); setError(null)
    try {
      const fd = new FormData()
      fd.set('expense_date', form.expense_date)
      fd.set('category', form.category)
      fd.set('amount', String(form.amount || ''))
      fd.set('vat_amount', String(form.vat_amount || 0))
      if (form.vendor) fd.set('vendor', form.vendor)
      if (form.description) fd.set('description', form.description)
      if (form.receipt) fd.set('receipt', form.receipt)
      const r = await fetch(`/api/expenses/${claimId}/items`, { method: 'POST', body: fd })
      const j = await r.json()
      if (!j.success) throw new Error(j.error || 'The item was not added.')
      onSaved()
    } catch (e) { setError(e.message) }
    finally { setBusy(false) }
  }

  const text = (key, id, label, props) => (
    <Field id={id} label={label}>
      {(p) => <input {...p} {...props} value={form[key]} onChange={set(key)} className={`w-full ${INPUT}`} />}
    </Field>
  )

  return (
    <section className="space-y-4 border-t border-un1t-border pt-4" aria-label="New item">
      <h3 className="text-base font-semibold text-un1t-text">New item</h3>
      <div className="grid grid-cols-2 gap-3">
        {text('expense_date', 'item-date', 'Date', { type: 'date' })}
        <Field id="item-category" label="Category">
          {(p) => (
            <select {...p} value={form.category} onChange={set('category')} className={`w-full ${INPUT}`}>
              {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{EXPENSE_CATEGORY_LABELS[c]}</option>)}
            </select>
          )}
        </Field>
        {text('amount', 'item-amount', 'Amount (€)', { type: 'number', step: '0.01', min: '0' })}
        {text('vat_amount', 'item-vat', 'VAT (€)', { type: 'number', step: '0.01', min: '0' })}
      </div>
      {text('vendor', 'item-vendor', 'Vendor (optional)', { maxLength: 200 })}
      {text('description', 'item-description', 'Description (optional)', { maxLength: 500 })}
      <Field id="item-receipt" label="Receipt (PDF/image)">
        {(p) => (
          <input
            {...p}
            type="file"
            accept="application/pdf,image/*"
            onChange={(e) => { const file = e.target.files?.[0] || null; setForm((prev) => ({ ...prev, receipt: file })) }}
            className="block w-full text-sm text-un1t-subtle file:mr-3 file:min-h-[44px] file:rounded-lg file:border-0 file:bg-un1t-control file:px-4 file:text-sm file:font-semibold file:text-un1t-text hover:file:bg-un1t-control-hover"
          />
        )}
      </Field>
      {error && <p role="alert" className={CARD_NOTE.bad}>{error}</p>}
      <div className={PANEL_BUTTONS}>
        <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>Cancel</Button>
        <Button type="button" loading={busy} disabled={!form.amount} onClick={submit}>Add item</Button>
      </div>
    </section>
  )
}

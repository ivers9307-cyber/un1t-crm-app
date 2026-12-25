'use client'

import { useState, useMemo } from 'react'
import { Upload } from 'lucide-react'
import { Button, Field } from '@/components/ui'
import { recentMonthOptions, defaultMonthKey } from '@/lib/contractor-invoices'
import { INPUT } from '../field-classes'
import { CARD_NOTE } from '../approvals/card-styles'
import FormSection from '../FormSection'

export default function SubmitInvoiceForm({ user, onSubmitted }) {
  const months = useMemo(() => recentMonthOptions(new Date(), 6), [])
  const [month, setMonth] = useState(defaultMonthKey())
  const [amount, setAmount] = useState('')
  const [invoiceNumber, setInvoiceNumber] = useState('')
  const [notes, setNotes] = useState('')
  const [pdf, setPdf] = useState(null)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState(null)
  const [success, setSuccess] = useState(false)

  // The submission is always tied to the location the user has
  // ACTIVE in the sidebar location switcher. If they want to
  // invoice a different studio, they switch up there first. This
  // matches how every other surface in the app scopes itself
  // (Schedule, Orders, etc. all key off activeLocation).
  const activeLocation = user.activeLocation || null

  async function handleSubmit(e) {
    e.preventDefault()
    setError(null)
    setSuccess(false)
    if (!pdf) {
      setError('Please attach the PDF.')
      return
    }
    if (!activeLocation?.id) {
      setError('No active location. Pick a studio in the sidebar before submitting.')
      return
    }
    setSubmitting(true)
    try {
      const fd = new FormData()
      fd.set('month', month)
      fd.set('amount', amount)
      if (invoiceNumber) fd.set('invoice_number', invoiceNumber)
      if (notes) fd.set('notes', notes)
      fd.set('location_id', activeLocation.id)
      fd.set('pdf', pdf)

      const res = await fetch('/api/invoices', { method: 'POST', body: fd })
      const data = await res.json()
      if (!res.ok || !data.success) throw new Error(data.error || `Submit failed (${res.status})`)
      setSuccess(true)
      setAmount('')
      setInvoiceNumber('')
      setNotes('')
      setPdf(null)
      // Reset file input
      const fi = document.getElementById('invoice-pdf-input')
      if (fi) fi.value = ''
      onSubmitted?.()
    } catch (err) {
      setError(err.message || 'Submit failed')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form onSubmit={handleSubmit}>
      <FormSection
        title="Submit a new invoice"
        hint={(
          <>
            One invoice per calendar month. PDF only, max 10 MB.
            {activeLocation?.name && (
              <> Submitting for <span className="font-medium text-un1t-text">{activeLocation.name}</span>. Switch studios in the sidebar to change.</>
            )}
          </>
        )}
      >
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Field id="invoice-month" label="Period" required>
            {(p) => (
              <select {...p} value={month} onChange={(e) => setMonth(e.target.value)} className={`w-full ${INPUT}`}>
                {months.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
              </select>
            )}
          </Field>
          <Field id="invoice-amount" label="Amount (€)" required>
            {(p) => (
              <input {...p} type="number" min="0" step="0.01" required value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="e.g. 1250.00" className={`w-full ${INPUT}`} />
            )}
          </Field>
        </div>
        <Field id="invoice-reference" label="Your invoice reference (optional)">
          {(p) => (
            <input {...p} type="text" value={invoiceNumber} onChange={(e) => setInvoiceNumber(e.target.value)} placeholder="e.g. INV-2026-04" maxLength={50} className={`w-full ${INPUT}`} />
          )}
        </Field>
        <Field id="invoice-notes" label="Notes (optional)">
          {(p) => <textarea {...p} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} className={`w-full ${INPUT}`} />}
        </Field>
        <Field id="invoice-pdf-input" label="PDF" required>
          {(p) => (
            <input
              {...p}
              type="file"
              accept="application/pdf"
              required
              onChange={(e) => setPdf(e.target.files?.[0] || null)}
              className="block w-full text-sm text-un1t-subtle file:mr-3 file:min-h-[44px] file:rounded-lg file:border-0 file:bg-un1t-control file:px-4 file:text-sm file:font-semibold file:text-un1t-text hover:file:bg-un1t-control-hover"
            />
          )}
        </Field>

        {error && <p role="alert" className={CARD_NOTE.bad}>{error}</p>}
        {success && <p role="status" className={CARD_NOTE.ok}>Submitted, awaiting review.</p>}

        <Button type="submit" icon={Upload} loading={submitting}>{submitting ? 'Submitting…' : 'Submit invoice'}</Button>
      </FormSection>
    </form>
  )
}

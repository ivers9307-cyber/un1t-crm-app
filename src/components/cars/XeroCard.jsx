'use client'

// Pulled out of CarDetail.jsx in May 2026 so it could be dynamic-imported
// from the parent — XeroCard only renders when the car is in pending or
// completed state, so for new-status cars (the bulk of detail page hits)
// this chunk doesn't need to be in the initial bundle.

import { formatRecordTime } from '@/lib/record-time'
import { useViewerZone } from '@/lib/use-viewer-zone'
import { Button, Tag } from '@/components/ui'
import { TEXT_LINK } from '@/components/field-classes'
import NoteStrip from '@/components/NoteStrip'
import { useAsk } from '@/components/use-ask'
import { changeProblem, readProblem } from '@/components/money/answers'
import { Card, HINT, cents } from './parts'

const WHEN = { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }

/** Where the invoice stands in Xero, which tells us through its webhook. */
function PaidTag({ car, zone }) {
  const viewerZone = useViewerZone()
  if (car.xero_invoice_paid_at) {
    const paid = car.xero_invoice_amount_paid ? ` ${cents(car.xero_invoice_amount_paid)}` : ''
    return <Tag tone="mint">{`Paid${paid} on ${formatRecordTime(car.xero_invoice_paid_at, zone, WHEN, 'en-IE', viewerZone)}`}</Tag>
  }
  if (car.xero_invoice_status === 'VOIDED') return <Tag tone="rose">Voided</Tag>
  if (car.xero_invoice_status) return <Tag>{car.xero_invoice_status.charAt(0) + car.xero_invoice_status.slice(1).toLowerCase()}</Tag>
  return <Tag tone="apricot">Awaiting payment</Tag>
}

export default function XeroCard({ car, setCar, setError, busy, setBusy, disabled, zone }) {
  const [ask, askDialog] = useAsk()

  // Mirror the server-side validation in src/lib/xero/invoices.js
  // so the UI can disable the button + show what's missing without
  // a round-trip.
  function missingFields(c) {
    const missing = []
    if (!c.buyer_name?.trim()) missing.push('buyer name')
    if (!c.buyer_email?.trim()) missing.push('buyer email')
    const exVat = Number(c.irish_sale_price_ex_vat || 0)
    if (!Number.isFinite(exVat) || exVat <= 0) missing.push('IE ex-VAT sale price')
    return missing
  }

  function applyInvoiceToCar(inv) {
    setCar(c => ({
      ...c,
      xero_invoice_id: inv.invoiceId || null,
      xero_invoice_number: inv.invoiceNumber || null,
      xero_invoice_url: inv.invoiceUrl || null,
      xero_invoice_online_url: inv.onlineInvoiceUrl || null,
      xero_invoice_pdf_path: inv.pdfPath || null,
      xero_invoice_amount: inv.amount ?? null,
      xero_invoice_branding_id: inv.brandingThemeId || null,
      xero_invoice_emailed_at: inv.emailedAt || null,
      xero_invoice_issued_at: inv.issuedAt || null,
    }))
  }

  async function issue() {
    setBusy(true); setError(null)
    try {
      const res = await fetch(`/api/cars/${car.id}/issue-xero-invoice`, { method: 'POST' })
      const j = await res.json()
      if (!j.success) { setError(j.error || 'Failed to issue invoice'); return }
      applyInvoiceToCar(j.invoice || {})
    } catch (e) {
      setError(changeProblem(e))
    } finally {
      setBusy(false)
    }
  }

  async function voidAndReissue() {
    const oldAmount = Number(car.xero_invoice_amount || 0)
    const newAmount = Number(car.irish_sale_price_ex_vat || 0)
    if (!(await ask({
      title: 'Void this invoice and send a new one?',
      body: `Invoice ${car.xero_invoice_number || car.xero_invoice_id} (${cents(oldAmount)}) is voided in Xero and a new invoice for ${cents(newAmount)} is created. The old one stays in Xero as voided.`,
      confirmLabel: 'Void and reissue', danger: true,
    }))) return
    setBusy(true); setError(null)
    try {
      const res = await fetch(`/api/cars/${car.id}/void-xero-invoice?reissue=true`, { method: 'POST' })
      const j = await res.json()
      if (!j.success) { setError(j.error || 'Void & reissue failed'); return }
      applyInvoiceToCar(j.invoice || {})
    } catch (e) {
      setError(changeProblem(e))
    } finally {
      setBusy(false)
    }
  }

  async function viewPdf() {
    if (!car.xero_invoice_pdf_path) return
    try {
      const res = await fetch(`/api/cars/${car.id}/xero-invoice-pdf`)
      const j = await res.json()
      if (j.success && j.url) window.open(j.url, '_blank')
      else setError(j.error || 'The PDF did not open.')
    } catch (e) {
      setError(readProblem(e, 'the PDF'))
    }
  }

  const issued = !!car.xero_invoice_id
  const missing = missingFields(car)
  const issuedAmount = Number(car.xero_invoice_amount || 0)
  const currentAmount = Number(car.irish_sale_price_ex_vat || 0)
  const drift = issued && Number.isFinite(issuedAmount) && Number.isFinite(currentAmount)
    && Math.abs(issuedAmount - currentAmount) > 0.005

  const link = `${TEXT_LINK} inline-flex min-h-[44px] items-center md:min-h-0`

  return (
    <Card
      title="Customer invoice (Xero)"
      hint={issued ? null : 'Makes a sales invoice in Xero with 23% Irish VAT and the “Car” branding, emails it to the buyer and keeps a PDF copy.'}
      action={issued && <PaidTag car={car} zone={zone} />}
    >
      {issued ? (
        <div className="space-y-2">
          <p className="text-sm text-un1t-text green:text-[15px]">
            {`Invoice ${car.xero_invoice_number || car.xero_invoice_id} for ${cents(issuedAmount)}, ex-VAT. `}
            {car.xero_invoice_emailed_at ? 'Emailed to the buyer.' : <strong className="font-semibold">Not emailed to the buyer.</strong>}
          </p>
          <div className="flex flex-wrap items-center gap-x-5 text-sm md:gap-y-1">
            {car.xero_invoice_url && <a href={car.xero_invoice_url} target="_blank" rel="noreferrer" className={link}>Open in Xero</a>}
            {car.xero_invoice_pdf_path && <button type="button" onClick={viewPdf} className={link}>View PDF</button>}
            {car.xero_invoice_online_url && <a href={car.xero_invoice_online_url} target="_blank" rel="noreferrer" className={link}>Customer pay link</a>}
          </div>
          {drift && (
            <>
              <NoteStrip tone="apricot">
                {`The sale price is now ${cents(currentAmount)} ex-VAT, but the invoice says ${cents(issuedAmount)}. Void and reissue to send the buyer a corrected one.`}
              </NoteStrip>
              <Button variant="secondary" className="max-sm:w-full green:!bg-un1t-bg" disabled={busy || disabled} onClick={voidAndReissue}>Void and reissue</Button>
            </>
          )}
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button className="max-sm:w-full" disabled={busy || disabled || missing.length > 0} onClick={issue}>Issue invoice</Button>
          {missing.length > 0 && <p className={HINT}>Needs {missing.join(', ')}.</p>}
        </div>
      )}
      {askDialog}
    </Card>
  )
}

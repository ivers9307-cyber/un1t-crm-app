'use client'

// PIPELINE5.5b — operator-facing CSV importer for historical invoices.
//
// Glofox has no REST endpoint that returns a member's invoices or
// balance (verified against the API spec v2.3.0), and the studio-wide
// /Analytics/report is TRANSACTIONS (payments), not the invoice ledger —
// feeding it into glofox_invoices mixed two status vocabularies and
// corrupted the data, so that backfill path was removed (mig 244 cleaned
// up its artifacts). Going forward invoices flow in via the
// INVOICE_UPDATED webhook; this CSV path seeds a location's history from
// the Glofox UI "invoices" export when needed (e.g. onboarding a studio
// that predates the webhook).

import { useState } from 'react'
import { Upload } from 'lucide-react'
import { Button, Field, Stat } from '@/components/ui'
import FormSection from './FormSection'
import NoteStrip from './NoteStrip'
import { changeProblem } from './money/answers'
import { ACTIONS, FILE_INPUT, HEADING, More, RawRows } from './glofox-import/parts'

const NOT_KNOWN = 'No answer came back, so it is not known whether the invoices were saved. Importing the same file again is safe: an invoice already here is updated, never added twice.'

export default function GlofoxInvoiceBackfillTab() {
  const [csvFile, setCsvFile] = useState(null)
  const [csvBusy, setCsvBusy] = useState(false)
  const [csvResult, setCsvResult] = useState(null)
  const [csvError, setCsvError] = useState(null)

  async function runCsv(e) {
    e.preventDefault()
    if (!csvFile) {
      setCsvError('Pick a CSV file first')
      return
    }
    setCsvBusy(true)
    setCsvError(null)
    setCsvResult(null)
    try {
      const fd = new FormData()
      fd.append('file', csvFile)
      const r = await fetch('/api/admin/glofox-invoice-csv-import', {
        method: 'POST',
        body: fd,
      })
      const j = await r.json()
      if (!r.ok || j.ok === false) {
        setCsvError(j.error || `HTTP ${r.status}`)
        setCsvResult(j)
      } else {
        setCsvResult(j)
      }
    } catch (e) {
      setCsvError(changeProblem(e, NOT_KNOWN))
    } finally {
      setCsvBusy(false)
    }
  }

  return (
    <div className="space-y-6">
      <FormSection title="Import historical invoices (CSV)">
        <div className="max-w-prose space-y-2 text-sm text-un1t-subtle">
          <p>
            Glofox has no API to pull a member&apos;s invoices, so seed a location&apos;s
            history by exporting <strong>invoices</strong> from the Glofox UI as CSV and
            uploading here. Ongoing invoices arrive automatically via the
            <code className="break-all"> INVOICE_UPDATED</code> webhook: this is only for backfilling a studio
            that predates the webhook (e.g. onboarding).
          </p>
          <p>
            Idempotent: invoices upsert by id, so re-uploading the same CSV is safe.
            Match priority: Glofox Member ID first, then email. Tolerant column matching
            (Member Email / email, Total / Amount, Date / Invoice Date, DD/MM/YYYY dates).
          </p>
        </div>
        <form onSubmit={runCsv} className="space-y-4">
          <Field id="glofox-invoice-csv" label="CSV file">
            {(p) => (
              <input {...p} type="file" accept=".csv,text/csv" onChange={(e) => setCsvFile(e.target.files?.[0] || null)} className={FILE_INPUT} />
            )}
          </Field>
          <div className={ACTIONS}>
            <Button type="submit" icon={Upload} loading={csvBusy} disabled={csvBusy || !csvFile}>
              {csvBusy ? 'Importing…' : 'Import CSV'}
            </Button>
          </div>
        </form>
      </FormSection>

      {csvError && (
        <NoteStrip>
          <p className="font-medium">{csvError}</p>
          {csvResult?.headers && <p className="mt-1">Headers seen: {csvResult.headers.join(', ')}</p>}
        </NoteStrip>
      )}

      {csvResult && csvResult.ok && (
        <section className="space-y-4">
          <h2 role="status" className={HEADING}>CSV import complete</h2>
          <div className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
            <Stat label="Rows in CSV" value={csvResult.fetched} />
            <Stat label="Upserted" value={csvResult.upserted} />
            <Stat label="Contacts updated" value={csvResult.contacts_updated} />
            <Stat label="Skipped" value={csvResult.skipped} />
          </div>
          {csvResult.detected_columns && (
            <More title="Column mapping (sanity check)">
              <dl className="divide-y divide-un1t-border">
                {Object.entries(csvResult.detected_columns).map(([canonical, header]) => (
                  <div key={canonical} className="flex justify-between gap-4 py-1.5">
                    <dt className="break-all">{canonical}</dt>
                    <dd className={header ? 'break-words text-right text-un1t-text' : 'text-right text-tone-apricot-ink'}>{header || 'Not found'}</dd>
                  </div>
                ))}
              </dl>
            </More>
          )}
          {csvResult.failed_sample && csvResult.failed_sample.length > 0 && (
            <More title={`Failed sample (${csvResult.failed_sample.length})`}><RawRows rows={csvResult.failed_sample} /></More>
          )}
        </section>
      )}
    </div>
  )
}

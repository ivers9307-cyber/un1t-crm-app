import { Button } from '@/components/ui'
import { TEXT_LINK } from '@/components/field-classes'
import { Notice, TOUCH } from '@/components/contact/profile-ui'
import { CATEGORY_LABEL, XERO_STATUS_LABEL, formatDateTime } from './invoice-format'

export function ForwardedSummary({ row }) {
  const f = row.extracted_fields || {}
  // XERO-API.3 — new rows have xero_bill_id + xero_deep_link_url.
  // Historical rows (forwarded via the old Postmark/Hubdoc path)
  // only have xero_email_message_id — render whichever is present.
  return (
    <div className="space-y-3 text-sm">
      <Notice tone="mint">
        Sent to Xero at {formatDateTime(row.forwarded_at)}.
        {row.xero_bill_id && row.xero_bill_number && ` Bill ${row.xero_bill_number}.`}
        {!row.xero_bill_id && row.xero_email_message_id && (
          <span className="mt-1 block break-all">Sent by email, the way it worked before. Message ID {row.xero_email_message_id}</span>
        )}
      </Notice>
      {row.xero_bill_id && row.xero_deep_link_url && (
        <a href={row.xero_deep_link_url} target="_blank" rel="noreferrer" className={`${TEXT_LINK} inline-flex min-h-[44px] items-center md:min-h-0`}>Open in Xero</a>
      )}

      {/* XERO-WEBHOOK.1 — payment status synced back from Xero. The
          Invoices webhook flips this to PAID when the bookkeeper
          reconciles the bill; blank until the first webhook event. */}
      {row.xero_bill_status === 'PAID' ? (
        <Notice tone="mint">
          Paid in Xero
          {row.xero_bill_paid_at
            && ` · ${new Date(row.xero_bill_paid_at).toLocaleDateString('en-IE')}`}
          {row.xero_bill_amount_paid != null
            && ` · ${f.currency || 'EUR'} ${Number(row.xero_bill_amount_paid).toFixed(2)}`}
        </Notice>
      ) : row.xero_bill_status ? (
        <p className="text-un1t-subtle">
          Xero status:{' '}
          <span className="font-medium text-un1t-text">
            {XERO_STATUS_LABEL[row.xero_bill_status] || row.xero_bill_status}
          </span>
          {row.xero_bill_amount_due != null && Number(row.xero_bill_amount_due) > 0
            && ` · ${f.currency || 'EUR'} ${Number(row.xero_bill_amount_due).toFixed(2)} due`}
        </p>
      ) : null}

      <ReadOnlyFieldsSummary fields={f} />
    </div>
  )
}

export function RejectedSummary({ row, busy, onDelete }) {
  return (
    <div className="space-y-3">
      <Notice>
        Rejected at {formatDateTime(row.rejected_at)} ({row.rejected_stage} stage). Reason: {row.reject_reason || '(no reason)'}
      </Notice>
      <Button variant="secondary" className={TOUCH} disabled={!!busy} onClick={onDelete}>
        {busy === 'delete' ? 'Deleting…' : 'Delete permanently'}
      </Button>
    </div>
  )
}

function ReadOnlyFieldsSummary({ fields }) {
  const rows = [
    ['Supplier',      fields.supplier_name],
    ['Invoice number', fields.invoice_number],
    ['Invoice date',  fields.invoice_date],
    ['Due date',      fields.due_date],
    ['Currency',      fields.currency],
    ['Subtotal',      fields.subtotal],
    ['VAT', fields.tax_amount],
    ['Total',         fields.total],
    ['Category',      fields.category ? (CATEGORY_LABEL[fields.category] || fields.category) : null],
    ['Account code',  fields.account_code],
  ].filter(([, v]) => v != null && v !== '')
  if (rows.length === 0) return null
  return (
    <dl className="divide-y divide-un1t-border border-y border-un1t-border text-sm">
      {rows.map(([k, v]) => (
        <div key={k} className="flex justify-between gap-4 py-2">
          <dt className="shrink-0 text-un1t-subtle">{k}</dt>
          <dd className="min-w-0 break-words text-right tabular-nums text-un1t-text">{String(v)}</dd>
        </div>
      ))}
    </dl>
  )
}

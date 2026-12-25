import { Tag } from '@/components/ui'
import { contractorInvoiceLifecycle } from '@shared/contractor-invoice-review'
import { TAG_TONE } from '../requests/lifecycle-tone'

// INVOICEREVIEW.2 — the label comes from the server-computed lifecycle
// (shared/contractor-invoice-review.js), which reads the invoices_queue
// row: "Approved, queued for accountant" → "Sent to Xero" → "Paid".
// The old flat "With accountant" never moved, because
// contractor_invoices.status itself never moves past
// awaiting_accountant_review. A row without a lifecycle (stale client
// payload) falls back to the invoice-only derivation.
export default function InvoiceStatus({ status, lifecycle }) {
  const { label, tone } = lifecycle || contractorInvoiceLifecycle({ status })
  return <Tag tone={TAG_TONE[tone] || 'neutral'}>{label}</Tag>
}

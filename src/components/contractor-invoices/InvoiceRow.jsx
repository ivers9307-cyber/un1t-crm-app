import { ChevronRight } from 'lucide-react'
import { periodLabel } from '@/lib/contractor-invoices'
import InvoiceStatus from './InvoiceStatus'
import { timeAgo } from './dates'

export default function InvoiceRow({ invoice, reviewerMode, selected, onOpen }) {
  const period = periodLabel(invoice.period_start)
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className={`flex w-full items-center gap-3 px-2 py-3 text-left transition-colors ${selected ? 'bg-un1t-selected' : 'hover:bg-un1t-control'}`}
      >
        <span className="flex min-w-0 flex-1 flex-col items-start gap-1.5 md:flex-row md:items-center md:justify-between md:gap-4">
          <span className="block min-w-0">
            <span className="block break-words text-base font-semibold text-un1t-text">
              {reviewerMode ? `${invoice.contractor?.full_name || 'Contractor'} · ${period}` : period}
            </span>
            <span className="block text-sm text-un1t-subtle">
              {reviewerMode && `${invoice.location?.name || 'No location'} · `}
              Submitted {timeAgo(invoice.submitted_at)}
            </span>
          </span>
          <InvoiceStatus status={invoice.status} lifecycle={invoice.lifecycle} />
        </span>
        <span className="shrink-0 text-base font-semibold tabular-nums text-un1t-text md:w-28 md:text-right">
          €{Number(invoice.invoice_amount).toFixed(2)}
        </span>
        <ChevronRight size={16} className="shrink-0 text-un1t-muted" aria-hidden="true" />
      </button>
    </li>
  )
}

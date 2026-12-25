import { ChevronRight } from 'lucide-react'
import { Tag } from '@/components/ui'
import { TAG_TONE } from '../requests/lifecycle-tone'
import { euro, formatPeriod, resolveLifecycle } from './claim-words'

export default function ClaimRow({ claim, selected, onOpen }) {
  const lifecycle = resolveLifecycle(claim)
  const about = [claim.profile?.full_name, claim.location?.name, `${claim.item_count} item${claim.item_count === 1 ? '' : 's'}`].filter(Boolean)
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className={`flex w-full items-center gap-3 px-2 py-3 text-left transition-colors ${selected ? 'bg-un1t-selected' : 'hover:bg-un1t-control'}`}
      >
        <span className="flex min-w-0 flex-1 flex-col items-start gap-1.5 md:flex-row md:items-center md:justify-between md:gap-4">
          <span className="block min-w-0">
            <span className="block text-base font-semibold text-un1t-text">{formatPeriod(claim.period_start)}</span>
            <span className="block break-words text-sm text-un1t-subtle">{about.join(' · ')}</span>
          </span>
          <Tag tone={TAG_TONE[lifecycle.tone] || 'neutral'}>{lifecycle.label}</Tag>
        </span>
        <span className="shrink-0 text-right tabular-nums md:w-36">
          <span className="block text-base font-semibold text-un1t-text">{euro(claim.total_amount)}</span>
          <span className="block text-sm text-un1t-subtle">incl. {euro(claim.total_vat_amount)} VAT</span>
        </span>
        <ChevronRight size={16} className="shrink-0 text-un1t-muted" aria-hidden="true" />
      </button>
    </li>
  )
}

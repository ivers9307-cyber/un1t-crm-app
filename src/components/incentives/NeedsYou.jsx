// INCPLAN.2 — the admin's to-do list of figures that are due and not yet entered. Each row links to
// the plan page's entry panel. A failed read says so: it never reads "Nothing needs you".
import Link from 'next/link'
import { ChevronDown } from 'lucide-react'
import NoteStrip from '@/components/NoteStrip'
import { dayLabel } from './format'
import { NAME_LINK, PlanSection } from './parts'

const dueSince = (day) => (/^\d{4}-\d{2}-\d{2}/.test(String(day)) ? dayLabel(day) : day)

export const entryHref = (item) => `/dashboard/plan/${item.plan_id}#enter-${item.kind}-${item.period}`

/** How many show before the rest fold away, so a long list never buries what is under it. */
const SHOWN = 8
const LIST = 'divide-y divide-un1t-border border-un1t-border'

const Row = ({ item }) => (
  <li className="flex flex-wrap items-center justify-between gap-x-4 py-1.5 text-sm">
    <Link href={entryHref(item)} className={`inline-flex min-h-[44px] min-w-0 items-center md:min-h-[32px] ${NAME_LINK}`}>{item.label}</Link>
    <span className="text-un1t-subtle">Due since {dueSince(item.due_since)}</span>
  </li>
)
const rowKey = (item) => `${item.plan_id}|${item.kind}|${item.location_id ?? ''}|${item.period}`

export default function NeedsYou({ items = [], error = false }) {
  const rest = items.slice(SHOWN)
  return (
    <PlanSection as="h2" id="needs-you-heading" title="Needs you" note={!error && items.length > 0 ? `${items.length} to enter` : null}>
      {error ? (
        <NoteStrip>We could not check what needs you just now. Reload to try again.</NoteStrip>
      ) : items.length === 0 ? (
        <p className="text-sm text-un1t-subtle">Nothing needs you</p>
      ) : (
        <>
          <ul className={`${LIST} border-y`}>{items.slice(0, SHOWN).map((item) => <Row key={rowKey(item)} item={item} />)}</ul>
          {rest.length > 0 && (
            <details className="group">
              <summary className="flex min-h-[44px] cursor-pointer list-none items-center gap-1 text-sm font-semibold text-un1t-accent">{rest.length} more <ChevronDown className="h-4 w-4 group-open:rotate-180" aria-hidden="true" /></summary>
              <ul className={`${LIST} border-y`}>{rest.map((item) => <Row key={rowKey(item)} item={item} />)}</ul>
            </details>
          )}
        </>
      )}
    </PlanSection>
  )
}

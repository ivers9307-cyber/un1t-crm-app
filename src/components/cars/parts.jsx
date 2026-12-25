// What the car pages are built from.
import { HEADING, SMALL } from '@/components/admin/parts'
import { Tag } from '@/components/ui'

export { HEADING, SMALL }
export const HINT = 'text-sm text-un1t-subtle'
/** A small grey button on a card: a full finger tall on a phone, white in the green look. */
export const ON_CARD = `${SMALL} green:!bg-un1t-bg green:hover:!bg-un1t-control-hover`
/** The grid the fields sit in. */
export const FIELDS = 'grid grid-cols-2 gap-x-3 gap-y-3 sm:grid-cols-3'

/** One titled group of a car: grey, with room for a control on the right. */
export function Card({ title, hint, action, children }) {
  return (
    <section className="min-w-0 rounded-xl border border-un1t-border bg-un1t-surface p-4 green:rounded-[16px] green:border-0 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-[1_1_200px]">
          <h3 className={HEADING}>{title}</h3>
          {hint && <p className={`mt-0.5 max-w-prose ${HINT}`}>{hint}</p>}
        </div>
        {action}
      </div>
      {children && <div className="mt-4 space-y-4">{children}</div>}
    </section>
  )
}

const STATUS = { new: ['neutral', 'New'], pending: ['apricot', 'Pending'], completed: ['mint', 'Completed'] }
export function StatusTag({ status }) {
  const [tone, label] = STATUS[status] || ['neutral', status]
  return <Tag tone={tone}>{label}</Tag>
}

const money = (n, currency, digits) => (n == null || n === '' || !Number.isFinite(Number(n)) ? null
  : new Intl.NumberFormat('en-IE', { style: 'currency', currency, currencyDisplay: 'narrowSymbol', minimumFractionDigits: digits, maximumFractionDigits: digits }).format(Number(n)))
/** Whole euro or pounds, or null for a figure nobody has. */
export const eur = (n) => money(n, 'EUR', 0)
export const gbp = (n) => money(n, 'GBP', 0)
export const cents = (n, currency = 'EUR') => money(n, currency, 2)

/** How the profit figure is worked out, one line per leg. */
export function ProfitSum({ rows, profit, children }) {
  return (
    <div className="rounded-lg bg-un1t-control px-4 py-3 text-sm green:bg-un1t-bg">
      <dl className="space-y-1 tabular-nums">
        {rows.map(([label, value, note]) => (
          <div key={label} className="flex items-baseline justify-between gap-4">
            <dt className="text-un1t-subtle">{label}{note && <span> ({note})</span>}</dt>
            <dd className="shrink-0 whitespace-nowrap text-un1t-text">{value}</dd>
          </div>
        ))}
        <div className="flex items-baseline justify-between gap-4 border-t border-un1t-border pt-2">
          <dt className="font-semibold text-un1t-text">Estimated profit</dt>
          <dd className={`text-lg font-bold ${profit >= 0 ? 'text-un1t-text' : 'text-un1t-danger'}`}>{eur(profit)}</dd>
        </div>
      </dl>
      <p className="mt-1 text-un1t-subtle">{children}</p>
    </div>
  )
}

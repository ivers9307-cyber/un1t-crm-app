// INCPLAN.2 — the admin's to-do list of figures that are due and not yet entered. Each row links to
// the plan page's entry panel. A failed read says so: it never reads "Nothing needs you".
import Link from 'next/link'

export const entryHref = (item) => `/dashboard/plan/${item.plan_id}#enter-${item.kind}-${item.period}`

export default function NeedsYou({ items = [], error = false }) {
  return (
    <section aria-labelledby="needs-you-heading" className="rounded-xl border border-un1t-border bg-white p-4">
      <h2 id="needs-you-heading" className="text-sm font-semibold text-un1t-text">Needs you</h2>
      {error ? (
        <p role="alert" className="mt-2 text-sm text-un1t-subtle">We could not check what needs you just now. Reload to try again.</p>
      ) : items.length === 0 ? (
        <p className="mt-2 text-sm text-un1t-subtle">Nothing needs you</p>
      ) : (
        <ul className="mt-2 divide-y divide-un1t-border">
          {items.map((item) => (
            <li key={`${item.plan_id}|${item.kind}|${item.location_id ?? ''}|${item.period}|${item.measure ?? ''}`} className="flex items-baseline justify-between gap-3 py-2 text-sm">
              <Link href={entryHref(item)} className="underline underline-offset-2 text-un1t-text">{item.label}</Link>
              <span className="shrink-0 text-xs text-un1t-subtle">Due since {item.due_since}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

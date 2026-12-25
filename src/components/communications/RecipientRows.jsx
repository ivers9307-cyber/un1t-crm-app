// Who a message went to: a table from `md` up, a thin-line list on a phone.
// Three times per person (`times`, already worded, null when it never happened).
import Link from 'next/link'

const TIME = 'text-un1t-subtle tabular-nums whitespace-nowrap md:px-3 md:py-3 max-md:py-0.5'
const LABELLED = 'max-md:flex max-md:justify-between max-md:gap-4 max-md:before:content-[attr(data-label)]'

export default function RecipientRows({ timeLabels, rows }) {
  return (
    <div className="border-y border-un1t-border">
      <table role="table" className="w-full border-collapse text-sm max-md:block green:text-[15px]">
        <thead role="rowgroup" className="max-md:sr-only">
          <tr role="row" className="border-b border-un1t-border text-left text-un1t-subtle">
            <th role="columnheader" scope="col" className="py-2 pr-3 font-medium">Contact</th>
            <th role="columnheader" scope="col" className="px-3 py-2 font-medium">Status</th>
            {timeLabels.map((l) => <th key={l} role="columnheader" scope="col" className="px-3 py-2 font-medium">{l}</th>)}
          </tr>
        </thead>
        <tbody role="rowgroup" className="divide-y divide-un1t-border max-md:block">
          {rows.map((r) => (
            <tr key={r.id} role="row" className="max-md:block max-md:py-3 md:hover:bg-un1t-surface">
              <td role="cell" className="max-md:block md:w-full md:max-w-0 md:py-3 md:pr-3">
                {r.href
                  ? <Link href={r.href} className="block font-semibold text-un1t-text hover:underline max-md:py-1 md:truncate">{r.name}</Link>
                  : <p className="font-semibold text-un1t-text md:truncate">{r.name}</p>}
                {r.sub && <p className="break-all text-un1t-subtle md:truncate">{r.sub}</p>}
              </td>
              <td role="cell" className="max-md:block max-md:py-1.5 md:px-3 md:py-3">
                {r.status}
                {r.problem && <p className="mt-1 max-w-[360px] break-words text-sm text-un1t-danger">{r.problem}</p>}
              </td>
              {r.times.map((t, i) => (
                <td key={timeLabels[i]} role="cell" data-label={timeLabels[i]} className={`${TIME} ${t ? LABELLED : 'max-md:hidden'}`}>{t || '—'}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export const recipientTime = (at) => (at
  ? new Date(at).toLocaleString('en-IE', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
  : null)

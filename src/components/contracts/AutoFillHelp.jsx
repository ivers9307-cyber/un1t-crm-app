// The list under the template editor: every detail filled in from the
// recipient's profile (or computed) at issue time, grouped so it scans quickly.
import { ChevronRight } from 'lucide-react'
import { LIST } from '../requests/row-styles'

// items: [{ group, key, sample, desc }]
export default function AutoFillHelp({ items }) {
  const groups = [...new Set(items.map((v) => v.group))]
  return (
    <details className="group mt-4" open>
      <summary className="flex min-h-[44px] cursor-pointer items-center gap-2 text-sm font-semibold text-un1t-text">
        <ChevronRight size={16} className="shrink-0 text-un1t-muted transition-transform group-open:rotate-90" aria-hidden="true" />
        Details filled in automatically
      </summary>
      <p className="mb-3 text-sm text-un1t-subtle">
        Put these straight into the text: they&apos;re replaced with the recipient&apos;s real values at issue
        time. The details you listed above appear in the issue steps for the issuer to fill in.
      </p>
      <div className="space-y-5">
        {groups.map((group) => (
          <section key={group}>
            <h3 className="mb-1 text-sm font-semibold text-un1t-text">{group}</h3>
            <ul className={LIST}>
              {items.filter((v) => v.group === group).map((v) => (
                <li key={v.key} className="py-2 text-sm text-un1t-subtle">
                  <code className="break-all text-un1t-text">{`{{${v.key}}}`}</code>
                  <span className="block">{v.desc}</span>
                  <span className="block break-words">For example: {v.sample}</span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </details>
  )
}

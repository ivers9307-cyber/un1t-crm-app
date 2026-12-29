// ONBOARD.4 — new people whose contract has not gone out yet, above the list of
// those that have. `rows` null = the list could not be read.
import Link from 'next/link'
import { Tag, buttonClasses } from '@/components/ui'
import NoteStrip from '../NoteStrip'
import { TOUCH } from './look'

export default function ContractsToCheck({ rows }) {
  if (rows === null) return <div className="mb-6"><NoteStrip>Contracts waiting to be checked did not load. Reload to try again.</NoteStrip></div>
  if (rows.length === 0) return null
  return (
    <section aria-labelledby="contracts-to-check" className="mb-8">
      <h2 id="contracts-to-check" className="text-base font-semibold text-un1t-text">Not sent yet</h2>
      <p className="mt-0.5 text-sm text-un1t-subtle">New people whose contract is waiting on you. Nothing goes to them until you sign and send it.</p>
      <ul className="mt-3 divide-y divide-un1t-border border-y border-un1t-border">
        {rows.map((r) => (
          <li key={r.profile_id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
            <div className="min-w-0 flex-[1_1_240px]">
              <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-un1t-text">
                <span className="break-words">{r.full_name}</span> {r.ready && <Tag tone="apricot">Ready to check</Tag>}
              </p>
              <p className="mt-0.5 break-words text-sm text-un1t-subtle">{r.location_name}{r.words && `. ${r.words}`}</p>
            </div>
            {r.link && (
              <Link href={r.link.href} className={buttonClasses({ variant: r.ready ? 'primary' : 'secondary', size: 'sm', className: TOUCH })}>
                {r.link.label}<span className="sr-only"> for {r.full_name}</span>
              </Link>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

// What the platform tools are built from.
import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { INPUT } from '@/components/field-classes'

export const FULL = `${INPUT} w-full`
/** A small button is a full finger tall on a phone. */
export const SMALL = 'max-md:h-11'
/** A list of rows with thin lines between them. */
export const ROWS = 'divide-y divide-un1t-border border-y border-un1t-border'
export const HEADING = 'text-base font-semibold text-un1t-text green:text-lg green:font-bold'

/** A heading, an optional line of help and a control on the right, with no box. */
export function Section({ title, hint, action, children }) {
  return (
    <section>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
        <div className="min-w-0 flex-[1_1_280px]">
          <h2 className={HEADING}>{title}</h2>
          {hint && <p className="mt-0.5 max-w-3xl text-sm text-un1t-subtle">{hint}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  )
}

export function BackLink({ href, children }) {
  return (
    <Link href={href} className="inline-flex min-h-[44px] items-center gap-1.5 text-sm text-un1t-subtle hover:text-un1t-text md:min-h-[32px]">
      <ArrowLeft size={16} aria-hidden="true" /> {children}
    </Link>
  )
}

/** What just worked. */
export function Done({ children }) {
  return <p role="status" className="rounded-lg bg-tone-mint p-3 text-sm text-tone-mint-ink">{children}</p>
}

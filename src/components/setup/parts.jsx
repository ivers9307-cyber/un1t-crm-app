// What the setup pages share: the top of a step, and its buttons.
import Link from 'next/link'
import { ChevronLeft } from 'lucide-react'
import { buttonClasses } from '@/components/ui'

/** One thumb-sized button across a phone. */
export const WIDE = 'min-h-[52px] w-full !text-base'
export const QUIET = `inline-flex min-h-[44px] items-center justify-center text-base font-medium text-un1t-accent underline-offset-4 hover:underline`

export const WideLink = ({ href, variant = 'primary', children }) => (
  <Link href={href} className={buttonClasses({ variant, size: 'lg', className: WIDE })}>{children}</Link>
)

/**
 * The top of a step: back to the list, where you are, and the title. Somebody
 * asked for one step has no list and no count (ONEASK.1).
 */
export function StepHead({ setup, step, title, lead, back = '/setup', backLabel = 'Your setup' }) {
  const at = setup.steps.findIndex((s) => s.key === step) + 1
  const total = setup.steps.length
  const one = setup.hereBefore
  const toCrm = one && back === '/setup'
  return (
    <header className="mb-5">
      <div className="flex items-center justify-between gap-3">
        <Link href={toCrm ? '/' : back} className={`${QUIET} -ml-1`}><ChevronLeft className="h-5 w-5" aria-hidden="true" />{toCrm ? 'Back to the CRM' : backLabel}</Link>
        {!one && <p className="shrink-0 text-sm text-un1t-subtle">Step {at} of {total}</p>}
      </div>
      {!one && (
        <div aria-hidden="true" className="mt-2 flex gap-1.5">
          {setup.steps.map((s, i) => <span key={s.key} className={`h-1 flex-1 rounded-full ${i < at ? 'bg-un1t-accent' : 'bg-un1t-border'}`} />)}
        </div>
      )}
      <h1 className="mt-5 text-[26px] font-bold leading-tight text-un1t-text">{title}</h1>
      {lead && <p className="mt-2 text-base text-un1t-subtle">{lead}</p>}
    </header>
  )
}

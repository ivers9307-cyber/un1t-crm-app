// Small pieces the contact profile's cards share, so they read as one page.
import clsx from 'clsx'
import { INPUT } from '@/components/field-classes'

/** A small button or link that is still a full target on a phone. */
export const TOUCH = 'max-md:min-h-[44px]'
export const FIELD = `w-full ${INPUT}`
/** A form or a group set apart inside a card. */
export const PANEL = 'rounded-lg bg-un1t-surface p-3 green:rounded-[12px] sm:p-4'
/** A heading for part of a card. */
export const SUBHEAD = 'text-sm font-semibold text-un1t-text'
/** A row in a list drawn with thin lines. */
export const ROW = 'border-b border-un1t-border py-2.5 last:border-0 last:pb-0'

/** Label on the left, value on the right. */
export function Fact({ label, value }) {
  return (
    <div className="flex justify-between gap-3 text-sm">
      <span className="shrink-0 text-un1t-subtle">{label}</span>
      <span className="min-w-0 break-words text-right font-medium text-un1t-text">{value ?? '—'}</span>
    </div>
  )
}

const NOTICE = {
  rose: 'bg-tone-rose text-tone-rose-ink',
  apricot: 'bg-tone-apricot text-tone-apricot-ink',
  mint: 'bg-tone-mint text-tone-mint-ink',
  neutral: 'bg-tone-neutral text-tone-neutral-ink',
}

/** A tinted line or block: a problem, a warning or a result. */
export function Notice({ tone = 'rose', className, children, ...rest }) {
  return <div className={clsx('rounded-lg px-3 py-2 text-sm', NOTICE[tone] || NOTICE.neutral, className)} {...rest}>{children}</div>
}

/** What came back from an action: green words or red words. */
export function resultClasses(ok) {
  return ok ? 'text-sm text-tone-mint-ink' : 'text-sm text-un1t-danger'
}

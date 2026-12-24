// Dashboard report parts: a row of key figures, headed sections and lists with
// thin lines. Shared by the dashboard tabs only; `Cards.jsx` stays as it is for
// the account home. Presentational and server-component-safe.

import Link from 'next/link'
import clsx from 'clsx'
import { ChevronRight } from 'lucide-react'
import { Stat, Tag } from '@/components/ui'

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-un1t-accent'

const TINTS = {
  mint: 'bg-tone-mint text-tone-mint-ink',
  apricot: 'bg-tone-apricot text-tone-apricot-ink',
  plum: 'bg-tone-plum text-tone-plum-ink',
  rose: 'bg-tone-rose text-tone-rose-ink',
}

/** Key figures, as many across as fit. */
export function Figures({ children, className }) {
  return (
    <div className={clsx('grid gap-x-6 gap-y-6 [grid-template-columns:repeat(auto-fill,minmax(min(100%,145px),1fr))]', className)}>
      {children}
    </div>
  )
}

/**
 * One key figure, linked to its page when it has one. `value` null means it is
 * not known. A value that is a sentence ("amount not available from ...") is
 * set as the line under the label, not at figure size.
 */
export function Figure({ label, value, hint, href, tag, estimated = false, className, ...rest }) {
  const inWords = typeof value === 'string' && value.length > 14
  const shown = inWords || value == null || value === '' ? null
    : estimated ? <>{value}<span className="ml-1 text-sm font-normal text-un1t-subtle">est.</span></> : value
  const lines = inWords || hint != null || tag
    ? (
      <>
        {inWords ? <span className="block">{value}</span> : null}
        {hint != null ? <span className="block">{hint}</span> : null}
        {tag ? <Tag tone={tag.tone} className="mt-1.5">{tag.label}</Tag> : null}
      </>
    )
    : undefined
  const stat = <Stat label={href ? <span className="underline decoration-un1t-border underline-offset-4 group-hover:decoration-current">{label}</span> : label} value={shown} hint={lines} {...rest} />
  if (!href) return <div data-figure={label} className={clsx('min-w-0', className)}>{stat}</div>
  return (
    <Link data-figure={label} href={href} className={clsx('group block min-w-0 rounded-lg', FOCUS, className)}>
      {stat}
    </Link>
  )
}

/** A headed part of a page. `count` can be a number or a capped "30+". */
export function Section({ title, count, hint, action, children, className, as: Heading = 'h2', id, line = true }) {
  const showCount = count != null && count !== 0 && count !== '0'
  return (
    <section className={className} aria-labelledby={id}>
      <div className={clsx('flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 pb-2.5', line && 'border-b border-un1t-border')}>
        <Heading id={id} className="text-base font-bold leading-tight text-un1t-text green:text-lg">
          {title}
          {showCount ? <> <span className="font-normal tabular-nums text-un1t-subtle">{count}</span></> : null}
        </Heading>
        {hint != null ? <span className="text-sm text-un1t-subtle">{hint}</span> : null}
        {action}
      </div>
      {children}
    </section>
  )
}

/** A list whose rows are split by thin lines. */
export function Rows({ children, className }) {
  return <ul className={clsx('divide-y divide-un1t-border', className)}>{children}</ul>
}

/** One row: words on the left, a time, figure or buttons on the right. */
export function Row({ title, subtitle, end, href, icon, chevron = false, className }) {
  const body = (
    <>
      {icon ? <span className="shrink-0 text-un1t-subtle">{icon}</span> : null}
      <span className="min-w-0 flex-1">
        <span className="block break-words text-sm font-semibold text-un1t-text green:text-[15px]">{title}</span>
        {subtitle ? <span className="block break-words text-sm text-un1t-subtle">{subtitle}</span> : null}
      </span>
      {end != null ? <span className="shrink-0 text-sm text-un1t-subtle">{end}</span> : null}
      {chevron ? <ChevronRight className="h-4 w-4 shrink-0 text-un1t-subtle" aria-hidden="true" /> : null}
    </>
  )
  const box = clsx('flex min-h-[44px] items-center gap-3 py-2.5', className)
  return (
    <li>
      {href
        ? <Link href={href} className={clsx(box, 'rounded-md hover:bg-un1t-control/60', FOCUS)}>{body}</Link>
        : <div className={box}>{body}</div>}
    </li>
  )
}

/** A row with buttons. With `stack`, the buttons take their own full line on a phone. */
export function ActionRow({ title, subtitle, tag, actions, stack = false }) {
  return (
    <li className={clsx('flex gap-x-3 gap-y-2.5 py-2.5', stack ? 'flex-col sm:flex-row sm:items-center' : 'items-center')}>
      <div className="min-w-0 flex-1">
        <span className="block break-words text-sm font-semibold text-un1t-text green:text-[15px]">{title}</span>
        {subtitle ? <span className="block break-words text-sm text-un1t-subtle">{subtitle}</span> : null}
        {tag ? <span className="mt-1.5 block">{tag}</span> : null}
      </div>
      {actions ? (
        <div className={clsx('flex shrink-0 gap-2 max-md:[&>button]:min-h-[44px]', stack && 'max-sm:[&>button]:flex-1')}>{actions}</div>
      ) : null}
    </li>
  )
}

/** One alert: what is wrong, one line about it, and the page that fixes it. */
export function AlertTile({ href, tone = 'apricot', title, detail, ...rest }) {
  return (
    <Link href={href} className={clsx('flex min-h-[44px] items-center gap-3 rounded-xl px-4 py-3 hover:brightness-95 green:rounded-[16px]', TINTS[tone] || TINTS.apricot, FOCUS)} {...rest}>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-bold green:text-[15px]">{title}</span>
        {detail ? <span className="block text-sm">{detail}</span> : null}
      </span>
      <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
    </Link>
  )
}

/** The quiet column beside the main one. */
export function Aside({ children, className }) {
  return <aside className={clsx('space-y-7 rounded-xl bg-un1t-surface p-4 md:p-5 green:rounded-[16px]', className)}>{children}</aside>
}

/** A quiet line of words in place of rows. */
export function Quiet({ children, className }) {
  return <p className={clsx('py-3 text-sm text-un1t-subtle', className)}>{children}</p>
}

/** A coloured line that needs reading: something late, missing or wrong. */
export function Notice({ tone = 'apricot', children, className, ...rest }) {
  return <p className={clsx('rounded-xl px-4 py-3 text-sm', TINTS[tone] || TINTS.apricot, className)} {...rest}>{children}</p>
}

/** A bar per step of a funnel, with its count, its share and any note under it. */
export function StepBar({ label, figure, percent, flagged = false }) {
  return (
    <>
      <div className="mb-1.5 flex items-center justify-between gap-3 text-sm">
        <span className="text-un1t-text">{label}</span>
        <span className="tabular-nums text-un1t-subtle">{figure}</span>
      </div>
      <div className="h-2.5 overflow-hidden rounded-full bg-un1t-control">
        <div className={clsx('h-full rounded-full', flagged ? 'bg-tone-apricot-ink' : 'bg-un1t-accent')} style={{ width: `${percent}%` }} />
      </div>
    </>
  )
}

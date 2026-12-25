// Small parts the import screens share.
import { Button, Tag } from '@/components/ui'
import { ON_CARD } from '@/components/staff-form/parts'

export const ACTIONS = 'flex flex-wrap items-center gap-2 max-md:[&>button]:min-h-[44px]'
export const HEADING = 'text-base font-semibold text-un1t-text green:text-lg green:font-bold'
export const FILE_INPUT =
  'block w-full text-sm text-un1t-subtle file:mr-3 file:min-h-[44px] file:cursor-pointer file:rounded-lg file:border file:border-solid ' +
  'file:border-un1t-border file:bg-un1t-control file:px-4 file:text-sm file:font-semibold file:text-un1t-text hover:file:bg-un1t-control-hover md:file:min-h-[38px]'

/** The button for a second choice on a grey card. */
export function CardButton({ className = '', ...rest }) {
  return <Button variant="secondary" className={`${ON_CARD} ${className}`} {...rest} />
}

// What the sync did with one member, and how each reads.
export const ACTION_TAG = {
  create: { label: 'Create', tone: 'mint' },
  update: { label: 'Update', tone: 'plum' },
  leave: { label: 'Leave', tone: 'neutral' },
  ambiguous: { label: 'Ambiguous', tone: 'apricot' },
  invalid: { label: 'Invalid', tone: 'rose' },
  error: { label: 'Error', tone: 'rose' },
}

export function ActionTag({ action, count }) {
  const tag = ACTION_TAG[action] || { label: action, tone: 'neutral' }
  return <Tag tone={tag.tone}>{tag.label}{count == null ? '' : <span className="tabular-nums">{count}</span>}</Tag>
}

/** A closed list of rows or raw detail under a result. */
export function More({ title, open, children }) {
  return (
    <details className="border-t border-un1t-border pt-3 text-sm text-un1t-subtle" open={open}>
      <summary className="cursor-pointer py-1 font-medium text-un1t-text max-md:min-h-[44px] max-md:py-3">{title}</summary>
      <div className="mt-2 max-h-64 overflow-auto">{children}</div>
    </details>
  )
}

export function RawRows({ rows }) {
  return <pre className="whitespace-pre-wrap break-words text-xs">{JSON.stringify(rows, null, 2)}</pre>
}

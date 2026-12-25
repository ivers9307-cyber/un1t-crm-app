// Small parts the host cards share.
import { Check, Copy } from 'lucide-react'
import { Button } from '@/components/ui'
import { INPUT } from '@/components/field-classes'
import { ON_CARD } from '@/components/staff-form/parts'

export const FULL = `${INPUT} w-full`
export const ACTIONS = 'flex flex-wrap items-center gap-2 max-md:[&>button]:min-h-[44px]'

/** What just worked. */
export function Done({ children }) {
  return <p role="status" className="text-sm font-medium text-tone-mint-ink">{children}</p>
}

/** A line under a field or a button. */
export function Note({ children }) {
  return <p className="max-w-prose break-words text-sm text-un1t-subtle">{children}</p>
}

/** The button for a second choice on a grey card. */
export function CardButton({ className = '', ...rest }) {
  return <Button variant="secondary" className={`${ON_CARD} ${className}`} {...rest} />
}

// One DNS value with a copy button: these are pasted into the un1tdublin.com
// zone, so an exact copy matters more than pretty rendering.
export function CopyValue({ label, value, copiedKey, onCopy }) {
  const copied = copiedKey === value
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
      <span className="w-12 shrink-0 text-sm text-un1t-subtle">{label}</span>
      <code className="min-w-0 flex-[1_1_200px] break-all text-sm text-un1t-text">{value}</code>
      <CardButton type="button" size="sm" icon={copied ? Check : Copy} onClick={() => onCopy(value)} className="shrink-0">
        {copied ? 'Copied' : 'Copy'}
      </CardButton>
    </div>
  )
}

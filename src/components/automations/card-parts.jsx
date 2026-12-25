// What the quick automation cards share: the card, its heading with the on/off
// switch, the weekly slots that are left out, and the refresh link.
import { X } from 'lucide-react'
import { TEXT_LINK } from '@/components/field-classes'
import { OnOffSwitch } from './on-off'

export const CARD = 'rounded-xl border border-un1t-border bg-un1t-bg p-4 green:rounded-[16px] sm:p-5'
export const CARD_TITLE = 'text-base font-semibold text-un1t-text'

export function CardHead({ title, description, on, onToggle, disabled, reason }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0 space-y-1">
        <h2 className={CARD_TITLE}>{title}</h2>
        <p className="max-w-prose text-sm text-un1t-subtle">{description}</p>
      </div>
      <OnOffSwitch on={on} onToggle={onToggle} disabled={disabled} title={reason || (on ? 'Turn off' : 'Turn on')} />
    </div>
  )
}

export function GroupHead({ title, onRefresh, refreshing }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <h3 className="text-sm font-semibold text-un1t-text green:text-[15px]">{title}</h3>
      {onRefresh && (
        <button type="button" onClick={onRefresh} className={`${TEXT_LINK} min-h-[44px] text-sm md:min-h-0`}>
          {refreshing ? 'Refreshing…' : 'Refresh'}
        </button>
      )}
    </div>
  )
}

/** Weekly slots left out of the automation. Pressing one puts it back. */
export function ExcludedSlots({ slots, onToggle }) {
  if (slots.length === 0) return null
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-sm text-un1t-subtle">Left out:</span>
      {slots.map((s) => (
        <button key={s} type="button" onClick={() => onToggle(s)}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full bg-tone-apricot px-3 text-sm text-tone-apricot-ink md:min-h-[34px]">
          {s} <X size={14} aria-hidden="true" />
        </button>
      ))}
    </div>
  )
}


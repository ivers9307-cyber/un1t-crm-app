// Small shared pieces of the plugs and music screens.
import { AlertCircle } from 'lucide-react'
import { INPUT } from '@/components/field-classes'

/** A small button that is a full 44px target on a phone. */
export const TOUCH = 'max-md:h-11'

/** One settings group inside a card, under a thin line. */
export const GROUP = 'border-t border-un1t-border pt-4'

export const GROUP_TITLE = 'text-sm font-semibold text-un1t-text green:text-[15px]'

export const TICK = 'h-5 w-5 shrink-0 accent-un1t-accent'

/** A text control one size down, for a control that sits in a row of buttons. */
export const ROW_INPUT = `${INPUT} py-1.5`

const TONES = {
  ok: 'text-tone-mint-ink',
  warn: 'text-tone-apricot-ink',
  error: 'text-tone-rose-ink',
  quiet: 'text-un1t-subtle',
}

/** One line saying what an action did, or what is wrong. */
export function ResultLine({ tone = 'ok', className = '', children, ...rest }) {
  return (
    <p className={`flex items-start gap-1.5 text-sm ${TONES[tone] || TONES.ok} ${className}`} {...rest}>
      {(tone === 'error' || tone === 'warn') && <AlertCircle size={15} className="mt-[3px] shrink-0" aria-hidden="true" />}
      <span className="min-w-0 break-words">{children}</span>
    </p>
  )
}

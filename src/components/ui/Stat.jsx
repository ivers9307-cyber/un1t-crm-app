// LOOK.1: Stat, one key figure with its words underneath.
//
// A figure we could not get shows as a dash that is read out as "Not known",
// never as zero. Presentational only: RSC-compatible, no directive.
import clsx from 'clsx'
import { ArrowDown, ArrowRight, ArrowUp } from 'lucide-react'
import { isUnknownStat, TREND_TONES } from './styles.js'

const ARROWS = { up: ArrowUp, down: ArrowDown, flat: ArrowRight }

/**
 * @param {object} props
 * @param {React.ReactNode} props.label
 * @param {React.ReactNode} props.value   already formatted; null or '' means not known
 * @param {React.ReactNode} [props.hint]  a second quiet line
 * @param {{direction?:'up'|'down'|'flat', label:React.ReactNode, tone?:'good'|'bad'|'neutral'}} [props.trend]
 *   the label says the change in words ("6 more than last month"). Tone is
 *   separate from direction because up is not always good.
 * @param {boolean} [props.danger]        the figure itself is a problem (money owed)
 */
export default function Stat({ label, value, hint, trend, danger = false, className, ...rest }) {
  const Arrow = trend ? ARROWS[trend.direction] : null
  return (
    <div className={clsx('min-w-0', className)} {...rest}>
      <div className={clsx('text-[30px] font-bold leading-[1.1] tabular-nums', danger ? 'text-un1t-danger' : 'text-un1t-text')}>
        {isUnknownStat(value) ? (
          <>
            <span aria-hidden="true">–</span>
            <span className="sr-only">Not known</span>
          </>
        ) : value}
      </div>
      <div className="text-sm text-un1t-subtle green:text-[15px]">{label}</div>
      {trend?.label != null && (
        <div className={clsx('mt-0.5 flex items-center gap-1 text-sm', TREND_TONES[trend.tone] || TREND_TONES.neutral)}>
          {Arrow && <Arrow className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
          {trend.label}
        </div>
      )}
      {hint != null && <div className="mt-0.5 text-sm text-un1t-subtle">{hint}</div>}
    </div>
  )
}

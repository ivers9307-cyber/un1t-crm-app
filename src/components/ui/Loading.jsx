// UI-FOUND.3 — Loading primitive.
//
// Standard spinner + label. Two layouts: a centred block (default, for
// a panel/list that's fetching) and `inline` (spinner + label on one
// row, e.g. inside a button or a status line). Replaces the ad-hoc
// "Loading…" text + bespoke animate-spin blocks across the modules.
// Presentational only — RSC-compatible, no directive.
//
// In the green look the block layout is drawn as placeholder rows instead of a
// spinner. The label stays in the page for screen readers.
import { Loader2 } from 'lucide-react'
import clsx from 'clsx'
import { loadingClasses, spinnerSizeClass } from './styles.js'

const PLACEHOLDER_ROWS = [['w-[46%]', 'w-[70%]'], ['w-[58%]', 'w-[52%]'], ['w-[38%]', 'w-[64%]']]

/**
 * @param {object} props
 * @param {React.ReactNode} [props.label]   text beside/below the spinner ('' / null hides it)
 * @param {'sm'|'md'|'lg'} [props.size]      spinner size
 * @param {boolean} [props.inline]           horizontal layout instead of centred block
 */
export default function Loading({ label = 'Loading…', size = 'md', inline = false, className, ...rest }) {
  return (
    <div className={loadingClasses({ inline, className })} role="status" aria-live="polite" {...rest}>
      <Loader2 className={clsx(spinnerSizeClass(size), 'animate-spin', inline ? 'green:motion-reduce:animate-none' : 'green:hidden')} aria-hidden="true" />
      {label != null && label !== '' && <span className={clsx('text-sm', !inline && 'green:sr-only')}>{label}</span>}
      {!inline && (
        <div className="hidden green:block" aria-hidden="true">
          {PLACEHOLDER_ROWS.map(([top, bottom]) => (
            <div key={top} className="flex items-center gap-4 border-b border-un1t-border py-[13px]">
              <div className="flex flex-1 flex-col gap-2">
                <div className={clsx('h-3.5 rounded-[7px] bg-un1t-control-hover', top)} />
                <div className={clsx('h-[11px] rounded-[7px] bg-un1t-control-hover', bottom)} />
              </div>
              <div className="h-9 w-20 rounded-[10px] bg-un1t-control" />
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

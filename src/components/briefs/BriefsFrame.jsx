// The /briefs layout: dates on the left, the open brief on the right, each
// scrolling on its own. On a phone one at a time: the dates, or the brief with
// a way back to them. Presentational only.
import Link from 'next/link'
import clsx from 'clsx'
import { ArrowLeft } from 'lucide-react'
import BriefDates from './BriefDates'

/**
 * @param {object} props
 * @param {Array<object>|null} props.briefs   as BriefDates
 * @param {string} [props.currentId]          the open brief; none on /briefs
 * @param {React.ReactNode} props.children    the right side
 */
export default function BriefsFrame({ briefs, currentId, children }) {
  return (
    <div className="md:flex md:h-full">
      <section className={clsx('px-1 py-5 md:block md:w-[300px] md:shrink-0 md:overflow-y-auto md:border-r md:border-un1t-border md:bg-un1t-surface md:px-4 green:md:border-r-0 xl:w-[340px]', currentId && 'hidden')}>
        <h1 className="mx-3 text-2xl font-bold text-un1t-text green:text-[26px] green:md:text-[28px]">Briefs</h1>
        <p className="mx-3 mb-4 mt-0.5 text-sm text-un1t-subtle">What this studio&apos;s agents prepared, newest first.</p>
        <BriefDates briefs={briefs} currentId={currentId} />
      </section>
      <div className={clsx('min-w-0 flex-1 px-4 py-5 md:block md:overflow-y-auto md:px-10 md:py-9 xl:px-14', !currentId && 'hidden')}>
        {currentId && (
          <Link href="/briefs" className="mb-3 inline-flex min-h-[44px] items-center gap-1.5 text-sm font-semibold text-un1t-subtle hover:text-un1t-text md:hidden">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            All briefs
          </Link>
        )}
        <div className="max-w-[720px]">{children}</div>
      </div>
    </div>
  )
}

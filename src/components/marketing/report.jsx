// The report layout List health is drawn in: a heading, a line of help, then
// figures or a table. No box round a section; thin lines divide the rows. A
// table wider than a phone scrolls inside its own strip, never the page.
import NoteStrip from '@/components/NoteStrip'

export function ReportSection({ title, hint, children }) {
  return (
    <section className="min-w-0 border-t border-un1t-border pt-6">
      <h2 className="text-lg font-bold text-un1t-text">{title}</h2>
      {hint && <p className="mt-1 max-w-3xl text-sm text-un1t-subtle">{hint}</p>}
      <div className="mt-4">{children}</div>
    </section>
  )
}

export function ReportTable({ caption, wide = false, children }) {
  return (
    <div className="-mx-4 overflow-x-auto px-4 md:mx-0 md:px-0">
      <table className={`w-full border-collapse text-sm tabular-nums green:text-[15px] ${wide ? 'min-w-[680px]' : ''}`}>
        {caption && <caption className="sr-only">{caption}</caption>}
        {children}
      </table>
    </div>
  )
}

export const HEAD_ROW = 'border-y border-un1t-border text-left text-un1t-subtle'
export const ROW = 'border-b border-un1t-border align-top'
export const FOOT_ROW = 'border-b-2 border-un1t-border align-top font-semibold'
/** The first column: a month or a type. */
export const TH_LEAD = 'py-2.5 pr-3 font-medium'
export const LEAD = 'whitespace-nowrap py-2.5 pr-3 text-left font-normal text-un1t-text'
export const TH = 'px-3 py-2.5 text-right font-medium'
export const TD = 'px-3 py-2.5 text-right text-un1t-text'
/** The smaller line under a figure. */
export const SUB = 'block text-xs font-normal text-un1t-subtle'
/** The small print under a table. */
export const SMALL_PRINT = 'mt-4 max-w-3xl space-y-2 text-xs leading-relaxed text-un1t-subtle'

/** Figures that could not be read. Never drawn as 0 or as "nothing recorded". */
export function NotLoaded({ children }) {
  return <NoteStrip>{children} Reload the page to try again.</NoteStrip>
}

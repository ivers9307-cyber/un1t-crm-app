// What My account is built from: one titled group per thing you can set, the
// small title above a control, and the words under a save button.
import { HEADING, SMALL } from '@/components/admin/parts'
import { ON_CARD } from '@/components/staff-form/parts'
import { Tag } from '@/components/ui'

export { HEADING, SMALL, ON_CARD }
export const HINT = 'text-sm text-un1t-subtle'
export const LABEL = 'text-sm font-medium text-un1t-text green:text-[15px]'
/** A picture of what goes out, set apart from the boxes you type in. */
export const PREVIEW = 'rounded-lg border border-dashed border-un1t-border bg-un1t-bg px-3 py-2'

export function Panel({ id, title, hint, children }) {
  return (
    <section id={id} className="scroll-mt-20 rounded-xl border border-un1t-border bg-un1t-surface p-4 green:rounded-[16px] green:border-0 sm:p-5">
      <h2 className={HEADING}>{title}</h2>
      {hint && <p className={`mt-1 max-w-prose ${HINT}`}>{hint}</p>}
      <div className="mt-4 space-y-4">{children}</div>
    </section>
  )
}

/** "Saved" beside a button. Problems go in a NoteStrip above it. */
export function SavedTag({ show, children = 'Saved' }) {
  return <span role="status">{show && <Tag tone="mint">{children}</Tag>}</span>
}

// What the incentive plan screens are built from.
import { HEADING } from '@/components/admin/parts'

export const FIELD_LABEL = 'mb-1 block text-sm font-medium text-un1t-text green:mb-1.5 green:text-[15px] green:font-semibold'
/** A tick or a choice with its words: a full finger tall on a phone. */
export const CHOICE = 'flex items-center gap-2.5 text-sm text-un1t-text max-md:min-h-[44px] md:min-h-[32px] green:text-[15px]'
export const TICK = 'h-5 w-5 shrink-0 accent-un1t-accent'
export const NAME_LINK = 'font-semibold text-un1t-text underline decoration-un1t-muted/60 underline-offset-4 hover:decoration-un1t-accent'

/** A heading, a quiet note beside it and what it is about, with no box. */
export function PlanSection({ id, title, note, as: Heading = 'h3', children }) {
  return (
    <section aria-labelledby={id}>
      <Heading id={id} className={`mb-3 ${HEADING}`}>
        {title}
        {note && <span className="ml-2 text-sm font-normal text-un1t-subtle">{note}</span>}
      </Heading>
      {children}
    </section>
  )
}

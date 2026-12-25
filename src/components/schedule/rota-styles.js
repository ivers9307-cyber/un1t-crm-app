// Classes the rota's parts share.
export const FOCUS =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-un1t-accent'

/** A finger-sized button on a phone, whatever size it is on a desk. */
export const TOUCH = 'max-md:min-h-[44px]'

/** A square icon button in a row of them. */
export const ROW_ICON = 'max-md:!h-11 max-md:!w-11'

/** A pick-one choice drawn as a full-width row (copy which way, add to which shift). */
export const CHOICE =
  'w-full min-h-[44px] rounded-xl border border-un1t-border bg-un1t-bg px-3 py-2.5 text-left transition-colors ' +
  `hover:border-un1t-accent disabled:opacity-60 disabled:hover:border-un1t-border ${FOCUS}`

/** One side of a two or three way switch. */
export const SWITCH = 'inline-flex shrink-0 rounded-lg bg-un1t-border/70 p-0.5 text-sm'
export const switchButton = (on) =>
  `inline-flex min-h-[32px] items-center gap-1.5 whitespace-nowrap rounded-md px-3 transition-colors disabled:opacity-50 max-md:min-h-[40px] ${FOCUS} ` +
  (on
    ? 'bg-un1t-bg font-semibold text-un1t-text shadow-sm'
    : 'text-un1t-subtle hover:text-un1t-text')

/** An absence that is not leave: dashed and hatched, so it never reads as a shift. */
export const HATCHED =
  'border border-dashed border-un1t-subtle bg-[repeating-linear-gradient(135deg,transparent_0_5px,rgb(var(--un1t-subtle)/0.12)_5px_10px)] text-un1t-text'

/** The rota's one block: person, time and class on a soft fill. */
export const BLOCK = 'rounded-lg border border-transparent bg-un1t-surface green:bg-un1t-control'

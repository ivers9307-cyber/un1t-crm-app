// Shared classes for the Sales and Bookings screens: a text control, a small
// filter chip and a link that looks like a link. Width is left to the caller.

export const INPUT =
  'min-w-0 rounded-lg border border-un1t-border bg-un1t-bg px-3 py-2 text-sm text-un1t-text placeholder:text-un1t-muted ' +
  'focus:outline-none focus-visible:border-un1t-accent focus-visible:ring-2 focus-visible:ring-un1t-accent/25 ' +
  'disabled:cursor-not-allowed disabled:bg-un1t-control disabled:text-un1t-disabled-text ' +
  'max-md:min-h-[44px] max-md:text-base green:min-h-[44px] green:rounded-[10px] green:border-un1t-muted/70 green:text-[15px]'

export const TEXT_LINK = 'font-medium text-un1t-accent underline decoration-un1t-muted/60 underline-offset-4 hover:decoration-un1t-accent'

/** A filter chip: a link or a button that is on or off. */
export function chipClasses(active = false) {
  return (
    'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-sm transition-colors ' +
    'min-h-[44px] md:min-h-[34px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-un1t-accent ' +
    (active
      ? 'border-un1t-accent bg-un1t-accent font-semibold text-white green:bg-un1t-selected green:text-un1t-text'
      : 'border-un1t-border bg-un1t-bg text-un1t-subtle hover:border-un1t-muted hover:text-un1t-text')
  )
}

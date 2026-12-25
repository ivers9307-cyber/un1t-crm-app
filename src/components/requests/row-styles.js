// Shared by the pages where each row carries its own decision: Time off, Swaps
// and Roster approvals. Words on the left, buttons on the right; on a phone the
// buttons go under the words and share the width.

export const LIST = 'divide-y divide-un1t-border border-y border-un1t-border'
export const ROW = 'flex flex-wrap items-start gap-x-8 gap-y-3 py-4'
export const ROW_WORDS = 'min-w-0 flex-[1_1_300px] space-y-1.5'
export const ROW_ACTIONS =
  'flex flex-wrap items-center gap-2 max-md:w-full max-md:[&>button]:min-h-[44px] max-md:[&>button]:flex-auto ' +
  'md:max-w-lg md:justify-end'
/** The row someone followed a link to. */
export const ROW_FOCUSED = 'rounded-lg bg-un1t-selected px-3 ring-2 ring-un1t-accent'

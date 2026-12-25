// The class strings every part of the customer agent screens shares.
import { FULL, HINT } from '@/components/staff-form/parts'

export { FULL, HINT }
/** The panel a group of settings sits in, and its heading. */
export const CARD = 'rounded-xl border border-un1t-border bg-un1t-surface p-4 green:rounded-[16px] green:border-0 sm:p-5'
export const CARD_TITLE = 'text-base font-semibold text-un1t-text green:text-lg green:font-bold'
export const FIELD_LABEL = 'block text-sm font-medium text-un1t-text green:text-[15px] green:font-semibold'
/** A plain fieldset: it only switches its inputs off for someone who may just look. */
export const PLAIN_SET = 'm-0 min-w-0 border-0 p-0'
/** Buttons on a card that open or close something: quiet, a finger tall on a phone. */
export const QUIET_BUTTON =
  'inline-flex min-h-[44px] items-center rounded-lg text-left text-sm text-un1t-subtle underline underline-offset-4 hover:text-un1t-text ' +
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-un1t-accent md:min-h-[32px]'
/** Said when a save got no answer: every save here sends the whole value, so pressing again is safe. */
export const NOT_KNOWN = 'No answer came back, so it is not known whether this was saved. Your changes are still here: press Save again.'

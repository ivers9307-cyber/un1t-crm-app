// The one window every TV editor opens in: register, push and template. A click
// beside a half-made template does nothing (`keepOpen`); Cancel and the corner
// button close it.
import { Modal } from '@/components/ui'

export default function EditorFrame({ keepOpen = false, wide = false, ...rest }) {
  return <Modal open size={wide ? 'xl' : 'md'} dismissOnBackdrop={!keepOpen} {...rest} />
}

/** The image on the left (it stays in view), its settings on the right; one column on a phone. */
export const EDITOR_COLUMNS = 'grid gap-5 lg:grid-cols-[minmax(0,1fr)_300px]'

/** One zone's settings. */
export const ZONE_PANEL = 'space-y-4 border-t border-un1t-border pt-4 first:border-t-0 first:pt-0'

/** The colour picker, which draws itself. */
export const COLOUR_INPUT = 'h-11 w-full cursor-pointer rounded-lg border border-un1t-border bg-un1t-bg p-1'

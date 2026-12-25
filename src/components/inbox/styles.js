// Class names the chat screens share, so WhatsApp and Instagram cannot drift apart.

// A filter over the queue: one line that scrolls sideways on a phone.
export const pillClasses = (active) => `inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-sm transition-colors md:min-h-[32px] ${
  active ? 'border-un1t-accent bg-un1t-selected font-semibold text-un1t-text' : 'border-un1t-border text-un1t-subtle hover:text-un1t-text'
}`

// A row in a list of chats.
export const rowClasses = (selected) => `relative rounded-xl transition-colors ${
  selected ? 'bg-un1t-bg shadow-[inset_0_0_0_1px_rgb(var(--un1t-border))] green:bg-un1t-control-hover green:shadow-none' : 'hover:bg-un1t-border/40'
}`

// How many messages are unread.
export const UNREAD = 'inline-flex min-w-[20px] items-center justify-center rounded-full bg-un1t-accent px-1.5 text-xs font-semibold leading-5 text-white tabular-nums'

export const MENU = 'min-w-[220px] rounded-xl border border-un1t-border bg-un1t-bg p-1 shadow-lg'
export const MENU_ITEM = 'flex min-h-[44px] w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm text-un1t-text transition-colors hover:bg-un1t-surface disabled:cursor-not-allowed disabled:text-un1t-disabled-text disabled:hover:bg-transparent md:min-h-[36px]'

export const INPUT = 'w-full rounded-lg border border-un1t-border bg-un1t-bg px-3 py-2 text-base text-un1t-text placeholder:text-un1t-muted focus:border-un1t-accent focus:outline-none max-md:min-h-[44px] md:text-sm'

// What opens from a header button. On a phone it is a sheet above the bottom
// bar, so it can never run off the screen or be cut short.
export const POPOVER = 'absolute right-0 top-full z-20 mt-2 max-md:fixed max-md:inset-x-3 max-md:bottom-[calc(var(--phone-bar,0px)+0.75rem)] max-md:top-auto max-md:z-40 max-md:!w-auto max-md:max-h-[70vh] max-md:overflow-y-auto'

// A small button that is a full touch target on a phone.
export const TOUCH = 'max-md:min-h-[44px]'
export const ICON_BUTTON = 'max-md:h-11 max-md:w-11'

// The message bubbles: the customer, a person here, and Mia.
export const bubbleClasses = (from) => `max-w-[85%] rounded-2xl px-4 py-2.5 md:max-w-[70%] ${
  from === 'mia' ? 'bg-mia/10' : from === 'staff' ? 'bg-un1t-border/70 green:bg-tone-mint' : 'bg-un1t-surface'
}`
// The line under a bubble: who sent it, when, and what became of it.
export const BUBBLE_META = 'mt-1 flex flex-wrap items-center justify-end gap-x-1.5 gap-y-1 text-xs text-un1t-subtle'

// AssignControl is shared with Mail, so its size here is set from outside it.
export const ASSIGN = '[&_select]:h-8 [&_select]:rounded-lg [&_select]:px-2 [&_select]:text-sm green:[&_select]:h-9 max-md:[&_select]:h-11 green:max-md:[&_select]:h-11 [&_p]:text-xs'

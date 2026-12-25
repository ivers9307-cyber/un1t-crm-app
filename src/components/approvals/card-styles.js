// The few class strings every approvals row shares.

/** A text link inside a row. */
export const CARD_LINK =
  'inline-flex items-center text-un1t-subtle underline underline-offset-4 hover:text-un1t-text max-md:min-h-[44px]'

/** A text, date or select control. 16px on a phone, so iOS does not zoom in. */
export const CARD_INPUT =
  'min-h-[44px] rounded-lg border border-un1t-border bg-un1t-bg px-3 text-base text-un1t-text ' +
  'placeholder:text-un1t-subtle green:rounded-[10px] green:border-un1t-muted md:min-h-[38px] md:text-sm'

/** The panel a button opens in place (decline, clear, confirm). */
export const CARD_PANEL = 'w-full space-y-2.5 md:w-80'

const NOTE = 'rounded-lg px-3 py-2 text-sm '
/** A tinted line: what happened, or what to check first. */
export const CARD_NOTE = {
  ok: `${NOTE}bg-tone-mint text-tone-mint-ink`,
  bad: `${NOTE}bg-tone-rose text-tone-rose-ink`,
  warn: `${NOTE}bg-tone-apricot text-tone-apricot-ink`,
  neutral: `${NOTE}bg-tone-neutral text-tone-neutral-ink`,
}

/** The buttons inside a CARD_PANEL: side by side, sharing the width on a phone. */
export const PANEL_BUTTONS =
  'flex flex-wrap gap-2 max-md:[&>button]:min-h-[44px] max-md:[&>button]:flex-1 md:justify-end'

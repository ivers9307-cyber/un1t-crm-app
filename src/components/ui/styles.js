// UI-FOUND.2 — pure styling/logic helpers for the components/ui primitives.
//
// Why a separate .js module: the codebase's test environment is Node
// (no DOM, no testing-library — see vitest.config.js), and every test
// here is a fast pure-function test. We keep all branch-y logic
// (variant→class maps, aria wiring, table state resolution) in this
// module so it's unit-testable, and leave the .jsx components as thin
// presentational shells that call these helpers. This mirrors the
// existing pattern in the repo (logic in lib/*.js with tests; IO/JSX
// untested by unit). Tested in styles.test.js.

import clsx from 'clsx'

// LOOK.1: the CRM has two looks. Plain classes are the classic look; a
// `green:` class applies only inside [data-look="green"] and wins over the
// plain one. Adding to the green look must never change a plain class. Below
// `md` counts as a phone, the same breakpoint the staff shell uses.

// The drawn keyboard outline: 3px, dark, clear of the control.
const GREEN_FOCUS =
  'green:focus-visible:ring-0 green:focus-visible:outline green:focus-visible:outline-[3px] ' +
  'green:focus-visible:outline-offset-2 green:focus-visible:outline-un1t-text'

// ─── Button ──────────────────────────────────────────────────────────
export const BUTTON_VARIANTS = Object.freeze({
  primary: 'bg-un1t-accent text-white hover:bg-un1t-text green:hover:bg-un1t-accent-hover',
  secondary:
    'bg-un1t-surface text-un1t-text border border-un1t-border hover:bg-un1t-border/60 ' +
    'green:border-0 green:bg-un1t-control green:hover:bg-un1t-control-hover',
  ghost: 'bg-transparent text-un1t-subtle hover:bg-un1t-surface green:hover:bg-un1t-control',
  danger:
    'bg-stage-lost text-white hover:opacity-90 ' +
    'green:bg-un1t-danger green:hover:bg-un1t-danger-hover green:hover:opacity-100',
})

export const BUTTON_SIZES = Object.freeze({
  sm: 'h-8 px-3 text-sm green:h-11 green:md:h-9',
  md: 'h-10 px-4 text-sm green:h-auto green:min-h-[44px] green:px-[18px] green:text-[15px]',
  lg: 'h-11 px-5 text-base green:h-auto green:min-h-[50px]',
  // Square footprint for icon-only buttons (the most common button
  // shape in this app — row actions, toolbars). Use with `icon` and no
  // children; pair with variant="ghost" for the typical row-action look.
  icon: 'h-8 w-8 p-0 green:h-11 green:w-11 green:md:h-9 green:md:w-9',
})

const BUTTON_BASE =
  'inline-flex items-center justify-center gap-2 rounded-lg font-medium ' +
  'transition-colors focus-visible:outline-none focus-visible:ring-2 ' +
  'focus-visible:ring-un1t-accent disabled:opacity-50 disabled:pointer-events-none ' +
  'green:gap-[9px] green:rounded-[10px] green:font-semibold green:disabled:opacity-100 ' +
  GREEN_FOCUS

const BUTTON_UNAVAILABLE =
  'green:disabled:text-un1t-disabled-text green:aria-disabled:text-un1t-disabled-text'
const BUTTON_UNAVAILABLE_FILL =
  'green:disabled:bg-un1t-control green:aria-disabled:bg-un1t-control'

/**
 * Resolve the className for a Button. Unknown variant/size fall back to
 * the defaults rather than producing `undefined` in the class string.
 * @param {{variant?:string,size?:string,loading?:boolean,className?:string}} [opts]
 * @returns {string}
 */
export function buttonClasses({ variant = 'primary', size = 'md', loading = false, className } = {}) {
  return clsx(
    BUTTON_BASE,
    BUTTON_VARIANTS[variant] || BUTTON_VARIANTS.primary,
    BUTTON_SIZES[size] || BUTTON_SIZES.md,
    // A text button is green; a bare icon (close, row actions) stays dark.
    variant === 'ghost' && (size === 'icon' ? 'green:text-un1t-text' : 'green:text-un1t-accent'),
    // A busy button is disabled too, but it keeps its colour in the green look.
    !loading && BUTTON_UNAVAILABLE,
    !loading && variant !== 'ghost' && BUTTON_UNAVAILABLE_FILL,
    className,
  )
}

// ─── Card ────────────────────────────────────────────────────────────
export const CARD_PADDING = Object.freeze({
  none: '',
  sm: 'p-3',
  md: 'p-4',
  lg: 'p-6',
})

const CARD_BASE = 'rounded-xl border border-un1t-border bg-white green:rounded-[16px]'

/**
 * @param {{padding?:string,className?:string}} [opts]
 * @returns {string}
 */
export function cardClasses({ padding = 'md', className } = {}) {
  const pad = CARD_PADDING[padding] ?? CARD_PADDING.md
  return clsx(CARD_BASE, pad, className)
}

// ─── Modal ───────────────────────────────────────────────────────────
export const MODAL_SIZES = Object.freeze({
  sm: 'max-w-sm',
  md: 'max-w-lg',
  lg: 'max-w-2xl',
  xl: 'max-w-4xl',
})

/**
 * @param {{size?:string,className?:string}} [opts]
 * @returns {string}
 */
export function modalPanelClasses({ size = 'md', className } = {}) {
  return clsx(
    // flex column capped at the viewport so a tall modal scrolls its body
    // internally (header + footer stay pinned) instead of overflowing the screen.
    'w-full rounded-xl bg-white shadow-xl border border-un1t-border flex flex-col max-h-[calc(100vh-2rem)]',
    'green:rounded-[16px] green:border-0 green:shadow-[0_20px_50px_rgb(var(--un1t-menu)/0.3)]',
    // Green look on a phone: a full-width sheet at the bottom of the screen.
    'green:max-md:max-w-none green:max-md:rounded-b-none green:max-md:rounded-t-[22px]',
    'green:max-md:max-h-[calc(100dvh-2rem)] green:max-md:pb-[env(safe-area-inset-bottom)]',
    MODAL_SIZES[size] || MODAL_SIZES.md,
    className,
  )
}

export const MODAL_OVERLAY =
  // !m-0: a page's space-y-* would push the backdrop down and leave a strip uncovered.
  'fixed inset-0 !m-0 z-50 flex items-center justify-center bg-black/40 p-4 ' +
  'green:bg-un1t-menu/50 green:max-md:items-end green:max-md:p-0'

// Drawn on a phone as full-width buttons with the main one on top; callers
// put the main button last, hence the reverse.
export const MODAL_FOOTER =
  'flex items-center justify-end gap-2 border-t border-un1t-border px-5 py-3 shrink-0 max-md:[&>button]:min-h-[44px] ' +
  'green:gap-2.5 green:border-t-0 green:px-6 green:pb-6 green:pt-0 green:max-md:flex-col-reverse ' +
  'green:max-md:items-stretch green:max-md:gap-2 green:max-md:px-4 green:max-md:[&>button]:min-h-[50px]'

// Shared by Modal and SidePanel so their headers cannot drift apart.
export const DIALOG_TITLE =
  'text-sm font-semibold text-un1t-text green:min-w-0 green:flex-1 green:text-[22px] green:font-bold green:leading-tight'

export const DIALOG_CLOSE =
  'grid place-items-center rounded-md p-1 max-md:h-11 max-md:w-11 text-un1t-subtle hover:bg-un1t-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-un1t-accent ' +
  'green:grid green:h-11 green:w-11 green:shrink-0 green:place-items-center green:rounded-[10px] green:p-0 ' +
  'green:bg-un1t-control green:text-un1t-text green:hover:bg-un1t-control-hover ' +
  GREEN_FOCUS

// ─── SidePanel ───────────────────────────────────────────────────────
export const SIDE_PANEL_SIZES = Object.freeze({
  sm: 'md:max-w-sm',
  md: 'md:max-w-md',
  lg: 'md:max-w-xl',
})

export const SIDE_PANEL_OVERLAY =
  'fixed inset-0 !m-0 z-50 flex items-end bg-black/40 green:bg-un1t-menu/50 md:items-stretch md:justify-end'

/**
 * Bottom sheet on a phone, full-height panel on the right from `md` up.
 * The slide lives only in @starting-style, so an open panel has no transform:
 * a transform would trap the position:fixed overlay of a dialog opened inside
 * it. Browsers without @starting-style show the panel at once.
 * @param {{size?:string,className?:string}} [opts]
 * @returns {string}
 */
export function sidePanelClasses({ size = 'md', className } = {}) {
  return clsx(
    'flex w-full flex-col bg-un1t-bg shadow-xl outline-none',
    'max-h-[calc(100dvh-2rem)] rounded-t-[22px] pb-[env(safe-area-inset-bottom)]',
    'md:h-full md:max-h-none md:rounded-none md:pb-0',
    'transition-transform duration-200 ease-out motion-reduce:transition-none',
    'max-md:[@starting-style]:translate-y-full md:[@starting-style]:translate-x-full',
    SIDE_PANEL_SIZES[size] || SIDE_PANEL_SIZES.md,
    className,
  )
}

// ─── Field ───────────────────────────────────────────────────────────
// Green look only: a control that is a direct child of Field gets the drawn
// shape without every form being edited. Direct children only, because a
// control inside its own wrapper usually leaves room for an icon.
export const FIELD_CONTROL = [
  'green:[&>:is(input,select,textarea):not([type=checkbox],[type=radio],[type=range],[type=color])]:min-h-[46px]',
  'green:[&>:is(input,select,textarea):not([type=checkbox],[type=radio],[type=range],[type=color])]:rounded-[10px]',
  'green:[&>:is(input,select,textarea):not([type=checkbox],[type=radio],[type=range],[type=color])]:border-un1t-muted',
  'green:[&>:is(input,select,textarea):not([type=checkbox],[type=radio],[type=range],[type=color])]:px-[14px]',
  'green:[&>:is(input,select,textarea):not([type=checkbox],[type=radio],[type=range],[type=color])]:text-base',
  'green:[&>:is(input,select,textarea):focus:not([type=checkbox],[type=radio],[type=range],[type=color])]:border-un1t-accent',
  'green:[&>:is(input,select,textarea):focus:not([type=checkbox],[type=radio],[type=range],[type=color])]:ring-0',
  'green:[&>:is(input,select,textarea):focus:not([type=checkbox],[type=radio],[type=range],[type=color])]:outline',
  'green:[&>:is(input,select,textarea):focus:not([type=checkbox],[type=radio],[type=range],[type=color])]:outline-[3px]',
  'green:[&>:is(input,select,textarea):focus:not([type=checkbox],[type=radio],[type=range],[type=color])]:outline-offset-0',
  'green:[&>:is(input,select,textarea):focus:not([type=checkbox],[type=radio],[type=range],[type=color])]:outline-un1t-accent/25',
  'green:[&>[aria-invalid=true]:not([type=checkbox],[type=radio],[type=range],[type=color])]:border-2',
  'green:[&>[aria-invalid=true]:not([type=checkbox],[type=radio],[type=range],[type=color])]:border-un1t-danger',
  'green:[&>:is(input,select,textarea):disabled:not([type=checkbox],[type=radio],[type=range],[type=color])]:border-un1t-border',
  'green:[&>:is(input,select,textarea):disabled:not([type=checkbox],[type=radio],[type=range],[type=color])]:bg-un1t-control',
  'green:[&>:is(input,select,textarea):disabled:not([type=checkbox],[type=radio],[type=range],[type=color])]:text-un1t-subtle',
].join(' ')

/**
 * Stable id set for a Field's control, error, and hint elements so the
 * control can wire `aria-describedby` / `aria-errormessage` correctly.
 * @param {string} baseId
 */
export function fieldIds(baseId) {
  return {
    control: baseId,
    error: `${baseId}-error`,
    hint: `${baseId}-hint`,
  }
}

/**
 * Build the `aria-describedby` value for a control: the hint id (if a
 * hint is shown) and the error id (if an error is shown), space-joined.
 * Returns undefined when neither applies so the attribute is omitted.
 * @param {{baseId:string, hasError:boolean, hasHint:boolean}} opts
 * @returns {string|undefined}
 */
export function fieldDescribedBy({ baseId, hasError, hasHint }) {
  const ids = fieldIds(baseId)
  const parts = []
  if (hasHint) parts.push(ids.hint)
  if (hasError) parts.push(ids.error)
  return parts.length ? parts.join(' ') : undefined
}

// ─── Table ───────────────────────────────────────────────────────────
/**
 * Resolve which render state a Table is in. `loading` wins over
 * everything; an empty/absent rows array → 'empty'; otherwise 'rows'.
 * @param {{rows?:Array, loading?:boolean}} opts
 * @returns {'loading'|'empty'|'rows'}
 */
export function tableState({ rows, loading = false } = {}) {
  if (loading) return 'loading'
  if (!Array.isArray(rows) || rows.length === 0) return 'empty'
  return 'rows'
}

/**
 * Read a cell value for a column from a row. Supports a string `accessor`
 * (key lookup) or a function `render(row)` — returns the raw value; the
 * component decides how to render it. Defensive against null rows.
 * @param {object} row
 * @param {{accessor?:string, render?:(row:object)=>any}} column
 */
export function cellValue(row, column) {
  if (!column) return undefined
  if (typeof column.render === 'function') return column.render(row)
  if (typeof column.accessor === 'string') return row == null ? undefined : row[column.accessor]
  return undefined
}

/**
 * Class for a body row. A clickable row also shows where the keyboard is.
 * @param {{clickable?:boolean}} [opts]
 */
export function tableRowClasses({ clickable = false } = {}) {
  return clsx(
    'border-b border-un1t-border/60 green:border-un1t-border',
    // Inset, so a scrolling wrapper cannot cut the outline off.
    clickable && 'cursor-pointer hover:bg-un1t-surface focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-un1t-accent',
  )
}

/**
 * True when a key press on a clickable row should act as a click. Only when
 * the row itself has focus: Enter on a link or button inside the row belongs
 * to that control.
 * @param {{key:string,target:any,currentTarget:any}} e
 */
export function isRowActivation(e) {
  return e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')
}

// ─── EmptyState ──────────────────────────────────────────────────────
// UI-FOUND.3 — shared empty-state + loading primitives. The biggest
// driver of the visual disjointedness in the audit was every module
// hand-rolling its own "nothing here" and "loading…" blocks. These
// helpers standardise the layout; the .jsx shells stay thin.
const EMPTY_STATE_BASE = 'flex flex-col items-center justify-center text-center gap-2'

export const EMPTY_STATE_PADDING = Object.freeze({
  none: '',
  sm: 'py-6 px-4',
  md: 'py-10 px-6',
  lg: 'py-16 px-6',
})

// The tile behind the icon, green look only.
export const EMPTY_STATE_TONES = Object.freeze({
  mint: 'green:bg-tone-mint green:text-un1t-accent',
  rose: 'green:bg-tone-rose green:text-tone-rose-ink',
})

/** @param {{tone?:'mint'|'rose'}} [opts] */
export function emptyStateIconClasses({ tone = 'mint' } = {}) {
  return clsx(
    'text-un1t-muted mb-1',
    'green:mb-1.5 green:grid green:h-14 green:w-14 green:place-items-center green:rounded-[16px]',
    EMPTY_STATE_TONES[tone] || EMPTY_STATE_TONES.mint,
  )
}

/**
 * Resolve the className for an EmptyState container. Unknown padding
 * falls back to 'md'.
 * @param {{padding?:string, className?:string}} [opts]
 * @returns {string}
 */
export function emptyStateClasses({ padding = 'md', className } = {}) {
  // `??` not `||` so padding='none' (a legitimate empty-string value)
  // is respected rather than falling through to md — mirrors cardClasses.
  const pad = EMPTY_STATE_PADDING[padding] ?? EMPTY_STATE_PADDING.md
  return clsx(EMPTY_STATE_BASE, pad, className)
}

// ─── Loading ─────────────────────────────────────────────────────────
export const SPINNER_SIZES = Object.freeze({
  sm: 'h-4 w-4',
  md: 'h-5 w-5',
  lg: 'h-8 w-8',
})

/** Tailwind size class for the spinner icon. Unknown size → 'md'. */
export function spinnerSizeClass(size = 'md') {
  return SPINNER_SIZES[size] || SPINNER_SIZES.md
}

/**
 * Resolve the className for a Loading container. `inline` lays the
 * spinner + label out horizontally (for use mid-sentence / in a row);
 * the default is a centred block with vertical padding.
 * @param {{inline?:boolean, className?:string}} [opts]
 * @returns {string}
 */
export function loadingClasses({ inline = false, className } = {}) {
  return clsx(
    'text-un1t-subtle',
    inline
      ? 'inline-flex items-center gap-2'
      : 'flex flex-col items-center justify-center gap-2 py-16 green:w-full green:items-stretch green:px-4 green:py-2',
    className,
  )
}

// ─── Tag ─────────────────────────────────────────────────────────────
export const TAG_TONES = Object.freeze({
  mint: 'bg-tone-mint text-tone-mint-ink',
  apricot: 'bg-tone-apricot text-tone-apricot-ink',
  plum: 'bg-tone-plum text-tone-plum-ink',
  rose: 'bg-tone-rose text-tone-rose-ink',
  neutral: 'bg-tone-neutral text-tone-neutral-ink',
})

/**
 * @param {{tone?:string,className?:string}} [opts]
 * @returns {string}
 */
export function tagClasses({ tone = 'neutral', className } = {}) {
  return clsx(
    'inline-flex items-center gap-1 whitespace-nowrap rounded-[7px] px-[9px] py-[3px] text-[13px] font-semibold leading-tight',
    TAG_TONES[tone] || TAG_TONES.neutral,
    className,
  )
}

// ─── Tabs ────────────────────────────────────────────────────────────
/**
 * Which tab is the current one. An `activeId` decides outright. Otherwise the
 * LONGEST href that matches the pathname wins, because section tabs nest and
 * a plain startsWith would light every prefix. A newTab tab leaves the app,
 * so it is never current.
 * @param {{tabs?:Array<{id:string,href:string,newTab?:boolean}>, activeId?:string|null, pathname?:string|null}} opts
 * @returns {string|undefined}
 */
export function resolveActiveTab({ tabs = [], activeId, pathname } = {}) {
  const inApp = tabs.filter((t) => !t.newTab)
  if (activeId != null) return inApp.find((t) => t.id === activeId)?.id
  if (!pathname) return undefined
  return inApp
    .filter((t) => pathname === t.href || (t.href !== '/' && pathname.startsWith(`${t.href}/`)))
    .sort((a, b) => b.href.length - a.href.length)[0]?.id
}

/** What a tab's count shows: nothing for zero or missing, '99+' past 99. */
export function badgeText(badge) {
  if (typeof badge === 'number') {
    if (!(badge > 0)) return null
    return badge > 99 ? '99+' : String(badge)
  }
  return badge || null
}

/**
 * @param {{active?:boolean}} [opts]
 * @returns {string}
 */
export function tabClasses({ active = false } = {}) {
  return clsx(
    'flex-1 whitespace-nowrap text-center px-3 py-2 max-md:py-3 rounded-lg text-sm transition-colors',
    'green:inline-flex green:min-h-[44px] green:flex-none green:items-center green:rounded-[10px] green:py-0 green:text-[15px] green:md:min-h-[40px]',
    // Inset, because the scrolling strip would cut an outer outline off.
    'green:focus-visible:outline green:focus-visible:outline-[3px] green:focus-visible:-outline-offset-2 green:focus-visible:outline-un1t-text',
    active
      ? 'bg-un1t-text text-un1t-bg font-semibold green:bg-un1t-selected green:text-un1t-menu'
      : 'text-un1t-subtle hover:text-un1t-text green:font-medium green:hover:bg-un1t-control',
  )
}

// ─── Stat ────────────────────────────────────────────────────────────
export const TREND_TONES = Object.freeze({
  good: 'text-tone-mint-ink',
  bad: 'text-un1t-danger',
  neutral: 'text-un1t-subtle',
})

/**
 * A figure we could not get must never read as zero.
 * @param {any} value
 */
export function isUnknownStat(value) {
  return value == null || value === '' || (typeof value === 'number' && Number.isNaN(value))
}

// ─── Toast ───────────────────────────────────────────────────────────
export const TOAST_KINDS = Object.freeze({
  // The menu colour is pale in the classic look, so white text needs un1t-text there.
  success: 'bg-un1t-text green:bg-un1t-menu',
  error: 'bg-un1t-danger',
})

/** @param {{kind?:'success'|'error'}} [opts] */
export function toastClasses({ kind = 'success' } = {}) {
  return clsx(
    'pointer-events-auto mt-2.5 flex min-h-[56px] items-center gap-3 rounded-xl py-1.5 pl-4 pr-2 text-[15px] text-white shadow-lg',
    TOAST_KINDS[kind] || TOAST_KINDS.success,
  )
}

// ─── ConfirmDialog ───────────────────────────────────────────────────
/**
 * Why a confirm label is not acceptable, or null when it is fine. The button
 * must say what it does ("Delete event"), never "OK".
 * @param {any} label
 * @returns {string|null}
 */
export function confirmLabelProblem(label) {
  if (label == null || label === '') return 'ConfirmDialog needs a confirmLabel that says what the button does.'
  if (typeof label === 'string' && /^(ok|okay|yes)[.!]?$/i.test(label.trim())) {
    return `ConfirmDialog confirmLabel "${label}" does not say what the button does.`
  }
  return null
}

// MOB-UI.2 — pure styling helpers for the mobile components/ui primitives.
//
// Kept free of any react-native / nativewind import so they run under the
// repo's Node test env (the web vitest picks up mobile/lib/**/*.test.js).
// The .jsx primitives in mobile/components/ui are thin shells that call
// these for their NativeWind className strings. Mirrors the web
// src/components/ui/styles.js pattern. Tokens are the intent-based
// un1t-* names (MOB-UI.1).

export const BUTTON_VARIANTS = Object.freeze({
  primary: 'bg-un1t-accent',
  secondary: 'bg-un1t-surface border border-un1t-border',
  ghost: 'bg-transparent',
  danger: 'bg-red-500',
})

export const BUTTON_SIZES = Object.freeze({
  sm: 'h-9 px-3',
  md: 'h-11 px-4',
  lg: 'h-12 px-5',
  icon: 'h-10 w-10', // square, for icon-only buttons
})

const BUTTON_BASE = 'flex-row items-center justify-center gap-2 rounded-xl'

/** className for the Pressable. Unknown variant/size fall back to defaults. */
export function buttonClasses({ variant = 'primary', size = 'md', disabled = false } = {}) {
  return [
    BUTTON_BASE,
    BUTTON_VARIANTS[variant] || BUTTON_VARIANTS.primary,
    BUTTON_SIZES[size] || BUTTON_SIZES.md,
    disabled ? 'opacity-50' : '',
  ].filter(Boolean).join(' ')
}

const BUTTON_TEXT_VARIANTS = Object.freeze({
  primary: 'text-white font-semibold',
  secondary: 'text-un1t-text font-semibold',
  ghost: 'text-un1t-subtle font-medium',
  danger: 'text-white font-semibold',
})

const BUTTON_TEXT_SIZES = Object.freeze({ sm: 'text-sm', md: 'text-sm', lg: 'text-base', icon: 'text-sm' })

export function buttonTextClasses({ variant = 'primary', size = 'md' } = {}) {
  return [
    BUTTON_TEXT_VARIANTS[variant] || BUTTON_TEXT_VARIANTS.primary,
    BUTTON_TEXT_SIZES[size] || BUTTON_TEXT_SIZES.md,
  ].join(' ')
}

export const CARD_PADDING = Object.freeze({ none: '', sm: 'p-3', md: 'p-4', lg: 'p-5' })

export function cardClasses({ padding = 'md', className = '' } = {}) {
  return ['rounded-2xl border border-un1t-border bg-white', CARD_PADDING[padding] ?? CARD_PADDING.md, className]
    .filter(Boolean).join(' ')
}

// ── DataTable ──────────────────────────────────────────────────────
// Responsive: columnar table on tablet, stacked label/value cards on
// phone. dataTableMode() is the decision; the rest are className
// builders. The shell renders a FlatList either way.
export function dataTableMode(isTablet) {
  return isTablet ? 'table' : 'cards'
}
export function tableHeaderClasses() {
  return 'flex-row border-b border-un1t-border bg-un1t-surface px-3 py-2'
}
export function tableRowClasses({ pressable = false } = {}) {
  return ['flex-row items-center border-b border-un1t-border px-3 py-3', pressable ? 'active:bg-un1t-surface' : '']
    .filter(Boolean).join(' ')
}
export function tableHeaderTextClasses() {
  return 'text-xs font-semibold uppercase text-un1t-subtle'
}
export function tableCellTextClasses() {
  return 'text-sm text-un1t-text'
}
export function dataCardClasses() {
  return 'mb-2 rounded-2xl border border-un1t-border bg-white p-4'
}
export function dataCardLabelClasses() {
  return 'text-xs text-un1t-subtle'
}
export function dataCardValueClasses() {
  return 'text-sm text-un1t-text'
}

// ── Tabs ───────────────────────────────────────────────────────────
// Pill tabs. Active = filled accent; inactive = bordered surface. The
// shell wraps the row in a horizontal ScrollView on phone (overflow)
// and a plain row on tablet.
export function tabItemClasses({ active = false } = {}) {
  return ['rounded-full px-4 py-2', active ? 'bg-un1t-accent' : 'bg-un1t-surface border border-un1t-border']
    .join(' ')
}
export function tabTextClasses({ active = false } = {}) {
  return ['text-sm font-medium', active ? 'text-white' : 'text-un1t-subtle'].join(' ')
}

// ── Modal ──────────────────────────────────────────────────────────
// Responsive: bottom-sheet on phone, centered dialog on tablet. The
// shell (components/ui/Modal.jsx) reads useIsTablet() and passes the
// boolean here so the layout decision stays unit-testable.
export function modalOverlayClasses() {
  return 'flex-1 bg-black/50'
}
export function modalContainerClasses({ isTablet = false } = {}) {
  return isTablet ? 'flex-1 items-center justify-center p-6' : 'flex-1 justify-end'
}
export function modalPanelClasses({ isTablet = false } = {}) {
  return isTablet
    ? 'w-full max-w-lg rounded-2xl bg-white p-5'
    : 'w-full rounded-t-2xl bg-white p-5 pb-8'
}

// ── SplitView (master-detail) ──────────────────────────────────────
// Tablet shows both panes side-by-side (master fixed-width via
// MASTER_PANE_WIDTH_PT in the shell, detail flexes). Phone shows one
// pane: detail when a row is selected, otherwise the master list.
export function splitShowsBothPanes(isTablet) {
  return Boolean(isTablet)
}
export function splitPhonePane(hasSelection) {
  return hasSelection ? 'detail' : 'master'
}
export function masterPaneClasses() {
  return 'border-r border-un1t-border'
}

// ── Text ───────────────────────────────────────────────────────────
// Each Figtree weight is its own font file, and a weight class on a named
// font is ignored or faked by the phone. So a weight class is swapped for the
// family that holds that weight.
const WEIGHT_FAMILY = Object.freeze({
  'font-normal': 'font-body',
  'font-medium': 'font-body-medium',
  'font-semibold': 'font-body-semibold',
  'font-bold': 'font-body-bold',
  'font-extrabold': 'font-body-bold',
  'font-black': 'font-body-bold',
})
const OTHER_FAMILY = /^font-(mono|body(-medium|-semibold|-bold)?|display(-bold|-black)?)$/

/**
 * The className for staff text. `nested` text with no weight of its own keeps
 * its parent's, as React Native does. The last weight given wins.
 * @param {string} [className]
 * @param {{ nested?: boolean }} [opts]
 */
export function staffTextClasses(className = '', { nested = false } = {}) {
  let weight = null
  let family = false
  const rest = String(className || '').split(/\s+/).filter((c) => {
    if (WEIGHT_FAMILY[c]) { weight = c; return false }
    if (OTHER_FAMILY.test(c)) family = true
    return Boolean(c)
  })
  if (family) return [...rest, ...(weight ? [weight] : [])].join(' ')
  if (weight) return [...rest, WEIGHT_FAMILY[weight]].join(' ')
  return (nested ? rest : [...rest, 'font-body']).join(' ')
}

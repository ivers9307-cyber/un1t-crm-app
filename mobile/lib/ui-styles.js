// MOB-UI.2 — pure styling helpers for the mobile components/ui primitives.
//
// Kept free of any react-native / nativewind import so they run under the
// repo's Node test env (the web vitest picks up mobile/lib/**/*.test.js).
// The .jsx primitives in mobile/components/ui are thin shells that call
// these for their NativeWind className strings. Mirrors the web
// src/components/ui/styles.js pattern. Tokens are the intent-based
// un1t-* names (MOB-UI.1).
import { colors } from './colors.js'

export const BUTTON_VARIANTS = Object.freeze({
  primary: 'bg-un1t-accent active:bg-un1t-accent-hover',
  secondary: 'bg-un1t-control active:bg-un1t-control-hover',
  ghost: 'bg-transparent active:bg-un1t-surface',
  danger: 'bg-un1t-danger active:bg-un1t-danger-hover',
  // Grey with rose words: leaves or declines, and asks before it does.
  quietDanger: 'bg-un1t-control active:bg-un1t-control-hover',
})

// Every size is at least 44 high, and grows with the phone's text size.
export const BUTTON_SIZES = Object.freeze({
  sm: 'min-h-[44px] px-3 py-2',
  md: 'min-h-[46px] px-4 py-2',
  lg: 'min-h-[52px] px-5 py-3',
  icon: 'min-h-[44px] w-[44px]', // square, for icon-only buttons
})

const BUTTON_BASE = 'flex-row items-center justify-center gap-2 rounded-[10px]'

/** className for the Pressable. Unknown variant/size fall back to defaults. */
export function buttonClasses({ variant = 'primary', size = 'md', disabled = false } = {}) {
  return [
    BUTTON_BASE,
    disabled ? 'bg-un1t-control' : BUTTON_VARIANTS[variant] || BUTTON_VARIANTS.primary,
    BUTTON_SIZES[size] || BUTTON_SIZES.md,
  ].join(' ')
}

const BUTTON_TEXT_VARIANTS = Object.freeze({
  primary: 'text-white',
  secondary: 'text-un1t-text',
  ghost: 'text-un1t-accent',
  danger: 'text-white',
  quietDanger: 'text-tone-rose-ink',
})

const BUTTON_TEXT_SIZES = Object.freeze({ sm: 'text-[15px]', md: 'text-[15px]', lg: 'text-base', icon: 'text-[15px]' })

export function buttonTextClasses({ variant = 'primary', size = 'md', disabled = false } = {}) {
  return [
    'font-semibold text-center',
    disabled ? 'text-un1t-disabled-text' : BUTTON_TEXT_VARIANTS[variant] || BUTTON_TEXT_VARIANTS.primary,
    BUTTON_TEXT_SIZES[size] || BUTTON_TEXT_SIZES.md,
  ].join(' ')
}

// ── Tag ────────────────────────────────────────────────────────────
// mint: good or live. apricot: waiting. rose: urgent or failed. plum: a
// category. neutral: finished or off. A tag always has words.
export const TAG_TONES = Object.freeze({
  mint: { box: 'bg-tone-mint', text: 'text-tone-mint-ink' },
  apricot: { box: 'bg-tone-apricot', text: 'text-tone-apricot-ink' },
  plum: { box: 'bg-tone-plum', text: 'text-tone-plum-ink' },
  rose: { box: 'bg-tone-rose', text: 'text-tone-rose-ink' },
  neutral: { box: 'bg-tone-neutral', text: 'text-tone-neutral-ink' },
})

export function tagClasses(tone = 'neutral') {
  const t = Object.hasOwn(TAG_TONES, tone) ? TAG_TONES[tone] : TAG_TONES.neutral
  return { box: `self-start rounded-[7px] px-2 py-0.5 ${t.box}`, text: `text-[13px] font-medium ${t.text}` }
}

/** 'Ada Quill Byrne' -> 'AB'. */
export function initialsOf(name) {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean)
  if (!words.length) return '?'
  const first = [...words[0]][0]
  const last = words.length > 1 ? [...words[words.length - 1]][0] : ''
  return (first + last).toUpperCase()
}

// ── Chat bubbles ───────────────────────────────────────────────────
// Grey: the customer. Mint: Mia. Green with white words: a person on the team.
// `icon` and the ticks are colour values, for Ionicons.
const BUBBLES = Object.freeze({
  customer: Object.freeze({
    box: 'bg-un1t-control', text: 'text-un1t-text', quiet: 'text-un1t-subtle', link: 'text-un1t-accent-hover',
    icon: colors.subtle, tick: colors.subtle, tickRead: colors.accent, tickFailed: colors.danger,
  }),
  mia: Object.freeze({
    box: 'bg-tone-mint', text: 'text-un1t-text', quiet: 'text-tone-mint-ink', link: 'text-tone-mint-ink',
    icon: colors.tone.mint.ink, tick: colors.subtle, tickRead: colors.accent, tickFailed: colors.danger,
  }),
  staff: Object.freeze({
    box: 'bg-un1t-accent', text: 'text-white', quiet: 'text-white', link: 'text-white',
    icon: colors.semantic.white, tick: colors.menuText, tickRead: colors.semantic.white, tickFailed: colors.semantic.white,
  }),
})

/**
 * How a chat bubble looks.
 * @param {{ direction?: string, byMia?: boolean }} msg
 */
export function bubbleLook({ direction, byMia = false } = {}) {
  if (direction !== 'outbound') return BUBBLES.customer
  return byMia ? BUBBLES.mia : BUBBLES.staff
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
  return 'text-[13px] font-semibold text-un1t-subtle'
}
export function tableCellTextClasses() {
  return 'text-[15px] text-un1t-text'
}
export function dataCardClasses() {
  return 'mb-2 rounded-2xl border border-un1t-border bg-white p-4'
}
export function dataCardLabelClasses() {
  return 'text-[13px] text-un1t-subtle'
}
export function dataCardValueClasses() {
  return 'text-[15px] text-un1t-text'
}

// ── Tabs ───────────────────────────────────────────────────────────
// Active = pale green with green words; inactive = plain. The
// shell wraps the row in a horizontal ScrollView on phone (overflow)
// and a plain row on tablet.
export function tabItemClasses({ active = false } = {}) {
  return ['min-h-[44px] justify-center rounded-[10px] px-4 py-2', active ? 'bg-un1t-selected' : '']
    .filter(Boolean).join(' ')
}
export function tabTextClasses({ active = false } = {}) {
  return ['text-[15px]', active ? 'font-semibold text-un1t-accent-hover' : 'font-medium text-un1t-subtle'].join(' ')
}

// ── Choices in a form ──────────────────────────────────────────────
// One of a few options. The chosen one is filled, so it cannot be missed.
export function choiceClasses({ active = false } = {}) {
  return `min-h-[44px] items-center justify-center rounded-[10px] px-4 py-2 ${active ? 'bg-un1t-accent' : 'bg-un1t-control'}`
}
export function choiceTextClasses({ active = false } = {}) {
  return `text-[15px] ${active ? 'font-semibold text-white' : 'font-medium text-un1t-text'}`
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
    : 'w-full rounded-t-[22px] bg-white p-5 pb-8'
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

const TEXT_SIZE = /^text-(xs|sm|base|lg|\d?xl|\[\d.*\])$/

/**
 * The className for a staff text box. One with no size of its own gets the
 * standard one: without it iOS measures the box for a smaller size than it
 * draws, and cuts the tails off the letters.
 * @param {string} [className]
 */
export function staffInputClasses(className = '') {
  const sized = String(className || '').split(/\s+/).some((c) => TEXT_SIZE.test(c))
  return staffTextClasses(sized ? className : `text-base ${className || ''}`)
}

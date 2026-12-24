import { describe, it, expect } from 'vitest'
import {
  buttonClasses, BUTTON_VARIANTS, BUTTON_SIZES,
  cardClasses, CARD_PADDING,
  modalPanelClasses, MODAL_SIZES,
  fieldIds, fieldDescribedBy,
  tableState, cellValue,
  emptyStateClasses, EMPTY_STATE_PADDING,
  loadingClasses, spinnerSizeClass, SPINNER_SIZES,
  sidePanelClasses, SIDE_PANEL_SIZES,
  tableRowClasses, isRowActivation, emptyStateIconClasses, EMPTY_STATE_TONES,
  tagClasses, TAG_TONES, tabClasses, resolveActiveTab, badgeText,
  isUnknownStat, toastClasses, TOAST_KINDS, confirmLabelProblem,
} from './styles.js'

// The classic look is what a class string says once every `green:` class is
// taken out. These strings are the ones that shipped before LOOK.1.
const classic = (c) => c.split(/\s+/).filter((x) => x && !x.startsWith('green:')).join(' ')
const green = (c) => c.split(/\s+/).filter((x) => x.startsWith('green:'))

describe('the classic look is unchanged', () => {
  const base = 'inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-un1t-accent disabled:opacity-50 disabled:pointer-events-none'
  it.each([
    ['primary', 'md', 'bg-un1t-accent text-white hover:bg-un1t-text h-10 px-4 text-sm'],
    ['secondary', 'sm', 'bg-un1t-surface text-un1t-text border border-un1t-border hover:bg-un1t-border/60 h-8 px-3 text-sm'],
    ['ghost', 'icon', 'bg-transparent text-un1t-subtle hover:bg-un1t-surface h-8 w-8 p-0'],
    ['danger', 'lg', 'bg-stage-lost text-white hover:opacity-90 h-11 px-5 text-base'],
  ])('button %s %s', (variant, size, rest) => {
    expect(classic(buttonClasses({ variant, size }))).toBe(`${base} ${rest}`)
    expect(classic(buttonClasses({ variant, size, loading: true }))).toBe(`${base} ${rest}`)
  })
  it('card, modal, empty state and loading', () => {
    expect(classic(cardClasses())).toBe('rounded-xl border border-un1t-border bg-white p-4')
    expect(classic(modalPanelClasses())).toBe('w-full rounded-xl bg-white shadow-xl border border-un1t-border flex flex-col max-h-[calc(100vh-2rem)] max-w-lg')
    expect(classic(emptyStateIconClasses())).toBe('text-un1t-muted mb-1')
    expect(classic(loadingClasses())).toBe('text-un1t-subtle flex flex-col items-center justify-center gap-2 py-16')
    expect(classic(tableRowClasses())).toBe('border-b border-un1t-border/60')
  })
})

describe('buttonClasses, green look', () => {
  it('md and lg are at least 44px tall', () => {
    expect(green(buttonClasses({ size: 'md' }))).toContain('green:min-h-[44px]')
    expect(green(buttonClasses({ size: 'lg' }))).toContain('green:min-h-[50px]')
  })
  it('sm and icon are 44px on a phone and smaller only from md up', () => {
    for (const size of ['sm', 'icon']) {
      expect(green(buttonClasses({ size }))).toEqual(expect.arrayContaining(['green:h-11', 'green:md:h-9']))
    }
  })
  it('a busy button keeps its colour, an unavailable one goes grey', () => {
    expect(buttonClasses()).toContain('green:disabled:bg-un1t-control')
    expect(buttonClasses({ loading: true })).not.toContain('green:disabled:bg-un1t-control')
  })
  it('an unavailable text button gets no fill', () => {
    expect(buttonClasses({ variant: 'ghost' })).not.toContain('green:disabled:bg-un1t-control')
  })
  it('a text button is green, a bare icon stays dark', () => {
    expect(green(buttonClasses({ variant: 'ghost' }))).toContain('green:text-un1t-accent')
    expect(green(buttonClasses({ variant: 'ghost', size: 'icon' }))).toContain('green:text-un1t-text')
  })
})

describe('sidePanelClasses', () => {
  it('defaults to md and falls back for an unknown size', () => {
    expect(sidePanelClasses()).toContain(SIDE_PANEL_SIZES.md)
    expect(sidePanelClasses({ size: 'nope' })).toContain(SIDE_PANEL_SIZES.md)
    expect(sidePanelClasses({ size: 'lg' })).toContain(SIDE_PANEL_SIZES.lg)
  })
  it('does not slide for people who asked for less motion', () => {
    expect(sidePanelClasses()).toContain('motion-reduce:transition-none')
  })
  it('has no transform at rest (it would trap a dialog opened inside the panel)', () => {
    const resting = sidePanelClasses().split(' ').filter((c) => c.includes('translate') && !c.includes('@starting-style'))
    expect(resting).toEqual([])
  })
})

describe('isRowActivation', () => {
  const row = {}
  it('Enter and Space on the row itself', () => {
    expect(isRowActivation({ key: 'Enter', target: row, currentTarget: row })).toBe(true)
    expect(isRowActivation({ key: ' ', target: row, currentTarget: row })).toBe(true)
  })
  it('not another key, and not a control inside the row', () => {
    expect(isRowActivation({ key: 'a', target: row, currentTarget: row })).toBe(false)
    expect(isRowActivation({ key: 'Enter', target: {}, currentTarget: row })).toBe(false)
  })
})

describe('tones', () => {
  it('tag tones, unknown falls back to neutral', () => {
    expect(tagClasses({ tone: 'plum' })).toContain(TAG_TONES.plum)
    expect(tagClasses({ tone: 'teal' })).toContain(TAG_TONES.neutral)
  })
  it('empty state tones, unknown falls back to mint', () => {
    expect(emptyStateIconClasses({ tone: 'rose' })).toContain(EMPTY_STATE_TONES.rose)
    expect(emptyStateIconClasses({ tone: 'teal' })).toContain(EMPTY_STATE_TONES.mint)
  })
  it('toast kinds', () => {
    expect(toastClasses({ kind: 'error' })).toContain(TOAST_KINDS.error)
    expect(toastClasses()).toContain(TOAST_KINDS.success)
  })
})

describe('resolveActiveTab', () => {
  const tabs = [
    { id: 'all', href: '/events' },
    { id: 'reports', href: '/events/reports' },
    { id: 'site', href: '/welcome', newTab: true },
  ]
  it('longest match wins', () => {
    expect(resolveActiveTab({ tabs, pathname: '/events/reports/12' })).toBe('reports')
    expect(resolveActiveTab({ tabs, pathname: '/events/12' })).toBe('all')
  })
  it('a shared prefix is not a match', () => {
    expect(resolveActiveTab({ tabs, pathname: '/events-old' })).toBeUndefined()
  })
  it('a new-tab link is never current', () => {
    expect(resolveActiveTab({ tabs, pathname: '/welcome' })).toBeUndefined()
    expect(resolveActiveTab({ tabs, activeId: 'site' })).toBeUndefined()
  })
  it('activeId decides over the pathname', () => {
    expect(resolveActiveTab({ tabs, activeId: 'all', pathname: '/events/reports' })).toBe('all')
  })
  it('no tabs, no pathname', () => {
    expect(resolveActiveTab()).toBeUndefined()
  })
  it('the active tab looks different', () => {
    expect(tabClasses({ active: true })).toContain('green:bg-un1t-selected')
    expect(tabClasses()).not.toContain('green:bg-un1t-selected')
  })
})

describe('badgeText', () => {
  it('hides zero and missing counts, caps at 99+', () => {
    expect(badgeText(0)).toBeNull()
    expect(badgeText(undefined)).toBeNull()
    expect(badgeText(NaN)).toBeNull()
    expect(badgeText(7)).toBe('7')
    expect(badgeText(100)).toBe('99+')
    expect(badgeText('New')).toBe('New')
  })
})

describe('isUnknownStat', () => {
  it('zero is a figure; null, blank and NaN are not', () => {
    expect(isUnknownStat(0)).toBe(false)
    expect(isUnknownStat(null)).toBe(true)
    expect(isUnknownStat('')).toBe(true)
    expect(isUnknownStat(NaN)).toBe(true)
  })
})

describe('confirmLabelProblem', () => {
  it('accepts words that say what happens', () => {
    expect(confirmLabelProblem('Delete event')).toBeNull()
  })
  it('rejects a missing label and OK', () => {
    expect(confirmLabelProblem()).toBeTruthy()
    expect(confirmLabelProblem('OK')).toBeTruthy()
    expect(confirmLabelProblem(' ok ')).toBeTruthy()
  })
})

describe('buttonClasses', () => {
  it('defaults to primary + md', () => {
    const c = buttonClasses()
    expect(c).toContain(BUTTON_VARIANTS.primary)
    expect(c).toContain(BUTTON_SIZES.md)
  })
  it('applies the requested variant and size', () => {
    const c = buttonClasses({ variant: 'danger', size: 'lg' })
    expect(c).toContain(BUTTON_VARIANTS.danger)
    expect(c).toContain(BUTTON_SIZES.lg)
  })
  it('falls back to defaults for unknown variant/size (no undefined in output)', () => {
    const c = buttonClasses({ variant: 'nope', size: 'huge' })
    expect(c).toContain(BUTTON_VARIANTS.primary)
    expect(c).toContain(BUTTON_SIZES.md)
    expect(c).not.toContain('undefined')
  })
  it('appends caller className', () => {
    expect(buttonClasses({ className: 'w-full' })).toContain('w-full')
  })
  it('always includes the accessible focus ring', () => {
    expect(buttonClasses()).toContain('focus-visible:ring-un1t-accent')
  })
  it('supports the square icon size for icon-only buttons', () => {
    expect(buttonClasses({ size: 'icon' })).toContain(BUTTON_SIZES.icon)
  })
})

describe('cardClasses', () => {
  it('defaults to md padding', () => {
    expect(cardClasses()).toContain(CARD_PADDING.md)
  })
  it('supports none padding (no padding class)', () => {
    const c = cardClasses({ padding: 'none' })
    expect(c).not.toMatch(/\bp-\d/)
  })
  it('uses renamed border token (regression guard for UI-FOUND.1)', () => {
    expect(cardClasses()).toContain('border-un1t-border')
  })
})

describe('modalPanelClasses', () => {
  it('defaults to md width', () => {
    expect(modalPanelClasses()).toContain(MODAL_SIZES.md)
  })
  it('honours xl', () => {
    expect(modalPanelClasses({ size: 'xl' })).toContain(MODAL_SIZES.xl)
  })
  it('falls back for unknown size', () => {
    expect(modalPanelClasses({ size: 'mega' })).toContain(MODAL_SIZES.md)
  })
})

describe('fieldIds / fieldDescribedBy', () => {
  it('derives stable child ids', () => {
    expect(fieldIds('email')).toEqual({ control: 'email', error: 'email-error', hint: 'email-hint' })
  })
  it('describedBy is undefined when no hint/error', () => {
    expect(fieldDescribedBy({ baseId: 'email', hasError: false, hasHint: false })).toBeUndefined()
  })
  it('describedBy lists hint then error when both present', () => {
    expect(fieldDescribedBy({ baseId: 'email', hasError: true, hasHint: true }))
      .toBe('email-hint email-error')
  })
  it('describedBy with only error', () => {
    expect(fieldDescribedBy({ baseId: 'pw', hasError: true, hasHint: false })).toBe('pw-error')
  })
})

describe('tableState', () => {
  it('loading wins over rows', () => {
    expect(tableState({ rows: [1, 2], loading: true })).toBe('loading')
  })
  it('empty for missing or empty rows', () => {
    expect(tableState({ rows: [] })).toBe('empty')
    expect(tableState({})).toBe('empty')
    expect(tableState({ rows: null })).toBe('empty')
  })
  it('rows when populated and not loading', () => {
    expect(tableState({ rows: [{ id: 1 }] })).toBe('rows')
  })
})

describe('cellValue', () => {
  it('reads by string accessor', () => {
    expect(cellValue({ name: 'Ada' }, { accessor: 'name' })).toBe('Ada')
  })
  it('prefers a render function over accessor', () => {
    expect(cellValue({ first: 'Ada', last: 'L' }, { render: (r) => `${r.first} ${r.last}` }))
      .toBe('Ada L')
  })
  it('is defensive against null rows', () => {
    expect(cellValue(null, { accessor: 'name' })).toBeUndefined()
  })
  it('returns undefined for a column with neither accessor nor render', () => {
    expect(cellValue({ a: 1 }, {})).toBeUndefined()
  })
})

describe('emptyStateClasses', () => {
  it('includes the centred base layout', () => {
    const c = emptyStateClasses()
    expect(c).toContain('flex')
    expect(c).toContain('items-center')
    expect(c).toContain('text-center')
  })
  it('applies the named padding and falls back to md for unknown', () => {
    expect(emptyStateClasses({ padding: 'sm' })).toContain(EMPTY_STATE_PADDING.sm)
    expect(emptyStateClasses({ padding: 'lg' })).toContain(EMPTY_STATE_PADDING.lg)
    expect(emptyStateClasses({ padding: 'nope' })).toContain(EMPTY_STATE_PADDING.md)
  })
  it("emits no padding class for padding='none'", () => {
    // none → '' so only the base classes remain (no py-*/px-* from the map)
    expect(emptyStateClasses({ padding: 'none' })).not.toMatch(/py-\d|px-\d/)
  })
  it('appends a caller className', () => {
    expect(emptyStateClasses({ className: 'mt-4' })).toContain('mt-4')
  })
})

describe('spinnerSizeClass', () => {
  it('maps known sizes', () => {
    expect(spinnerSizeClass('sm')).toBe(SPINNER_SIZES.sm)
    expect(spinnerSizeClass('lg')).toBe(SPINNER_SIZES.lg)
  })
  it('falls back to md for unknown/absent', () => {
    expect(spinnerSizeClass()).toBe(SPINNER_SIZES.md)
    expect(spinnerSizeClass('huge')).toBe(SPINNER_SIZES.md)
  })
})

describe('loadingClasses', () => {
  it('defaults to a centred block layout', () => {
    const c = loadingClasses()
    expect(c).toContain('flex-col')
    expect(c).toContain('justify-center')
    expect(c).not.toContain('inline-flex')
  })
  it('switches to inline layout when inline=true', () => {
    const c = loadingClasses({ inline: true })
    expect(c).toContain('inline-flex')
    expect(c).not.toContain('flex-col')
  })
  it('appends a caller className', () => {
    expect(loadingClasses({ className: 'h-40' })).toContain('h-40')
  })
})

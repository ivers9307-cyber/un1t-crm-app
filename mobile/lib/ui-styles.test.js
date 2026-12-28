import { describe, it, expect } from 'vitest'
import {
  buttonClasses, buttonTextClasses, cardClasses,
  BUTTON_VARIANTS, BUTTON_SIZES, CARD_PADDING,
  modalOverlayClasses, modalContainerClasses, modalPanelClasses,
  dataTableMode, tableHeaderClasses, tableRowClasses, tableHeaderTextClasses, tableCellTextClasses, dataCardClasses, dataCardLabelClasses, dataCardValueClasses,
  tabItemClasses, tabTextClasses,
  tagClasses, TAG_TONES, initialsOf, bubbleLook,
  splitShowsBothPanes, splitPhonePane, masterPaneClasses,
} from './ui-styles.js'
import { colors } from './colors.js'

describe('buttonClasses', () => {
  it('defaults to primary + md', () => {
    const c = buttonClasses()
    expect(c).toContain(BUTTON_VARIANTS.primary)
    expect(c).toContain(BUTTON_SIZES.md)
  })
  it('applies requested variant + size', () => {
    const c = buttonClasses({ variant: 'danger', size: 'lg' })
    expect(c).toContain(BUTTON_VARIANTS.danger)
    expect(c).toContain(BUTTON_SIZES.lg)
  })
  it('square icon size for icon-only buttons', () => {
    expect(buttonClasses({ size: 'icon' })).toContain(BUTTON_SIZES.icon)
  })
  it('a disabled button is grey with grey words, not half see-through', () => {
    for (const variant of Object.keys(BUTTON_VARIANTS)) {
      expect(buttonClasses({ variant, disabled: true })).toContain('bg-un1t-control')
      expect(buttonClasses({ variant, disabled: true })).not.toContain('opacity')
      expect(buttonTextClasses({ variant, disabled: true })).toContain('text-un1t-disabled-text')
    }
    expect(buttonClasses({ disabled: false })).toContain('bg-un1t-accent')
  })
  it('every size is at least 44 high', () => {
    for (const size of Object.values(BUTTON_SIZES)) expect(Number(/min-h-\[(\d+)px\]/.exec(size)?.[1])).toBeGreaterThanOrEqual(44)
  })
  it('falls back to defaults for unknown variant/size (no undefined)', () => {
    const c = buttonClasses({ variant: 'nope', size: 'huge' })
    expect(c).toContain(BUTTON_VARIANTS.primary)
    expect(c).toContain(BUTTON_SIZES.md)
    expect(c).not.toContain('undefined')
  })
  it('uses renamed tokens (MOB-UI.1 regression guard)', () => {
    expect(buttonClasses({ variant: 'secondary' })).toContain('bg-un1t-control')
  })
})

describe('buttonTextClasses', () => {
  it('white text on primary/danger, dark on secondary', () => {
    expect(buttonTextClasses({ variant: 'primary' })).toContain('text-white')
    expect(buttonTextClasses({ variant: 'danger' })).toContain('text-white')
    expect(buttonTextClasses({ variant: 'secondary' })).toContain('text-un1t-text')
    expect(buttonTextClasses({ variant: 'ghost' })).toContain('text-un1t-accent')
    expect(buttonTextClasses({ variant: 'quietDanger' })).toContain('text-tone-rose-ink')
  })
})

describe('tagClasses', () => {
  it('a known tone gives its background and words', () => {
    expect(tagClasses('rose')).toEqual({ box: expect.stringContaining('bg-tone-rose'), text: expect.stringContaining('text-tone-rose-ink') })
  })
  it('an unknown tone is neutral', () => {
    expect(tagClasses('sparkly')).toEqual(tagClasses('neutral'))
    expect(tagClasses()).toEqual(tagClasses('neutral'))
  })
})

describe('initialsOf', () => {
  it('two letters from a name, one from one word, ? from nothing', () => {
    expect(initialsOf('Ada Quill Byrne')).toBe('AB')
    expect(initialsOf('ada')).toBe('A')
    expect(initialsOf('  ')).toBe('?')
    expect(initialsOf(null)).toBe('?')
  })
})

describe('the green look rules hold for every builder', () => {
  const all = [
    ...Object.keys(BUTTON_VARIANTS).flatMap((variant) => Object.keys(BUTTON_SIZES).flatMap((size) => [true, false].flatMap((disabled) => [buttonClasses({ variant, size, disabled }), buttonTextClasses({ variant, size, disabled })]))),
    cardClasses(), tableHeaderClasses(), tableRowClasses({ pressable: true }), tableHeaderTextClasses(), tableCellTextClasses(),
    dataCardClasses(), dataCardLabelClasses(), dataCardValueClasses(),
    tabItemClasses({ active: true }), tabItemClasses(), tabTextClasses({ active: true }), tabTextClasses(),
    ...Object.keys(TAG_TONES).flatMap((t) => Object.values(tagClasses(t))),
  ]
  it('no capitals, no small text, no raw palette colour', () => {
    for (const c of all) expect(c).not.toMatch(/uppercase|text-xs|text-\[1[0-2]px\]|-(red|amber|green|blue|slate|gray)-\d/)
  })
})

describe('cardClasses', () => {
  it('defaults to md padding', () => {
    expect(cardClasses()).toContain(CARD_PADDING.md)
  })
  it('none padding emits no p- class', () => {
    expect(cardClasses({ padding: 'none' })).not.toMatch(/\bp-\d/)
  })
  it('appends caller className', () => {
    expect(cardClasses({ className: 'mt-4' })).toContain('mt-4')
  })
})

describe('data table classes', () => {
  it('mode is table on tablet, cards on phone', () => {
    expect(dataTableMode(true)).toBe('table')
    expect(dataTableMode(false)).toBe('cards')
  })
  it('header + rows use un1t tokens and a bottom border', () => {
    expect(tableHeaderClasses()).toContain('border-b')
    expect(tableHeaderClasses()).toContain('border-un1t-border')
    expect(tableRowClasses()).toContain('border-un1t-border')
  })
  it('pressable rows get an active background; non-pressable do not', () => {
    expect(tableRowClasses({ pressable: true })).toContain('active:bg-un1t-surface')
    expect(tableRowClasses({ pressable: false })).not.toContain('active:bg-un1t-surface')
  })
  it('header text is muted; cell text is normal', () => {
    expect(tableHeaderTextClasses()).toContain('un1t-subtle')
    expect(tableCellTextClasses()).toContain('un1t-text')
  })
  it('phone card has label + value styles and no undefined', () => {
    expect(dataCardClasses()).toContain('rounded-2xl')
    expect(dataCardLabelClasses()).toContain('un1t-subtle')
    expect(dataCardValueClasses()).toContain('un1t-text')
    expect(tableRowClasses({ pressable: true })).not.toContain('undefined')
  })
})

describe('tabs classes', () => {
  it('active tab is pale green; inactive has no fill', () => {
    expect(tabItemClasses({ active: true })).toContain('bg-un1t-selected')
    expect(tabItemClasses({ active: false })).not.toContain('bg-')
  })
  it('active text is green; inactive text is muted', () => {
    expect(tabTextClasses({ active: true })).toContain('text-un1t-accent-hover')
    expect(tabTextClasses({ active: false })).toContain('un1t-subtle')
  })
  it('never emits undefined for default args', () => {
    expect(tabItemClasses()).not.toContain('undefined')
    expect(tabTextClasses()).not.toContain('undefined')
  })
})

describe('split view layout', () => {
  it('shows both panes only on tablet', () => {
    expect(splitShowsBothPanes(true)).toBe(true)
    expect(splitShowsBothPanes(false)).toBe(false)
  })
  it('phone shows detail when a row is selected, else master', () => {
    expect(splitPhonePane(true)).toBe('detail')
    expect(splitPhonePane(false)).toBe('master')
  })
  it('master pane has a right divider', () => {
    expect(masterPaneClasses()).toContain('border-r')
    expect(masterPaneClasses()).toContain('border-un1t-border')
  })
})

describe('modal classes', () => {
  it('overlay dims the full screen', () => {
    expect(modalOverlayClasses()).toContain('bg-black/50')
    expect(modalOverlayClasses()).toContain('flex-1')
  })
  it('tablet centers the panel; phone anchors it to the bottom', () => {
    expect(modalContainerClasses({ isTablet: true })).toContain('justify-center')
    expect(modalContainerClasses({ isTablet: false })).toContain('justify-end')
  })
  it('tablet panel is a rounded card with a max width; phone panel is a top-rounded sheet', () => {
    const tablet = modalPanelClasses({ isTablet: true })
    const phone = modalPanelClasses({ isTablet: false })
    expect(tablet).toContain('rounded-2xl')
    expect(tablet).toContain('max-w-lg')
    expect(phone).toContain('rounded-t-[22px]')
    expect(phone).not.toContain('max-w-lg')
  })
  it('uses un1t tokens and never emits undefined', () => {
    expect(modalPanelClasses({ isTablet: false })).not.toContain('undefined')
    expect(modalPanelClasses()).toContain('bg-white')
  })
})

// APPLOOK.3: whose words a chat bubble holds is said by its colour.
describe('bubbleLook', () => {
  const lum = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const contrast = (a, b) => {
    const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x)
    return (hi + 0.05) / (lo + 0.05)
  }
  const customer = bubbleLook({ direction: 'inbound', byMia: false })
  const mia = bubbleLook({ direction: 'outbound', byMia: true })
  const staff = bubbleLook({ direction: 'outbound', byMia: false })

  it('is grey for the customer, mint for Mia, green with white words for staff', () => {
    expect(customer.box).toBe('bg-un1t-control')
    expect(mia.box).toBe('bg-tone-mint')
    expect(staff.box).toBe('bg-un1t-accent')
    expect(staff.text).toBe('text-white')
  })
  it('an inbound message is the customer’s, whatever else is said about it', () => {
    expect(bubbleLook({ direction: 'inbound', byMia: true })).toBe(customer)
  })
  it('every word and mark reads on its bubble', () => {
    const { tone, semantic } = colors
    const hex = {
      'bg-un1t-control': colors.control, 'bg-tone-mint': tone.mint.bg, 'bg-un1t-accent': colors.accent,
      'text-white': semantic.white, 'text-un1t-text': colors.text, 'text-un1t-subtle': colors.subtle,
      'text-tone-mint-ink': tone.mint.ink, 'text-un1t-accent-hover': colors.accentHover,
    }
    for (const look of [customer, mia, staff]) {
      for (const cls of [look.text, look.quiet, look.link]) expect(contrast(hex[cls], hex[look.box])).toBeGreaterThanOrEqual(4.5)
      for (const c of [look.icon, look.tick, look.tickRead, look.tickFailed]) expect(contrast(c, hex[look.box])).toBeGreaterThanOrEqual(3)
    }
  })
})

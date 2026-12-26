import { describe, it, expect } from 'vitest'
import { offerTermLine, splitMonthStrip, heroFor, storefrontTitle, storefrontShare, offerShare, offersShareMetadata, CATEGORY_ORDER, storefrontOffers, storefrontCountdown, isCyberMondayOnly, offerFinePrint, offerIncludes, footerDeadline, pickerHero, proofLineFor, snowFalling, sectionTag } from './offers-storefront'
import { OFFER_SALE_TAG } from './sale-offers'

const gift = { category: 'gift_card' }
const pack = { category: 'class_pack' }
const membership = { category: 'membership' }

describe('offers storefront copy (OFFERS.8)', () => {
  it('a gift-card-only storefront gets gift copy', () => {
    const h = heroFor([gift, gift])
    expect(h.line2).toBe('OF TRAINING')
    expect(h.marquee).toMatch(/GIFT CARDS/)
  })

  const copy = { marquee: 'M · ', line1: 'L1', line2: 'L2', blurb: 'B' }

  it('gift-only keeps the gift hero, with the studio in the title', () => {
    expect(heroFor([gift], copy).line1).toBe('GIVE THE GIFT')
    expect(heroFor([gift], copy, 'UN1T Hatch Street').title).toBe('Gift Cards — UN1T Hatch Street')
  })

  it('any timed sale reads from the studio copy', () => {
    const h = heroFor([gift, pack, pack], copy, 'UN1T Hatch Street')
    expect(h).toEqual({ marquee: 'M · ', line1: 'L1', line2: 'L2', blurb: 'B', title: 'Black Friday — UN1T Hatch Street' })
    expect(heroFor([pack], copy).line2).toBe(copy.line2)
    expect(heroFor([membership], copy).line2).toBe(copy.line2)
  })

  it('copy is optional and defaults to the Black Friday head start', () => {
    expect(heroFor([membership]).line2).toBe('HEAD START')
    expect(heroFor([]).line2).toBe('HEAD START')
  })

  it('the tab title follows the same rule', () => {
    expect(storefrontTitle(new Set(['gift_card']))).toBe('Gift Cards — UN1T Stillorgan')
    expect(storefrontTitle(new Set(['gift_card', 'class_pack']))).toBe('Black Friday — UN1T Stillorgan')
    expect(storefrontTitle(new Set(), 'UN1T Hatch Street')).toBe('Black Friday — UN1T Hatch Street')
  })

  it('timed sale sections render ahead of the evergreen gift cards', () => {
    expect(CATEGORY_ORDER).toEqual(['membership', 'class_pack', 'gift_card'])
  })

  it('a Black Friday buyer is tagged for the Black Friday sale', () => {
    expect(OFFER_SALE_TAG).toBe('offer-sale-bf-2026')
  })
})

describe('storefront decisions (BLACKFRIDAY.3)', () => {
  // The head start: memberships and packs open 23 Nov, the gift drop on
  // Cyber Monday 30 Nov; the sale closes 30 Nov 23:59 (UTC == Dublin in Nov).
  const MEMBERSHIP = { id: 'm', active: true, category: 'membership', starts_at: '2026-11-23T00:00:00Z', ends_at: '2026-11-30T23:59:00Z' }
  const PACK = { id: 'p', active: true, category: 'class_pack', starts_at: '2026-11-23T00:00:00Z', ends_at: '2026-11-29T23:59:00Z' }
  const CYBER_GIFT = { id: 'g', active: true, category: 'gift_card', starts_at: '2026-11-30T00:00:00Z', ends_at: null }
  const EVERGREEN_GIFT = { id: 'e', active: true, category: 'gift_card', starts_at: '2026-01-01T00:00:00Z', ends_at: null }
  const INACTIVE = { id: 'x', active: false, category: 'membership', starts_at: '2026-11-01T00:00:00Z', ends_at: '2026-11-20T00:00:00Z' }
  const NULL_START = { id: 'n', active: true, category: 'membership', starts_at: null, ends_at: null }
  const ENDED = { id: 'd', active: true, category: 'class_pack', starts_at: '2026-11-01T00:00:00Z', ends_at: '2026-11-10T00:00:00Z' }
  const BEFORE = new Date('2026-11-15T12:00:00Z')
  const DURING = new Date('2026-11-25T12:00:00Z')

  it('lists open and upcoming rows, keeps their order, drops inactive and ended ones', () => {
    const rows = [MEMBERSHIP, INACTIVE, EVERGREEN_GIFT, ENDED, CYBER_GIFT]
    expect(storefrontOffers(rows, BEFORE).map((o) => o.id)).toEqual(['m', 'e', 'g'])
    expect(storefrontOffers(rows, DURING).map((o) => o.id)).toEqual(['m', 'e', 'g'])
    expect(storefrontOffers(null, DURING)).toEqual([])
  })

  it('before 23 Nov the countdown is "Opens" against the membership starts_at', () => {
    const listed = storefrontOffers([MEMBERSHIP, PACK, CYBER_GIFT, EVERGREEN_GIFT], BEFORE)
    expect(storefrontCountdown(listed, BEFORE)).toEqual({ label: 'Opens', at: MEMBERSHIP.starts_at, doneLabel: 'NOW OPEN' })
  })

  it('during the week the countdown is "Sale ends" against the earliest ends_at', () => {
    const listed = storefrontOffers([MEMBERSHIP, PACK, CYBER_GIFT], DURING)
    expect(storefrontCountdown(listed, DURING)).toEqual({ label: 'Sale ends', at: PACK.ends_at, doneLabel: 'SALE ENDED' })
  })

  it('an evergreen gift card alone drives no countdown', () => {
    expect(storefrontCountdown([EVERGREEN_GIFT], DURING)).toBeNull()
    expect(storefrontCountdown([], DURING)).toBeNull()
  })

  it('ignores an inactive row even if it is handed in', () => {
    const early = { ...MEMBERSHIP, id: 'i', active: false, ends_at: '2026-11-24T00:00:00Z' }
    expect(storefrontCountdown([early, MEMBERSHIP], DURING).at).toBe(MEMBERSHIP.ends_at)
  })

  it('a NULL starts_at row neither crashes nor skews the countdown', () => {
    expect(storefrontCountdown([NULL_START, MEMBERSHIP], BEFORE)).toEqual({ label: 'Opens', at: MEMBERSHIP.starts_at, doneLabel: 'NOW OPEN' })
    expect(storefrontCountdown([MEMBERSHIP, NULL_START], DURING).at).toBe(MEMBERSHIP.ends_at)
    const upcomingNull = { ...CYBER_GIFT, starts_at: null }
    expect(() => storefrontCountdown([upcomingNull], BEFORE)).not.toThrow()
  })

  it('flags a gift row that opens after the memberships as Cyber Monday only', () => {
    const listed = [MEMBERSHIP, CYBER_GIFT, EVERGREEN_GIFT]
    expect(isCyberMondayOnly(CYBER_GIFT, listed)).toBe(true)
    expect(isCyberMondayOnly(EVERGREEN_GIFT, listed)).toBe(false)
    expect(isCyberMondayOnly(MEMBERSHIP, listed)).toBe(false)
  })

  it('no membership listed means no Cyber Monday flag', () => {
    expect(isCyberMondayOnly(CYBER_GIFT, [CYBER_GIFT, PACK])).toBe(false)
  })

  it('a NULL starts_at neither crashes nor skews the flag', () => {
    // The NULL membership must not stand in as the earliest membership start.
    expect(isCyberMondayOnly(CYBER_GIFT, [NULL_START, MEMBERSHIP, CYBER_GIFT])).toBe(true)
    // Last in the list too: a NULL must not reset the scan after a real start.
    expect(isCyberMondayOnly(CYBER_GIFT, [MEMBERSHIP, NULL_START, CYBER_GIFT])).toBe(true)
    expect(isCyberMondayOnly(CYBER_GIFT, [NULL_START, CYBER_GIFT])).toBe(false)
    expect(isCyberMondayOnly({ ...CYBER_GIFT, starts_at: null }, [MEMBERSHIP])).toBe(false)
  })
})

describe('BLACKFRIDAY.8 card numeral and flag for suffixed slugs', () => {
  it('reads the term off a -bf-2026 slug', async () => {
    const { termForSlug } = await import('./offers-storefront')
    expect(termForSlug('1-year-membership-bf-2026')).toEqual({ num: '12', label: 'MONTHS' })
    expect(termForSlug('1-year-membership')).toEqual({ num: '12', label: 'MONTHS' })
    expect(termForSlug('1-month-membership-bf-2026')).toEqual({ num: '1', label: 'MONTH' })
    expect(termForSlug('3-month-membership-bf-2026')).toEqual({ num: '3', label: 'MONTHS' })
    expect(termForSlug('6-month-membership-bf-2026')).toEqual({ num: '6', label: 'MONTHS' })
    expect(termForSlug('30-class-pack-bf-2026')).toEqual({ num: '30', label: 'CLASSES' })
    expect(termForSlug('gift-a-reset')).toBeNull()
  })
  it('flags the biggest bonus on suffixed and plain slugs', async () => {
    const { flagForSlug } = await import('./offers-storefront')
    expect(flagForSlug('1-year-membership-bf-2026')).toBe('Biggest bonus')
    expect(flagForSlug('30-class-pack-bf-2026')).toBe('Biggest pack bonus')
    expect(flagForSlug('30-class-pack')).toBe('Biggest pack bonus')
    expect(flagForSlug('20-class-pack-bf-2026')).toBeNull()
  })
})

// BLACKFRIDAY.9 — fine print shows for any studio's offer that has some.
describe('offerFinePrint', () => {
  it('returns non-empty fine print whatever the studio', () => {
    expect(offerFinePrint({ fine_print: 'Valid to 31 Jan', location_id: 'loc-stillorgan' })).toBe('Valid to 31 Jan')
    expect(offerFinePrint({ fine_print: 'Hatch only' })).toBe('Hatch only')
  })
  it('null for blank, missing or non-string fine print', () => {
    expect(offerFinePrint({ fine_print: '   ' })).toBeNull()
    expect(offerFinePrint({ fine_print: null })).toBeNull()
    expect(offerFinePrint({})).toBeNull()
    expect(offerFinePrint(null)).toBeNull()
  })
})

describe('link previews and tab titles (OFFERSPOLISH.1)', () => {
  const copy = { marquee: 'M · ', line1: 'L1', line2: 'L2', blurb: 'Studio blurb.' }

  it('a storefront shares its tab title and the studio blurb', () => {
    expect(storefrontShare([{ category: 'membership' }], copy, 'UN1T Hatch Street'))
      .toEqual({ title: 'Black Friday — UN1T Hatch Street', description: 'Studio blurb.' })
    expect(storefrontShare([{ category: 'gift_card' }], copy, 'UN1T Stillorgan').title).toBe('Gift Cards — UN1T Stillorgan')
    expect(storefrontShare([{ category: 'gift_card' }], copy).description).toMatch(/gift card/i)
  })

  it('a product page is titled by the offer first, so two tabs differ', () => {
    const a = offerShare({ name: '3 Month Membership', description: ' 3 months, plus 3 weeks. ' }, 'UN1T Hatch Street')
    const b = offerShare({ name: '12 Month Membership', description: '' }, 'UN1T Hatch Street')
    expect(a).toEqual({ title: '3 Month Membership — UN1T Hatch Street', description: '3 months, plus 3 weeks.' })
    expect(b).toEqual({ title: '12 Month Membership — UN1T Hatch Street', description: null })
    expect(offerShare({}, 'UN1T Stillorgan').title).toBe('Black Friday — UN1T Stillorgan')
  })

  it('states its own Open Graph block, since Next replaces the root one whole', () => {
    const m = offersShareMetadata({ title: 'T', description: 'D', siteName: 'UN1T Stillorgan', image: 'https://cdn.example/logo.png' })
    expect(m.title).toBe('T')
    expect(m.description).toBe('D')
    expect(m.robots).toEqual({ index: false, follow: false })
    expect(m.openGraph).toEqual({ title: 'T', description: 'D', siteName: 'UN1T Stillorgan', type: 'website', images: [{ url: 'https://cdn.example/logo.png' }] })
    expect(m.twitter).toEqual({ card: 'summary', title: 'T', description: 'D', images: ['https://cdn.example/logo.png'] })
  })

  it('leaves out an empty description and an image that is not absolute https', () => {
    const m = offersShareMetadata({ title: 'T', description: '  ', siteName: 'UN1T', image: '/logo.png' })
    expect(m).not.toHaveProperty('description')
    expect(m.openGraph).toEqual({ title: 'T', siteName: 'UN1T', type: 'website' })
    expect(m.twitter).toEqual({ card: 'summary', title: 'T' })
    expect(offersShareMetadata({ title: 'T', siteName: 'UN1T', image: 'http://x/logo.png' }).openGraph.images).toBeUndefined()
  })
})

describe('bonus-first cards (OFFERSDESIGN.1)', () => {
  const m = (slug, bonus, cents) => ({ slug, category: 'membership', bonus_headline: bonus, price_cents: cents })
  const p = (slug, bonus, cents) => ({ slug, category: 'class_pack', bonus_headline: bonus, price_cents: cents })

  it('names what the bonus is on', () => {
    expect(offerTermLine({ slug: '1-year-membership-bf-2026' })).toBe('On 12 months')
    expect(offerTermLine({ slug: '1-month-membership-bf-2026' })).toBe('On 1 month')
    expect(offerTermLine({ slug: '30-class-pack-bf-2026' })).toBe('On 30 classes')
    expect(offerTermLine({ slug: 'gift-card-100' })).toBeNull()
  })

  it('moves a one-month membership out of the card grid into its own strip', () => {
    const rows = [
      m('1-year-membership-bf-2026', '+3 MONTHS FREE', 1),
      m('1-month-membership-bf-2026', '+2 WEEKS FREE', 1),
      m('3-month-membership-bf-2026', '+3 WEEKS FREE', 1),
    ]
    const { grid, strip } = splitMonthStrip(rows)
    expect(grid.map((o) => o.slug)).toEqual(['1-year-membership-bf-2026', '3-month-membership-bf-2026'])
    expect(strip.map((o) => o.slug)).toEqual(['1-month-membership-bf-2026'])
    expect(splitMonthStrip([p('20-class-pack', '+5', 1)]).strip).toEqual([])
  })
})

// STANDINGOFFER.1 — what the product page lists under an offer. A standing
// offer sold through un1t.online has no bonus for staff to add: the purchase
// is on the buyer's account as soon as they pay.
describe('the product page bullets', () => {
  const standing = {
    category: 'membership', description: 'Your first month of unlimited coached training for €99.',
    fine_print: '3-month minimum commitment. Renews at €219 p/m.', ends_at: null,
  }

  it('a standing un1t.online membership is on the account as soon as it is paid', () => {
    expect(offerIncludes(standing, 'UN1T Hatch Street', 'un1t_online')).toEqual([
      'Unlimited coached 45-minute classes, 7 days a week',
      'Your first month of unlimited coached training for €99.',
      'Your membership is on your account as soon as you pay',
      '3-month minimum commitment. Renews at €219 p/m.',
    ])
  })

  it('a dated sale keeps the 24-hour line, because staff add its bonus by hand', () => {
    const dated = { ...standing, ends_at: '2026-11-30T23:59:59Z' }
    expect(offerIncludes(dated, 'UN1T Hatch Street', 'un1t_online')[2]).toBe('We set you up within 24 hours of purchase')
  })

  it('a standing membership paid by card still needs setting up', () => {
    expect(offerIncludes(standing, 'UN1T Stillorgan', 'revolut')[2]).toBe('We set you up within 24 hours of purchase')
  })

  it('a standing un1t.online class pack is on the account as soon as it is paid', () => {
    const packOffer = { category: 'class_pack', description: '10 classes.', fine_print: '', ends_at: null }
    expect(offerIncludes(packOffer, 'UN1T Hatch Street', 'un1t_online')).toEqual([
      '10 classes.',
      'Book onto any class on the UN1T Hatch Street timetable',
      'Your classes are on your account as soon as you pay',
    ])
  })

  it('a gift card keeps its own lines, and its own fine print replaces the generic two', () => {
    const card = { category: 'gift_card', description: 'A €100 gift card.', fine_print: null, ends_at: null }
    expect(offerIncludes(card, 'UN1T Stillorgan', 'revolut')).toEqual([
      'A €100 gift card.',
      'Spend it on any membership, class pack or drop-in at UN1T Stillorgan',
      'Valid for 5 years from the date of purchase',
      'We email you the gift card details within 24 hours, ready to hand over',
    ])
    expect(offerIncludes({ ...card, fine_print: 'Use it within 12 months.' }, 'UN1T Stillorgan', 'revolut')).toEqual([
      'A €100 gift card.',
      'We email you the gift card details within 24 hours, ready to hand over',
      'Use it within 12 months.',
    ])
  })
})

describe('the footer deadline (STANDINGOFFER.1)', () => {
  const now = new Date('2026-12-07T12:00:00Z')

  it('never names a sale that has already ended', () => {
    expect(footerDeadline([{ ends_at: '2026-11-30T23:59:59Z' }, { ends_at: null }], now)).toBeNull()
  })

  it('names the latest end that is still ahead', () => {
    const rows = [{ ends_at: '2026-11-30T23:59:59Z' }, { ends_at: '2026-12-31T23:59:59Z' }, { ends_at: '2026-12-20T23:59:59Z' }, { ends_at: null }]
    expect(footerDeadline(rows, now)).toBe('2026-12-31T23:59:59Z')
  })

  it('no rows, no deadline', () => {
    expect(footerDeadline([], now)).toBeNull()
    expect(footerDeadline(null, now)).toBeNull()
  })
})

describe('the studio picker hero (OFFERSPICKER.1)', () => {
  const still = { marquee: 'S · ', line1: 'S1', line2: 'S2', blurb: 'SB' }
  const hatch = { marquee: 'H · ', line1: 'H1', line2: 'H2', blurb: 'HB' }

  it('gift cards alone at every studio get the gift hero, titled for the brand', () => {
    const h = pickerHero([{ copy: still, offers: [gift, gift] }, { copy: hatch, offers: [gift] }])
    expect(h.line1).toBe('GIVE THE GIFT')
    expect(h.marquee).toMatch(/GIFT CARDS/)
    expect(h.title).toBe('Gift Cards — UN1T')
  })

  it('a timed sale reads from the copy of the first studio running one', () => {
    const h = pickerHero([{ copy: still, offers: [gift] }, { copy: hatch, offers: [gift, pack] }])
    expect(h).toEqual({ marquee: 'H · ', line1: 'H1', line2: 'H2', blurb: 'HB', title: 'Black Friday — UN1T' })
    expect(pickerHero([{ copy: still, offers: [membership] }, { copy: hatch, offers: [pack] }]).line1).toBe('S1')
  })

  it('nothing on sale anywhere keeps the first studio\'s sale copy, as an empty storefront does', () => {
    expect(pickerHero([{ copy: still, offers: [] }, { copy: hatch, offers: [] }]).line1).toBe('S1')
    expect(pickerHero([]).line2).toBe('HEAD START')
    expect(pickerHero(null).line2).toBe('HEAD START')
  })
})

// OFFERSSNOW.1 — the order-by line and the snow both end at an instant the
// studio set, so neither is still on the page after Christmas.
describe('dated Christmas parts of the storefront (OFFERSSNOW.1)', () => {
  const CUT_OFF = '2026-12-23T12:00:00.000Z'
  const before = new Date('2026-12-23T11:59:59Z')
  const at = new Date(CUT_OFF)
  const after = new Date('2026-12-24T09:00:00Z')

  it('a proof line with no cut-off always shows', () => {
    expect(proofLineFor({ proofLine: '4.9 on Google', proofLineUntil: '' }, after)).toBe('4.9 on Google')
  })

  it('a proof line with a cut-off shows until that instant and not from it', () => {
    const copy = { proofLine: 'Order by 12:00 on Wednesday 23 December.', proofLineUntil: CUT_OFF }
    expect(proofLineFor(copy, before)).toBe(copy.proofLine)
    expect(proofLineFor(copy, at)).toBe('')
    expect(proofLineFor(copy, after)).toBe('')
  })

  it('no proof line is no proof line, whatever the cut-off', () => {
    expect(proofLineFor({ proofLine: '', proofLineUntil: CUT_OFF }, before)).toBe('')
    expect(proofLineFor(null, before)).toBe('')
  })

  it('snow falls only when the studio set an end and it has not come', () => {
    expect(snowFalling({ snowUntil: CUT_OFF }, before)).toBe(true)
    expect(snowFalling({ snowUntil: CUT_OFF }, at)).toBe(false)
    expect(snowFalling({ snowUntil: CUT_OFF }, after)).toBe(false)
    expect(snowFalling({ snowUntil: '' }, before)).toBe(false)
    expect(snowFalling({}, before)).toBe(false)
    expect(snowFalling(null, before)).toBe(false)
  })
})

// OFFERSTANDING.1 — an everyday offer (no end date) is not a sale: the €99
// first month put "Black Friday" back on the page on 26 Dec 2026.
describe('a storefront of standing offers', () => {
  const at = { active: true, starts_at: '2026-12-15T00:00:00Z' }
  const gift = { ...at, category: 'gift_card', ends_at: null }
  const monthly = { ...at, category: 'membership', ends_at: null }
  const pack = { ...at, category: 'class_pack', ends_at: null }
  const saleMonth = { ...at, category: 'membership', ends_at: '2027-11-30T23:59:59Z' }
  const salePack = { ...at, category: 'class_pack', ends_at: '2027-11-30T23:59:59Z' }
  const copy = { marquee: 'M · ', line1: 'L1', line2: 'L2', blurb: 'B' }

  it('names what is on sale in the tab title, not a sale', () => {
    expect(heroFor([gift, monthly], copy, 'UN1T Hatch Street').title).toBe('Memberships & Gift Cards — UN1T Hatch Street')
    expect(heroFor([monthly], copy, 'UN1T Hatch Street').title).toBe('Memberships — UN1T Hatch Street')
    expect(heroFor([gift, pack, monthly], copy, 'UN1T Hatch Street').title).toBe('Memberships, Class Packs & Gift Cards — UN1T Hatch Street')
    expect(pickerHero([{ copy, offers: [gift] }, { copy, offers: [gift, monthly] }]).title).toBe('Memberships & Gift Cards — UN1T')
  })

  it('keeps the page copy and shares the same title in the link preview', () => {
    expect(heroFor([gift, monthly], copy)).toMatchObject({ line1: 'L1', line2: 'L2', blurb: 'B' })
    expect(storefrontShare([gift, monthly], copy, 'UN1T Hatch Street'))
      .toEqual({ title: 'Memberships & Gift Cards — UN1T Hatch Street', description: 'B' })
  })

  it('is a sale again as soon as one membership or pack has an end date', () => {
    expect(heroFor([gift, monthly, salePack], copy, 'UN1T Hatch Street').title).toBe('Black Friday — UN1T Hatch Street')
    expect(storefrontShare([monthly, saleMonth], copy, 'UN1T Hatch Street').title).toBe('Black Friday — UN1T Hatch Street')
  })

  it('promises bonus time on memberships only while one of them is a dated sale', () => {
    expect(sectionTag('membership', [gift, monthly, salePack])).toBe('Unlimited coached classes')
    expect(sectionTag('membership', [monthly, saleMonth])).toBe('Bonus time on the house')
    expect(sectionTag('gift_card', [gift])).toBe('Give the gift of training')
    expect(sectionTag('class_pack', [pack])).toBe('Stock up · train on your schedule')
  })
})

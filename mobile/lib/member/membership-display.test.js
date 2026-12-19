// MEMBER-MEMBERSHIP.1 — the Membership screen's wording, pinned.
//
// Unknown is unknown (never "no membership", zero credits or "nothing owed"),
// a payment notice only on a certain yes, Pay now only with an https link, and
// no wording that offers to reserve, pause, cancel or change anything.
import { describe, it, expect } from 'vitest'
import {
  UNREADABLE_TEXT, EMPTY_TITLE, EMPTY_TEXT, ERROR_TEXT, FOOTNOTE, PAID_HINT, CONTACT_STUDIO,
  statusChip, safePayUrl, creditsLabel, paymentNotice, membershipCard, membershipScreen,
} from './membership-display'

const LINK = 'https://pay.example.test/i/inv-aaa'

const studio = (over = {}) => ({
  location_id: 'loc-1', studio_name: 'Test Studio', status: 'active', plan: 'Monthly Foundation', price_label: '€120 a month',
  renews_on: 'Fri 1 Jan 2027', ends_on: null, paused_until: null, credits: 6, unreadable: [],
  payment: { overdue: false, amount_label: null, pay_link: null }, ...over,
})
const ok = (studios) => ({ success: true, data: { studios } })

describe('statusChip', () => {
  it('says each status in plain words', () => {
    expect(statusChip('active')).toEqual({ label: 'Active', tone: 'live' })
    expect(statusChip('paused')).toEqual({ label: 'Paused', tone: 'quiet' })
    expect(statusChip('payment_issue')).toEqual({ label: 'Payment issue', tone: 'attention' })
    expect(statusChip('ending')).toEqual({ label: 'Ending', tone: 'quiet' })
    expect(statusChip('cancelled')).toEqual({ label: 'Cancelled', tone: 'quiet' })
    expect(statusChip('ended')).toEqual({ label: 'Ended', tone: 'quiet' })
    expect(statusChip('starting_soon')).toEqual({ label: 'Starting soon', tone: 'quiet' })
    expect(statusChip('not_active')).toEqual({ label: 'Not active', tone: 'quiet' })
    expect(statusChip('credits_only')).toEqual({ label: 'Class credits', tone: 'live' })
  })

  it('has no chip for unknown, or for a status this build has never heard of', () => {
    for (const s of ['unknown', 'something_new', '', null, undefined, 'constructor', 'toString']) {
      expect(statusChip(s), String(s)).toBeNull()
    }
  })
})

describe('safePayUrl', () => {
  it('opens https only', () => {
    expect(safePayUrl(LINK)).toBe(LINK)
    expect(safePayUrl(`  ${LINK} `)).toBe(LINK)
    for (const bad of ['http://pay.example.test/i/1', 'javascript:alert(1)', 'un1tapp://pay', 'tel:+15550100', '//pay.example.test/i/1', 'https://', 'https:// pay.example.test', 'pay.example.test', '', null, undefined, 7, {}]) {
      expect(safePayUrl(bad), String(bad)).toBeNull()
    }
  })
})

describe('creditsLabel', () => {
  it('a number, unlimited, or nothing', () => {
    expect(creditsLabel(6)).toBe('6')
    expect(creditsLabel(0)).toBe('0')
    expect(creditsLabel('unlimited')).toBe('Unlimited')
    for (const none of [null, undefined, '', '6', -1, NaN, Infinity, {}]) expect(creditsLabel(none), String(none)).toBeNull()
  })
})

describe('paymentNotice', () => {
  it('overdue with a link: a calm notice, the amount, and Pay now', () => {
    expect(paymentNotice({ overdue: true, amount_label: '€209', pay_link: LINK })).toEqual({
      kind: 'pay', title: 'Payment overdue', text: 'A payment of €209 is overdue.', hint: PAID_HINT, url: LINK,
      buttonTitle: 'Pay now', buttonLabel: 'Pay now, €209',
    })
  })

  it('overdue with a link and no known amount: no amount is made up', () => {
    const n = paymentNotice({ overdue: true, amount_label: null, pay_link: LINK })
    expect(n).toMatchObject({ kind: 'pay', text: 'A payment is overdue.', url: LINK, buttonTitle: 'Pay now', buttonLabel: 'Pay now' })
    expect(JSON.stringify(n)).not.toMatch(/€|\d/)
  })

  it('overdue with no link: ask them to contact the studio, and offer no button', () => {
    expect(paymentNotice({ overdue: true, amount_label: '€209', pay_link: null })).toEqual({
      kind: 'contact', title: 'Payment overdue', text: `A payment of €209 is overdue. ${CONTACT_STUDIO}`, hint: PAID_HINT,
    })
    expect(paymentNotice({ overdue: true, amount_label: null, pay_link: null }).text).toBe(`A payment is overdue. ${CONTACT_STUDIO}`)
  })

  it('a link that is not https is no link', () => {
    for (const bad of ['http://pay.example.test/i/1', 'javascript:alert(1)', 'un1tapp://pay']) {
      const n = paymentNotice({ overdue: true, amount_label: '€209', pay_link: bad })
      expect(n.kind, bad).toBe('contact')
      expect(n.url, bad).toBeUndefined()
    }
  })

  it('unknown says nothing about payment, and neither does "not overdue"', () => {
    expect(paymentNotice({ overdue: 'unknown', amount_label: '€209', pay_link: LINK })).toBeNull()
    expect(paymentNotice({ overdue: false, amount_label: null, pay_link: null })).toBeNull()
  })

  it('only the boolean true is a yes: a truthy stand-in never shows a notice or a link', () => {
    for (const v of ['true', 'unknown', 'yes', 1, {}, [], null, undefined]) {
      expect(paymentNotice({ overdue: v, amount_label: '€209', pay_link: LINK }), String(v)).toBeNull()
    }
    expect(paymentNotice(null)).toBeNull()
    expect(paymentNotice(undefined)).toBeNull()
  })

  it('always says the answer may lag a payment just made', () => {
    expect(paymentNotice({ overdue: true, amount_label: null, pay_link: LINK }).hint).toBe(PAID_HINT)
    expect(paymentNotice({ overdue: true, amount_label: null, pay_link: null }).hint).toBe(PAID_HINT)
  })
})

describe('membershipCard', () => {
  it('a full un1t.online card: plan, chip, credits, renewal, price, in that order', () => {
    expect(membershipCard(studio())).toEqual({
      key: 'loc-1',
      studioName: 'Test Studio',
      unknown: false,
      title: 'Monthly Foundation',
      chip: { label: 'Active', tone: 'live' },
      rows: [
        { label: 'Credits left', value: '6' },
        { label: 'Renews', value: 'Fri 1 Jan 2027' },
        { label: 'Price', value: '€120 a month' },
      ],
      notice: null,
    })
  })

  it('a short Glofox card: the plan and the status, and no row for what the server left off', () => {
    const card = membershipCard(studio({ plan: 'Unlimited Monthly', price_label: null, renews_on: null, credits: null }))
    expect(card).toMatchObject({ title: 'Unlimited Monthly', chip: { label: 'Active' }, rows: [], notice: null })
  })

  it('zero credits is a balance; no balance is no row', () => {
    expect(membershipCard(studio({ credits: 0 })).rows[0]).toEqual({ label: 'Credits left', value: '0' })
    expect(membershipCard(studio({ credits: 'unlimited' })).rows[0]).toEqual({ label: 'Credits left', value: 'Unlimited' })
    expect(membershipCard(studio({ credits: null })).rows.map((r) => r.label)).toEqual(['Renews', 'Price'])
  })

  it('credits that could not be read say so: never zero, never missing', () => {
    const card = membershipCard(studio({ credits: null, unreadable: ['credits'] }))
    expect(card.rows[0]).toEqual({ label: 'Credits left', value: UNREADABLE_TEXT, unreadable: true })
    expect(card).toMatchObject({ unknown: false, title: 'Monthly Foundation', chip: { label: 'Active' } })
  })

  it('an end date that could not be read says so', () => {
    const card = membershipCard(studio({ renews_on: null, price_label: null, credits: null, unreadable: ['ends_on'] }))
    expect(card.rows).toEqual([{ label: 'End date', value: UNREADABLE_TEXT, unreadable: true }])
  })

  it('ending and paused show their own date, and no renewal', () => {
    const ending = membershipCard(studio({ status: 'ending', renews_on: null, ends_on: 'Fri 1 Jan 2027' }))
    expect(ending.chip).toEqual({ label: 'Ending', tone: 'quiet' })
    expect(ending.rows.map((r) => [r.label, r.value])).toEqual([['Credits left', '6'], ['Ends', 'Fri 1 Jan 2027'], ['Price', '€120 a month']])
    const paused = membershipCard(studio({ status: 'paused', renews_on: null, paused_until: 'Fri 15 Jan 2027' }))
    expect(paused.rows.map((r) => [r.label, r.value])).toEqual([['Credits left', '6'], ['Paused until', 'Fri 15 Jan 2027'], ['Price', '€120 a month']])
    const openEnded = membershipCard(studio({ status: 'paused', renews_on: null, paused_until: null }))
    expect(openEnded.rows.map((r) => r.label)).toEqual(['Credits left', 'Price'])
  })

  it('a studio whose membership could not be read is one sentence, never a guess', () => {
    const card = membershipCard(studio({ status: 'unknown', plan: null, price_label: null, renews_on: null, credits: null, unreadable: ['membership'], payment: { overdue: 'unknown', amount_label: null, pay_link: null } }))
    expect(card).toEqual({ key: 'loc-1', studioName: 'Test Studio', unknown: true, title: 'Membership', chip: null, rows: [], notice: null })
  })

  it('"membership unreadable" wins over anything else on the entry', () => {
    const card = membershipCard(studio({ unreadable: ['membership'], payment: { overdue: true, amount_label: '€209', pay_link: LINK } }))
    expect(card).toMatchObject({ unknown: true, rows: [], notice: null, chip: null })
  })

  it('an unknown status with no plan is unknown too', () => {
    expect(membershipCard(studio({ status: 'unknown', plan: null }))).toMatchObject({ unknown: true })
    expect(membershipCard(studio({ status: 'brand_new_status', plan: '  ' }))).toMatchObject({ unknown: true })
  })

  it('a known plan with an unknown status keeps the plan and says the status could not be loaded', () => {
    const card = membershipCard(studio({ status: 'unknown', price_label: null, renews_on: null, credits: null }))
    expect(card).toMatchObject({ unknown: false, title: 'Monthly Foundation', chip: null })
    expect(card.rows).toEqual([{ label: 'Status', value: UNREADABLE_TEXT, unreadable: true }])
  })

  it('credits with no plan: titled once, with the balance', () => {
    const card = membershipCard(studio({ status: 'credits_only', plan: null, price_label: null, renews_on: null, credits: 4 }))
    expect(card).toMatchObject({ unknown: false, title: 'Class credits', chip: null, rows: [{ label: 'Credits left', value: '4' }] })
  })

  it('a payment issue carries its notice; the rest of the card stays', () => {
    const card = membershipCard(studio({ status: 'payment_issue', renews_on: null, payment: { overdue: true, amount_label: '€189', pay_link: LINK } }))
    expect(card.chip).toEqual({ label: 'Payment issue', tone: 'attention' })
    expect(card.notice).toMatchObject({ kind: 'pay', url: LINK, text: 'A payment of €189 is overdue.' })
    expect(card.rows.map((r) => r.label)).toEqual(['Credits left', 'Price'])
  })

  it('an unknown payment answer says nothing, whatever the status', () => {
    expect(membershipCard(studio({ payment: { overdue: 'unknown', amount_label: null, pay_link: null } })).notice).toBeNull()
    expect(membershipCard(studio({ payment: undefined })).notice).toBeNull()
  })

  it('survives a malformed entry', () => {
    for (const bad of [null, undefined, 'x', 7, {}, { unreadable: 'membership' }]) {
      expect(membershipCard(bad), String(bad)).toMatchObject({ unknown: true, rows: [], notice: null })
    }
    expect(membershipCard({ studio_name: 'Only A Name' }).key).toBe('Only A Name')
  })
})

describe('membershipScreen', () => {
  it('one studio: a list with no studio heading', () => {
    const screen = membershipScreen(ok([studio()]))
    expect(screen.state).toBe('list')
    expect(screen.showStudioNames).toBe(false)
    expect(screen.cards).toHaveLength(1)
  })

  it('more than one studio: each card is headed by its studio', () => {
    const screen = membershipScreen(ok([studio(), studio({ location_id: 'loc-2', studio_name: 'Other Studio', plan: 'Unlimited Monthly' })]))
    expect(screen).toMatchObject({ state: 'list', showStudioNames: true })
    expect(screen.cards.map((c) => [c.key, c.studioName, c.title])).toEqual([
      ['loc-1', 'Test Studio', 'Monthly Foundation'],
      ['loc-2', 'Other Studio', 'Unlimited Monthly'],
    ])
  })

  it('an empty list is "no membership found"', () => {
    expect(membershipScreen(ok([]))).toEqual({ state: 'empty' })
  })

  it('a failed answer is the error state, never the empty one', () => {
    for (const res of [
      { success: false, error: 'HTTP 503' },
      { success: false, error: 'Could not load this right now. Please try again.' },
      { success: true },
      { success: true, data: null },
      { success: true, data: {} },
      { success: true, data: { studios: null } },
      { success: true, data: { studios: 'none' } },
      { success: 'true', data: { studios: [] } },
      { data: { studios: [] } },
      null,
      undefined,
    ]) {
      expect(membershipScreen(res), JSON.stringify(res)).toEqual({ state: 'error', message: ERROR_TEXT })
    }
  })

  it('a list with an entry it cannot read is the error state, never a shorter list', () => {
    expect(membershipScreen(ok([studio(), null]))).toEqual({ state: 'error', message: ERROR_TEXT })
    expect(membershipScreen(ok([null]))).toEqual({ state: 'error', message: ERROR_TEXT })
  })

  it('a studio that could not be read is still a card, so the list is never called empty', () => {
    const screen = membershipScreen(ok([studio({ status: 'unknown', plan: null, unreadable: ['membership'] })]))
    expect(screen.state).toBe('list')
    expect(screen.cards[0].unknown).toBe(true)
  })

  it('the server\'s own error text is never shown: one plain sentence', () => {
    expect(membershipScreen({ success: false, error: 'relation "contacts" does not exist' }).message).toBe(ERROR_TEXT)
  })
})

describe('the wording', () => {
  const everything = () => JSON.stringify([
    UNREADABLE_TEXT, EMPTY_TITLE, EMPTY_TEXT, ERROR_TEXT, FOOTNOTE, PAID_HINT, CONTACT_STUDIO,
    ['active', 'paused', 'payment_issue', 'ending', 'cancelled', 'ended', 'starting_soon', 'not_active', 'credits_only'].map(statusChip),
    membershipScreen(ok([
      studio(),
      studio({ status: 'payment_issue', payment: { overdue: true, amount_label: '€189', pay_link: LINK } }),
      studio({ status: 'paused', payment: { overdue: true, amount_label: null, pay_link: null } }),
      studio({ status: 'credits_only', plan: null }),
      studio({ status: 'unknown', plan: null, unreadable: ['membership'] }),
      studio({ unreadable: ['credits', 'ends_on'] }),
    ])),
  ])

  it('never offers to reserve, pause, cancel or change anything (pulse-scope-no-booking)', () => {
    expect(everything()).not.toMatch(/\bbook|reserv|upgrade|downgrade|freeze|cancel (your|my|it)|pause (your|my|it)|change (your )?plan now/i)
  })

  it('says "couldn\'t load" for what it could not read, in one fixed sentence', () => {
    expect(UNREADABLE_TEXT).toBe("We couldn't load this just now")
    expect(everything()).toContain(UNREADABLE_TEXT)
  })

  it('the empty state allows for a membership that has not arrived yet', () => {
    expect(EMPTY_TEXT).toMatch(/few minutes/)
  })
})

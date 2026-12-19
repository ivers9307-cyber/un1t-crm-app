// MOBILE-RADAR.2 — what the phone's radar shows for a member and which actions
// it offers. The rules are the web radar's (src/components/ChurnRadar.jsx);
// tests/mobile-radar-web-parity.test.js holds the two together.
import { describe, it, expect } from 'vitest'
import {
  RADAR_LIST_CAP, SNOOZE_DAYS, PHONE_RADAR_ACTIONS, RADAR_ACTION_LABELS,
  LIST_LOAD_FAILED, LIST_FORBIDDEN, ALREADY_REMINDED,
  radarTier, daysAgoText, lastContactedLabel, lastClassLabel, debtAttendanceLabel, owedLabel,
  mainReasons, reasonLines, membershipLine, atRiskRowView, paymentFailedRowView, rowAccessibilityLabel,
  canRemindAt, radarRowActions, radarActionConfirm, radarActionOutcome,
  capRows, moreLine, snoozedLine, radarListFromAnswer, sendableTemplates, templatePreview,
} from './radar-view'

const NOW = Date.parse('2026-12-13T12:00:00Z')
const DAY = 86_400_000
const C1 = '00000000-0000-4000-8000-000000000c01'
const C2 = '00000000-0000-4000-8000-000000000c02'

const quiet = { key: 'gone_quiet', label: 'Gone quiet', detail: 'No class in 21 days', weight: 3, severity: 'critical' }
const noShow = { key: 'no_show', label: 'No-show pattern', detail: '3 no-shows in 30 days', weight: 2, severity: 'warning' }
const slipping = { key: 'payment_slipping', label: 'Payment slipping', detail: 'Payment 6 days overdue — chase before lock', weight: 3, severity: 'warning' }
const cliff = { key: 'renewal_cliff', label: 'Renewal cliff', detail: 'Renews in 4 days — low recent attendance', weight: 2, severity: 'warning' }

const atRisk = (over = {}) => ({
  contactId: C1, name: 'Member One', score: 5, tier: 'high', signals: [noShow, quiet],
  daysSinceAttended: 21, membershipStatus: 'member', membershipPlan: 'Unlimited', segment: 'member',
  monthlyValueCents: 8900, daysToRenewal: 5, lastContacted: null, ...over,
})
const debt = (over = {}) => ({
  contactId: C2, name: 'Member Two', membershipStatus: 'member', membershipPlan: 'Unlimited', segment: 'member',
  amountOwedCents: 8900, invoiceCount: 1, daysOverdue: 12, daysSinceAttended: 5, lastContacted: null, ...over,
})

describe('the fixed set', () => {
  it('the phone posts five actions: never the free-text win-back, never the dismissal', () => {
    expect([...PHONE_RADAR_ACTIONS].sort()).toEqual(['contacted', 'outreach_sent', 'payment_reminder', 'snoozed', 'task_assigned'])
    expect(PHONE_RADAR_ACTIONS).not.toContain('winback_sent')
    expect(PHONE_RADAR_ACTIONS).not.toContain('dismissed')
    expect(Object.isFrozen(PHONE_RADAR_ACTIONS)).toBe(true)
  })

  it('every action it can offer has a label, and the snooze label says its length', () => {
    for (const key of [...PHONE_RADAR_ACTIONS, 'open_contact']) expect(RADAR_ACTION_LABELS[key]).toEqual(expect.any(String))
    expect(SNOOZE_DAYS).toBe(14)
    expect(RADAR_ACTION_LABELS.snoozed).toBe('Snooze 14 days')
  })
})

describe('radarTier', () => {
  it('names the three tiers; an unknown one reads as Low, as on the web', () => {
    expect(radarTier('high')).toEqual({ label: 'High', tone: 'red' })
    expect(radarTier('medium')).toEqual({ label: 'Medium', tone: 'amber' })
    expect(radarTier('low')).toEqual({ label: 'Low', tone: 'slate' })
    expect(radarTier('severe')).toEqual({ label: 'Low', tone: 'slate' })
    expect(radarTier(undefined)).toEqual({ label: 'Low', tone: 'slate' })
  })
})

describe('last contacted', () => {
  const at = (msAgo) => new Date(NOW - msAgo).toISOString()

  it("is the web's timeAgo: today inside a day, then whole days", () => {
    expect(daysAgoText(at(0), NOW)).toBe('today')
    expect(daysAgoText(at(DAY - 1), NOW)).toBe('today')
    expect(daysAgoText(at(DAY), NOW)).toBe('1 day ago')
    expect(daysAgoText(at(2 * DAY - 1), NOW)).toBe('1 day ago')
    expect(daysAgoText(at(2 * DAY), NOW)).toBe('2 days ago')
    expect(daysAgoText(at(40 * DAY), NOW)).toBe('40 days ago')
  })

  it('a time just ahead of this phone\'s clock is today, never a negative count', () => {
    expect(daysAgoText(new Date(NOW + 60_000).toISOString(), NOW)).toBe('today')
  })

  it('no time, or one that cannot be read, is null (never "NaN days ago")', () => {
    expect(daysAgoText(null, NOW)).toBeNull()
    expect(daysAgoText('', NOW)).toBeNull()
    expect(daysAgoText('not a date', NOW)).toBeNull()
  })

  it('lastContactedLabel says when; no contact on record says nothing, never "not contacted"', () => {
    expect(lastContactedLabel({ action: 'contacted', at: at(3 * DAY) }, NOW)).toBe('Contacted 3 days ago')
    expect(lastContactedLabel({ action: 'outreach_sent', at: at(1000) }, NOW)).toBe('Contacted today')
    // a follow-up task counts as contact on the web too (the server's CONTACTING_ACTIONS)
    expect(lastContactedLabel({ action: 'task_assigned', at: at(DAY) }, NOW)).toBe('Contacted 1 day ago')
    expect(lastContactedLabel(null, NOW)).toBeNull()
    expect(lastContactedLabel(undefined, NOW)).toBeNull()
    expect(lastContactedLabel({ action: 'contacted' }, NOW)).toBeNull()
  })
})

describe('attendance lines', () => {
  it('an at-risk row: days since the last class, nothing when there is no date', () => {
    expect(lastClassLabel(21)).toBe('Last class 21d ago')
    expect(lastClassLabel(0)).toBe('Last class today')
    expect(lastClassLabel(null)).toBeNull()
    expect(lastClassLabel(undefined)).toBeNull()
    expect(lastClassLabel('x')).toBeNull()
    expect(lastClassLabel(-1)).toBeNull()
  })

  it("a payment-failed row: the web OverdueRow's three states", () => {
    expect(debtAttendanceLabel(null)).toBe('No class history')
    expect(debtAttendanceLabel(0)).toBe('Still training: last class today')
    expect(debtAttendanceLabel(5)).toBe('Still training: last class 5d ago')
    expect(debtAttendanceLabel(30)).toBe('Still training: last class 30d ago')
    expect(debtAttendanceLabel(31)).toBe('Last class 31d ago')
  })
})

describe('owedLabel', () => {
  it('an exact amount, an estimate that says so, and no number when there is none', () => {
    expect(owedLabel({ amountOwedCents: 8900 })).toBe('€89 owed')
    expect(owedLabel({ amountOwedCents: 123400 })).toBe('€1,234 owed')
    expect(owedLabel({ amountOwedCents: 8900, amountEstimated: true })).toBe('about €89 (estimate: amount not reported by un1t.online)')
    expect(owedLabel({ amountOwedCents: 0, amountUnknown: true })).toBe('amount not available from un1t.online')
    expect(owedLabel({ amountOwedCents: 8900, amountUnknown: true, amountEstimated: true })).toBe('amount not available from un1t.online')
  })
})

describe('reasons', () => {
  it('mainReasons: heaviest first, ties in the server\'s order, the rest counted', () => {
    expect(mainReasons(atRisk({ signals: [noShow, quiet] }))).toEqual({ labels: ['Gone quiet', 'No-show pattern'], more: 0 })
    expect(mainReasons(atRisk({ signals: [noShow, cliff, quiet, slipping] }))).toEqual({ labels: ['Gone quiet', 'Payment slipping'], more: 2 })
    expect(mainReasons(atRisk({ signals: [noShow, cliff] }), 1)).toEqual({ labels: ['No-show pattern'], more: 1 })
  })

  it('mainReasons: nothing to show is empty, never a throw', () => {
    expect(mainReasons(atRisk({ signals: [] }))).toEqual({ labels: [], more: 0 })
    expect(mainReasons(atRisk({ signals: undefined }))).toEqual({ labels: [], more: 0 })
    expect(mainReasons(atRisk({ signals: [null, { label: '  ' }, 'x'] }))).toEqual({ labels: [], more: 0 })
    expect(mainReasons(null)).toEqual({ labels: [], more: 0 })
  })

  it('reasonLines: every reason with its detail, in the server\'s order', () => {
    expect(reasonLines(atRisk({ signals: [noShow, quiet] }))).toEqual([
      { key: 'no_show', label: 'No-show pattern', detail: '3 no-shows in 30 days', critical: false },
      { key: 'gone_quiet', label: 'Gone quiet', detail: 'No class in 21 days', critical: true },
    ])
    expect(reasonLines({})).toEqual([])
  })

  it('membershipLine: plan, monthly value and renewal, each only when known', () => {
    expect(membershipLine(atRisk())).toBe('Unlimited · €89/mo · renews in 5d')
    expect(membershipLine(atRisk({ membershipPlan: null, membershipStatus: 'credit_member', monthlyValueCents: 0, daysToRenewal: null }))).toBe('credit member')
    expect(membershipLine({})).toBe('')
  })
})

describe('row views', () => {
  it('an at-risk row: name, tier, the main reasons, last class, last contacted', () => {
    const view = atRiskRowView(atRisk({ lastContacted: { action: 'contacted', at: new Date(NOW - 3 * DAY).toISOString() } }), NOW)
    expect(view).toEqual({
      kind: 'at_risk',
      contactId: C1,
      name: 'Member One',
      tier: { label: 'High', tone: 'red' },
      reasons: ['Gone quiet', 'No-show pattern'],
      moreReasons: 0,
      attended: 'Last class 21d ago',
      contacted: 'Contacted 3 days ago',
    })
  })

  it('an at-risk row with little on it still has a name', () => {
    const view = atRiskRowView({ contactId: C1, signals: [] }, NOW)
    expect(view).toMatchObject({ name: 'Member', tier: { label: 'Low' }, reasons: [], attended: null, contacted: null })
  })

  it('a payment-failed row: name, what is owed, how long, attendance, last contacted', () => {
    expect(paymentFailedRowView(debt(), NOW)).toEqual({
      kind: 'payment_failed',
      contactId: C2,
      name: 'Member Two',
      owed: '€89 owed',
      overdue: '12d overdue',
      attended: 'Still training: last class 5d ago',
      contacted: null,
    })
    expect(paymentFailedRowView(debt({ daysOverdue: null, daysSinceAttended: null, amountUnknown: true }), NOW)).toMatchObject({
      owed: 'amount not available from un1t.online', overdue: null, attended: 'No class history',
    })
  })

  it('rowAccessibilityLabel reads the whole row and says what a tap does', () => {
    expect(rowAccessibilityLabel(atRiskRowView(atRisk({ signals: [noShow, cliff, quiet] }), NOW)))
      .toBe('Member One. High risk. Gone quiet, No-show pattern. and 1 more. Last class 21d ago. Opens actions.')
    expect(rowAccessibilityLabel(paymentFailedRowView(debt(), NOW)))
      .toBe('Member Two. payment failed. €89 owed. 12d overdue. Still training: last class 5d ago. Opens actions.')
  })
})

describe('canRemindAt', () => {
  it('only where the reminder route can read the debt', () => {
    expect(canRemindAt('glofox')).toBe(true)
    expect(canRemindAt('un1t_online')).toBe(true)
    expect(canRemindAt('manual')).toBe(false)
    expect(canRemindAt(null)).toBe(false)
    expect(canRemindAt(undefined)).toBe(false)
  })
})

describe('radarRowActions', () => {
  const base = { source: 'glofox', outreachAvailable: true, canOpenContact: true }

  it('an at-risk row: WhatsApp, contacted, task, snooze, open contact; no payment reminder without the signal', () => {
    expect(radarRowActions({ ...base, kind: 'at_risk', row: atRisk() }))
      .toEqual(['outreach_sent', 'contacted', 'task_assigned', 'snoozed', 'open_contact'])
  })

  it('an at-risk row with the payment_slipping signal also gets the payment reminder', () => {
    expect(radarRowActions({ ...base, kind: 'at_risk', row: atRisk({ signals: [quiet, slipping] }) }))
      .toEqual(['outreach_sent', 'contacted', 'task_assigned', 'payment_reminder', 'snoozed', 'open_contact'])
    expect(radarRowActions({ ...base, source: 'un1t_online', kind: 'at_risk', row: atRisk({ signals: [slipping] }) }))
      .toContain('payment_reminder')
  })

  it('the signal is not enough at a studio whose source the reminder route cannot read', () => {
    for (const source of [null, undefined, 'manual', '']) {
      expect(radarRowActions({ ...base, source, kind: 'at_risk', row: atRisk({ signals: [slipping] }) })).not.toContain('payment_reminder')
    }
  })

  it('a payment-failed row: the reminder on every row, and never a snooze (a debt does not snooze)', () => {
    expect(radarRowActions({ ...base, source: 'un1t_online', kind: 'payment_failed', row: debt() }))
      .toEqual(['outreach_sent', 'contacted', 'task_assigned', 'payment_reminder', 'open_contact'])
    expect(radarRowActions({ ...base, source: null, kind: 'payment_failed', row: debt() })).not.toContain('payment_reminder')
  })

  it('WhatsApp is hidden only when the answer said there is no number; unknown keeps it', () => {
    expect(radarRowActions({ ...base, outreachAvailable: false, kind: 'at_risk', row: atRisk() })).not.toContain('outreach_sent')
    expect(radarRowActions({ ...base, outreachAvailable: false, kind: 'payment_failed', row: debt() })).not.toContain('outreach_sent')
    expect(radarRowActions({ ...base, outreachAvailable: null, kind: 'at_risk', row: atRisk() })).toContain('outreach_sent')
    expect(radarRowActions({ ...base, outreachAvailable: undefined, kind: 'at_risk', row: atRisk() })).toContain('outreach_sent')
  })

  it('Open contact only for a person who may open contacts on the phone', () => {
    expect(radarRowActions({ ...base, canOpenContact: false, kind: 'at_risk', row: atRisk() })).not.toContain('open_contact')
    expect(radarRowActions({ ...base, canOpenContact: undefined, kind: 'at_risk', row: atRisk() })).not.toContain('open_contact')
    expect(radarRowActions({ ...base, canOpenContact: 'yes', kind: 'at_risk', row: atRisk() })).not.toContain('open_contact')
  })

  it('never offers anything the phone may not post, on any row', () => {
    const allowed = new Set([...PHONE_RADAR_ACTIONS, 'open_contact'])
    for (const kind of ['at_risk', 'payment_failed']) {
      for (const source of ['glofox', 'un1t_online', null]) {
        const offered = radarRowActions({ kind, source, outreachAvailable: true, canOpenContact: true, row: atRisk({ signals: [slipping, quiet] }) })
        expect(offered.filter((a) => !allowed.has(a))).toEqual([])
        expect(new Set(offered).size).toBe(offered.length)
      }
    }
  })

  it('a row of no known kind gets nothing', () => {
    expect(radarRowActions({ ...base, kind: 'winback', row: atRisk() })).toEqual([])
    expect(radarRowActions()).toEqual([])
  })
})

describe('radarActionConfirm', () => {
  it('asks before the two actions that send the member something', () => {
    expect(radarActionConfirm('outreach_sent', { name: 'Member One', templateName: 'check_in' })).toEqual({
      title: 'Send this WhatsApp?',
      message: 'Member One will get the "check_in" template now. A sent message cannot be taken back.',
      confirm: 'Send',
    })
    const reminder = radarActionConfirm('payment_reminder', { name: 'Member Two' })
    expect(reminder.title).toBe('Send payment reminders?')
    expect(reminder.message).toContain('Member Two')
    expect(reminder.confirm).toBe('Send')
  })

  it('asks nothing for an action that sends nothing', () => {
    for (const action of ['contacted', 'task_assigned', 'snoozed', 'open_contact']) expect(radarActionConfirm(action, { name: 'Member One' })).toBeNull()
  })

  it('every action that is confirmed is one the phone posts, and both senders are confirmed', () => {
    const confirmed = PHONE_RADAR_ACTIONS.filter((a) => radarActionConfirm(a, { name: 'x', templateName: 't' }))
    expect(confirmed.sort()).toEqual(['outreach_sent', 'payment_reminder'])
  })
})

describe('radarActionOutcome', () => {
  it('a success says what was done', () => {
    expect(radarActionOutcome('contacted', { success: true, data: { action: 'contacted' } })).toEqual({ ok: true, message: 'Logged as contacted' })
    expect(radarActionOutcome('task_assigned', { success: true, data: {} })).toEqual({ ok: true, message: 'Follow-up task created' })
    expect(radarActionOutcome('outreach_sent', { success: true, data: {} })).toEqual({ ok: true, message: 'WhatsApp template sent' })
    expect(radarActionOutcome('payment_reminder', { success: true, data: { action: 'payment_reminder' } })).toEqual({ ok: true, message: 'Payment reminders started' })
    expect(radarActionOutcome('snoozed', { success: true, data: {} })).toEqual({ ok: true, message: 'Snoozed for 14 days' })
  })

  it('already_enrolled on a payment reminder is a success, said plainly', () => {
    const res = { success: true, data: { action: 'payment_reminder', already_enrolled: true, refreshed: 1 } }
    expect(radarActionOutcome('payment_reminder', res)).toEqual({ ok: true, message: ALREADY_REMINDED })
    expect(ALREADY_REMINDED).toMatch(/already/)
    // only on a payment reminder, and only the server's own true
    expect(radarActionOutcome('contacted', { success: true, data: { already_enrolled: true } }).message).toBe('Logged as contacted')
    expect(radarActionOutcome('payment_reminder', { success: true, data: { already_enrolled: 'yes' } }).message).toBe('Payment reminders started')
  })

  it("a failure carries the server's own words", () => {
    const refusal = { success: false, status: 409, error: "This member isn't behind on payment, so no reminder was sent." }
    expect(radarActionOutcome('payment_reminder', refusal)).toEqual({ ok: false, message: refusal.error })
    expect(radarActionOutcome('outreach_sent', { success: false, status: 409, error: 'No WhatsApp number is switched on at Studio A.' }))
      .toEqual({ ok: false, message: 'No WhatsApp number is switched on at Studio A.' })
    expect(radarActionOutcome('contacted', { success: false, transport: true, error: 'Network error: offline' }).message).toBe('Network error: offline')
  })

  it('a failure with no words still says something, and no answer is a failure', () => {
    for (const res of [{ success: false }, { success: false, error: '  ' }, null, undefined, {}]) {
      const outcome = radarActionOutcome('contacted', res)
      expect(outcome.ok).toBe(false)
      expect(outcome.message.length).toBeGreaterThan(10)
    }
  })
})

describe('the capped list', () => {
  const rows = (n) => Array.from({ length: n }, (_, i) => ({ contactId: `c${i}` }))

  it('keeps the server\'s order and cuts at the cap', () => {
    expect(RADAR_LIST_CAP).toBe(25)
    expect(capRows(rows(3))).toEqual({ shown: rows(3), more: 0 })
    expect(capRows(rows(25)).more).toBe(0)
    const capped = capRows(rows(40))
    expect(capped.shown.map((r) => r.contactId)).toEqual(rows(25).map((r) => r.contactId))
    expect(capped.more).toBe(15)
    expect(capRows(rows(5), 2)).toEqual({ shown: rows(2), more: 3 })
    expect(capRows(undefined)).toEqual({ shown: [], more: 0 })
  })

  it('moreLine says how many are left and where the full list is', () => {
    expect(moreLine(15)).toBe('15 more at risk. The full list is on the web radar.')
    expect(moreLine(1, 'payment_failed')).toBe('1 more with a failed payment. The full list is on the web radar.')
    expect(moreLine(0)).toBeNull()
    expect(moreLine(undefined)).toBeNull()
  })

  it('snoozedLine', () => {
    expect(snoozedLine(1)).toBe('1 member snoozed and hidden.')
    expect(snoozedLine(3)).toBe('3 members snoozed and hidden.')
    expect(snoozedLine(0)).toBeNull()
    expect(snoozedLine(undefined)).toBeNull()
  })
})

describe('radarListFromAnswer', () => {
  const answer = (over = {}) => ({
    success: true,
    data: { radar: [atRisk()], summary: { snoozed: 2, atRisk: 3 } },
    source: 'glofox', dataAsOf: null, dataAsOfZone: null, outreachAvailable: true,
    ...over,
  })

  it('reads the rows from data and the source and outreach flag from beside it', () => {
    expect(radarListFromAnswer(answer())).toEqual({
      success: true,
      data: { available: true, radar: [atRisk()], pinned: [], snoozed: 2, source: 'glofox', outreachAvailable: true },
    })
  })

  it('carries the pinned payment-failed rows where the answer has them', () => {
    const res = radarListFromAnswer(answer({ data: { radar: [], pinned: [debt()], summary: {} }, source: 'un1t_online' }))
    expect(res.data).toMatchObject({ radar: [], pinned: [debt()], snoozed: 0, source: 'un1t_online' })
  })

  it('outreach is unavailable only on the answer\'s own false; null (unknown) keeps it', () => {
    expect(radarListFromAnswer(answer({ outreachAvailable: false })).data.outreachAvailable).toBe(false)
    expect(radarListFromAnswer(answer({ outreachAvailable: null })).data.outreachAvailable).toBe(true)
    const { outreachAvailable: _gone, ...older } = answer()
    expect(radarListFromAnswer(older).data.outreachAvailable).toBe(true)
  })

  it('a studio with no membership data (data null) is available false with no rows', () => {
    expect(radarListFromAnswer({ success: true, data: null, unavailable: 'memberships' })).toEqual({
      success: true,
      data: { available: false, radar: [], pinned: [], snoozed: 0, source: null, outreachAvailable: true },
    })
  })

  it('a row with no contact id cannot be acted on and is left out', () => {
    const res = radarListFromAnswer(answer({ data: { radar: [atRisk(), { name: 'No id' }, null, atRisk({ contactId: '  ' })], pinned: 'x' } }))
    expect(res.data.radar).toEqual([atRisk()])
    expect(res.data.pinned).toEqual([])
    expect(res.data.snoozed).toBe(0)
  })

  it('no source is null, so no payment reminder is offered', () => {
    const { source: _gone, ...noSource } = answer()
    expect(radarListFromAnswer(noSource).data.source).toBeNull()
  })

  it("the route's fetch_failed code becomes the phone's own sentence", () => {
    expect(radarListFromAnswer({ success: false, status: 500, error: 'fetch_failed' })).toEqual({ success: false, error: LIST_LOAD_FAILED, status: 500 })
    expect(radarListFromAnswer({ success: false })).toEqual({ success: false, error: LIST_LOAD_FAILED })
    expect(radarListFromAnswer(undefined)).toEqual({ success: false, error: LIST_LOAD_FAILED })
  })

  it('a refusal says the access is gone, and keeps its status for the screen', () => {
    expect(radarListFromAnswer({ success: false, status: 403, error: 'Forbidden' })).toEqual({ success: false, error: LIST_FORBIDDEN, status: 403 })
  })

  it('a dropped connection keeps the words api() gave it', () => {
    expect(radarListFromAnswer({ success: false, transport: true, error: 'Network error: offline' }))
      .toEqual({ success: false, error: 'Network error: offline', transport: true })
  })
})

describe('templates', () => {
  const tpl = (over = {}) => ({ name: 'check_in', language: 'en', bodyText: 'Hi {{1}}, we have missed you.', varCount: 1, sendable: true, ...over })

  it('the picker lists only what the route marks sendable', () => {
    const list = [tpl(), tpl({ name: 'two_vars', sendable: false }), tpl({ name: 'truthy', sendable: 'yes' }), tpl({ name: '' }), null]
    expect(sendableTemplates(list).map((t) => t.name)).toEqual(['check_in'])
    expect(sendableTemplates(undefined)).toEqual([])
    expect(sendableTemplates('x')).toEqual([])
  })

  it('the preview is the body as stored, with a note when it has a variable', () => {
    expect(templatePreview(tpl())).toEqual({
      name: 'check_in', body: 'Hi {{1}}, we have missed you.', note: "{{1}} becomes the member's first name.",
    })
    expect(templatePreview(tpl({ bodyText: 'Your studio has news.', varCount: 0 }))).toEqual({
      name: 'check_in', body: 'Your studio has news.', note: null,
    })
    expect(templatePreview(tpl({ bodyText: '', varCount: 0 })).body).toBe('This template has no body text.')
  })
})

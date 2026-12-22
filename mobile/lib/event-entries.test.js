import { describe, it, expect } from 'vitest'
import {
  canManageEntries, entryName, entryHeadcount, entryLeadEmail, soloName, soloPaymentChip, listLoadError, ENTRIES_CAP_NOTE, waveText, entryStatusChip, entryHasPayment,
  entryActions, cancelConfirm, moveConfirm, moveNotifyLabel, placeConfirm, NO_REFUND_LINE,
  refusalReason, cancelOutcome, moveOutcome, placeOutcome,
  moveChoices, OTHER_DATES_NOTE, buildEntriesView, soloCount, solosHeading, buildSolosView, teamsForSolo,
} from './event-entries'

// What api() hands a screen: the server's envelope, or one api() minted.
const NETWORK = { success: false, transport: true, error: 'Network error: TypeError: Network request failed' }
const HTML_502 = { success: false, transport: true, status: 502, error: 'Non-JSON response (502)' }

const W1 = { id: 'w1', start_time: '09:00:00', label: 'Wave A' }
const W2 = { id: 'w2', start_time: '10:30:00', label: null }
const member = (name, role = 'member', email = null) => ({ id: `m-${name}`, name, role, email })
const team = (over = {}) => ({
  id: 'r-team', status: 'confirmed', wave_id: 'w1', wave: W1, looking_for_team: false, lapsed: false,
  teams: { id: 't1', name: 'The Examples', size: 2, team_members: [member('Alex Example', 'captain', 'alex@example.test'), member('Sam Example')] },
  payment: { id: 'p1', status: 'completed' }, lead_name: 'Alex Example',
  contact: { first_name: 'Alex', last_name: 'Example', email: 'alex@example.test' },
  ...over,
})
const single = (over = {}) => team({
  id: 'r-one', teams: { id: 't2', name: 'Jo Example', size: 1, team_members: [member('Jo Example', 'captain', 'jo@example.test')] },
  lead_name: 'Jo Example', contact: { first_name: 'Jo', last_name: 'Example', email: 'jo@example.test' }, ...over,
})
const solo = (over = {}) => single({
  id: 'r-solo', looking_for_team: true,
  teams: { id: 't3', name: 'Pat Example (looking for a team)', size: 1, team_members: [member('Pat Example', 'captain', 'pat@example.test')] },
  lead_name: 'Pat Example', contact: { first_name: 'Pat', last_name: 'Example', email: 'pat@example.test' }, ...over,
})

describe('canManageEntries — the web\'s manager roles', () => {
  it('managers, head coaches, owners and masters', () => {
    for (const role of ['master', 'owner', 'manager', 'head_coach']) expect(canManageEntries({ role })).toBe(true)
  })
  it('nobody else, and nobody when the profile is missing', () => {
    for (const p of [{ role: 'staff' }, { role: 'coach' }, {}, null, undefined]) expect(canManageEntries(p)).toBe(false)
  })
})

describe('reading an entry', () => {
  it('a team is called by its name, one person by theirs', () => {
    expect(entryName(team())).toBe('The Examples')
    expect(entryName(single())).toBe('Jo Example')
    expect(entryName(solo())).toBe('Pat Example')
    expect(entryName({ id: 'x' })).toBe('Entry')
    expect(entryName(null)).toBe('Entry')
  })
  it('counts the roster, then the team size, then one', () => {
    expect(entryHeadcount(team())).toBe(2)
    expect(entryHeadcount({ teams: { size: 4 } })).toBe(4)
    expect(entryHeadcount({})).toBe(1)
    expect(entryHeadcount(undefined)).toBe(1)
  })
  it('a start time is printed as stored', () => {
    expect(waveText(W1)).toBe('Wave A · 09:00')
    expect(waveText(W2)).toBe('10:30')
    expect(waveText({ label: '09:00', start_time: '09:00:00' })).toBe('09:00')
    expect(waveText(null)).toBe('')
  })
  it('a solo is named as the staff web names them', () => {
    expect(soloName(solo())).toBe('Pat Example')
    expect(soloName({ contact: { first_name: 'Pat', last_name: 'Example' } })).toBe('Pat Example')
    expect(soloName({})).toBe('Unnamed entrant')
  })
  it('every status is said in words', () => {
    expect(entryStatusChip(team())).toEqual({ label: 'Confirmed', tone: 'ok' })
    expect(entryStatusChip(team({ status: 'pending_payment' })).label).toBe('Awaiting payment')
    expect(entryStatusChip(team({ status: 'pending_payment', lapsed: true })).label).toBe('Lapsed (unpaid)')
    expect(entryStatusChip(team({ status: 'cancelled' })).label).toBe('Cancelled')
    expect(entryStatusChip(solo({ status: 'placed' })).label).toBe('Placed in a team')
    expect(entryStatusChip(solo()).label).toBe('Looking for a team')
    expect(entryStatusChip(team({ status: 'no_show' })).label).toBe('No show')
    expect(entryStatusChip(team({ status: 'on_hold' })).label).toBe('on hold')
    expect(entryStatusChip({}).label).toBe('Unknown')
  })
})

describe('entryActions — what an entry offers', () => {
  const manager = { canManage: true }
  it('offers nothing to someone who is not a manager', () => {
    expect(entryActions(team())).toEqual({ move: false, cancel: false, why: 'Moving and cancelling entries is for managers.' })
    expect(entryActions(team(), { canManage: false }).cancel).toBe(false)
  })
  it('a confirmed entry can be moved and cancelled', () => {
    expect(entryActions(team(), manager)).toEqual({ move: true, cancel: true, why: null })
    expect(entryActions(solo(), manager)).toEqual({ move: true, cancel: true, why: null })
  })
  it('an unpaid entry can be cancelled, not moved, and says why', () => {
    const a = entryActions(team({ status: 'pending_payment' }), manager)
    expect(a.move).toBe(false)
    expect(a.cancel).toBe(true)
    expect(a.why).toMatch(/cannot be moved until it is paid/)
  })
  it('a placed solo\'s own entry offers nothing', () => {
    const a = entryActions(solo({ status: 'placed', placed_into_registration_id: 'r-team' }), manager)
    expect(a.move).toBe(false)
    expect(a.cancel).toBe(false)
    expect(a.why).toMatch(/Placed in a team/)
  })
  it('a cancelled entry, a no-show and an unknown status offer nothing', () => {
    expect(entryActions(team({ status: 'cancelled' }), manager)).toMatchObject({ move: false, cancel: false, why: 'This entry is already cancelled.' })
    expect(entryActions(team({ status: 'no_show' }), manager)).toMatchObject({ move: false, cancel: false })
    expect(entryActions(team({ status: 'whatever' }), manager)).toMatchObject({ move: false, cancel: false })
    expect(entryActions(null, manager)).toEqual({ move: false, cancel: false, why: null })
  })
})

describe('the confirm step', () => {
  it('cancel names the entry, the effect, no refund and no message', () => {
    const c = cancelConfirm(team())
    expect(c.title).toBe("Cancel The Examples's entry?")
    expect(c.lines).toEqual([
      'The Examples · 2 people · Wave A · 09:00',
      'alex@example.test',
      'Their place is freed. The entry and its payment record are kept.',
      'This does not refund them. Refund from Orders on the web.',
      'No message is sent to them about this. Tell them yourself.',
      'This cannot be undone from the app.',
    ])
    expect(c.confirmLabel).toBe('Cancel entry')
    expect(c.backLabel).toBe('Keep entry')
    expect(c.destructive).toBe(true)
  })

  it('the no-refund line is there only when a payment is recorded', () => {
    expect(NO_REFUND_LINE).toBe('This does not refund them. Refund from Orders on the web.')
    expect(entryHasPayment(team())).toBe(true)
    for (const payment of [null, undefined, { status: 'pending' }, { status: 'failed' }]) {
      const reg = team({ payment })
      expect(entryHasPayment(reg)).toBe(false)
      expect(cancelConfirm(reg).lines).not.toContain(NO_REFUND_LINE)
    }
  })

  it('the refund line is on a cancel only: a move keeps the payment, so there is nothing to refund', () => {
    expect(cancelConfirm(team()).lines).toContain(NO_REFUND_LINE)
    expect(moveConfirm(team(), { text: '10:30' }).lines).not.toContain(NO_REFUND_LINE)
    expect(moveConfirm(team(), { text: '10:30' }).lines.join(' ')).toContain('Nothing is charged or refunded.')
    expect(placeConfirm(solo(), team()).lines).not.toContain(NO_REFUND_LINE)
  })

  it('the lead\'s email sits under the name, so two entries in one name can be told apart', () => {
    expect(entryLeadEmail(team())).toBe('alex@example.test')
    expect(entryLeadEmail({ contact: { email: 'c@example.test' } })).toBe('c@example.test')
    expect(entryLeadEmail({ payment: { contact_email: 'p@example.test' } })).toBe('p@example.test')
    expect(entryLeadEmail({})).toBeNull()
    const twin = team({ teams: { ...team().teams, team_members: [member('Alex Example', 'captain', 'alex.two@example.test')] } })
    expect(cancelConfirm(twin).lines[1]).toBe('alex.two@example.test')
    expect(moveConfirm(twin, { text: '10:30' }).lines[1]).toBe('alex.two@example.test')
    expect(placeConfirm(solo(), team()).lines[0]).toBe('pat@example.test')
    // No email on record: no empty line.
    const none = team({ contact: null, teams: { name: 'The Examples', size: 2, team_members: [member('Alex Example', 'captain'), member('Sam Example')] } })
    expect(cancelConfirm(none).lines[1]).toBe('Their place is freed. The entry and its payment record are kept.')
  })

  it('no confirm ever promises a refund', () => {
    const all = [cancelConfirm(team()), moveConfirm(team(), { text: '10:30' }), placeConfirm(solo(), team())]
    for (const c of all) expect(c.lines.join(' ')).not.toMatch(/will be refunded|is refunded|refund is made/i)
  })

  it('move names the entry, both times, that no money moves and who is emailed', () => {
    const c = moveConfirm(team(), { text: '10:30', left: 3 }, { notify: true, leadFirstName: 'Alex' })
    expect(c.title).toBe('Move The Examples to 10:30?')
    expect(c.lines).toEqual([
      'The Examples · 2 people · Wave A · 09:00',
      'alex@example.test',
      'From Wave A · 09:00 to 10:30.',
      'The entry, its people and its payment move together. Nothing is charged or refunded.',
      'Alex is emailed the new tickets and QR codes.',
    ])
    expect(c.confirmLabel).toBe('Move entry')
    expect(c.backLabel).toBe("Don't move")
  })

  it('move says when no email goes, and who to tell', () => {
    expect(moveConfirm(team(), { text: '10:30' }, { notify: false, leadFirstName: 'Alex' }).lines.at(-1)).toBe('No email is sent. Tell Alex yourself.')
    expect(moveConfirm(team(), { text: '10:30' }, { notify: false }).lines.at(-1)).toBe('No email is sent. Tell the customer yourself.')
    expect(moveConfirm(team(), { text: '10:30' }, { notify: true }).lines.at(-1)).toBe('The customer is emailed the new tickets and QR codes.')
    expect(moveNotifyLabel('Alex')).toBe('Email Alex the new tickets and QR codes')
    expect(moveNotifyLabel(null)).toBe('Email the customer the new tickets and QR codes')
  })

  it('a full time is said before "Move anyway"', () => {
    const c = moveConfirm(team(), { text: '10:30', left: 0 }, { force: true })
    expect(c.confirmLabel).toBe('Move anyway')
    expect(c.lines).toContain('That time is full (0 left). Moving anyway puts it over its limit.')
    expect(moveConfirm(team(), { text: '10:30', left: null }, { force: true }).lines).toContain('That time is full. Moving anyway puts it over its limit.')
  })

  it('place names the person and the team, the email, and that it cannot be undone', () => {
    const c = placeConfirm(solo(), team())
    expect(c.title).toBe('Place Pat Example in The Examples?')
    expect(c.lines).toEqual([
      'pat@example.test',
      'They join this team and check in with it.',
      'Their payment stays on their own entry. Nothing is charged or refunded.',
      'They are emailed which team they are in, where their email settings allow it.',
      'This cannot be undone: there is no way to un-place someone yet.',
    ])
    expect(c.confirmLabel).toBe('Place in team')
  })

  it('place into a team at another time says so first', () => {
    const c = placeConfirm(solo(), team({ wave_id: 'w2', wave: W2 }))
    expect(c.lines[1]).toBe('Pat Example booked Wave A · 09:00, but this team runs at 10:30. They will run with the team.')
    expect(c.confirmLabel).toBe('Place anyway')
  })
})

describe('answers — success only when the server says so', () => {
  it('cancel: done, already, refused, failed, unknown', () => {
    expect(cancelOutcome({ success: true, already_cancelled: false }, { name: 'The Examples' })).toEqual({
      kind: 'done', tone: 'ok', title: "The Examples's entry cancelled", detail: 'Their place is freed. No refund was made and no message was sent.',
    })
    expect(cancelOutcome({ success: true, already_cancelled: true }, { name: 'The Examples' })).toMatchObject({ kind: 'already', tone: 'warn', title: 'Already cancelled' })
    expect(cancelOutcome({ success: false, status: 409, error: 'has_placed_solos', message: '2 placed entrants point at this team; un-place them first.', placed_count: 2 })).toEqual({
      kind: 'refused', tone: 'bad', title: 'Not cancelled', detail: '2 placed entrants point at this team; un-place them first.',
    })
    expect(cancelOutcome({ success: false, status: 409, error: 'not_active', message: 'This entrant has been placed in a team.' }).detail).toBe('This entrant has been placed in a team.')
    expect(cancelOutcome({ success: false, status: 403, error: 'Forbidden' }).detail).toMatch(/for managers/)
    expect(cancelOutcome({ success: false, status: 404, error: 'Not found' }).detail).toMatch(/not found/i)
    expect(cancelOutcome({ success: false, status: 401, error: 'Unauthorized' }).detail).toMatch(/signed out/)
  })

  it('no answer is never a success and never a certain failure', () => {
    for (const res of [null, undefined, NETWORK, HTML_502]) {
      for (const o of [cancelOutcome(res, { name: 'A' }), moveOutcome(res, { name: 'A' }), placeOutcome(res, { name: 'A' })]) {
        expect(o.kind).toBe('unknown')
        expect(o.title).toBe('No answer')
        expect(o.detail).toMatch(/may or may not/)
        expect(o.tone).toBe('bad')
      }
    }
  })

  it('a 5xx on a write with no words of the route\'s own is no answer, not a certain failure', () => {
    const silent = [
      { success: false, status: 500, error: 'Internal server error' },
      { success: false, status: 500, error: 'Could not cancel the registration. Try again.' },
      { success: false, status: 502 },
      { success: false, status: 504, error: 'write_failed', message: '   ' },
    ]
    for (const res of silent) {
      for (const o of [cancelOutcome(res, { name: 'A' }), moveOutcome(res, { name: 'A' }), placeOutcome(res, { name: 'A' })]) {
        expect(o, JSON.stringify(res)).toMatchObject({ kind: 'unknown', tone: 'bad', title: 'No answer' })
        expect(o.detail).toMatch(/may or may not .*Check the list/)
      }
    }
    // The route's own message on a 5xx is the route speaking: that stands.
    const spoke = { success: false, status: 500, error: 'write_failed', message: 'The move could not be saved. Nothing changed. Try again.' }
    expect(cancelOutcome(spoke)).toMatchObject({ kind: 'failed', title: 'Could not cancel', detail: spoke.message })
    expect(moveOutcome(spoke)).toMatchObject({ kind: 'failed', title: 'Could not move', detail: spoke.message })
    expect(placeOutcome(spoke)).toMatchObject({ kind: 'failed', title: 'Could not place', detail: spoke.message })
    // A 4xx is always an answer.
    expect(cancelOutcome({ success: false, status: 409, error: 'not_active' }).kind).toBe('refused')
  })

  it('an answer that does not say success is not a success', () => {
    for (const res of [{}, { data: { move: {} } }, { success: 'true' }, { success: 1 }]) {
      expect(cancelOutcome(res).kind).not.toBe('done')
      expect(moveOutcome(res).kind).not.toBe('done')
      expect(placeOutcome(res).kind).not.toBe('done')
    }
  })

  it('a refusal shows the server\'s words, never its code', () => {
    expect(refusalReason({ success: false, status: 400, error: 'checked_in', message: 'Someone on this entry has already checked in or raced, so it cannot move.' }, 'x')).toBe('Someone on this entry has already checked in or raced, so it cannot move.')
    expect(refusalReason({ success: false, status: 400, error: 'checked_in' }, 'That entry could not be moved.')).toBe('That entry could not be moved.')
    expect(refusalReason({ success: false, status: 400, error: 'Wave does not belong to this race.' }, 'x')).toBe('Wave does not belong to this race.')
  })

  it('move: emailed, not emailed, and moved-but-the-email-failed', () => {
    expect(moveOutcome({ success: true, data: { notified: true } }, { name: 'The Examples', to: '10:30', notify: true })).toEqual({
      kind: 'done', tone: 'ok', title: 'The Examples moved to 10:30', detail: 'They were emailed the new tickets. Nothing was charged or refunded.',
    })
    expect(moveOutcome({ success: true, data: { notified: false } }, { name: 'The Examples', to: '10:30', notify: false })).toMatchObject({ kind: 'done', tone: 'ok', detail: 'No email was sent. Nothing was charged or refunded.' })
    expect(moveOutcome({ success: true, data: { notified: false } }, { name: 'The Examples', to: '10:30', notify: true })).toEqual({
      kind: 'done_not_emailed', tone: 'warn', title: 'The Examples moved to 10:30', detail: 'The customer could not be emailed; tell them yourself.',
    })
    // An answer with no word on the email is not read as "emailed".
    expect(moveOutcome({ success: true }, { notify: true }).kind).toBe('done_not_emailed')
  })

  it('move: a full time is its own answer, with the places the server gave', () => {
    const o = moveOutcome({ success: false, status: 409, error: 'wave_full', message: 'That time is full.', spots_left: 0 }, { name: 'The Examples' })
    expect(o).toMatchObject({ kind: 'wave_full', tone: 'warn', title: 'That time is full', spotsLeft: 0 })
    expect(o.detail).toMatch(/Nothing was moved \(0 left\)/)
    expect(moveOutcome({ success: false, status: 409, error: 'wave_full' }).spotsLeft).toBeNull()
  })

  it('move: other refusals and failures', () => {
    expect(moveOutcome({ success: false, status: 409, error: 'conflict', message: 'This entry changed while you were moving it. Reload and try again.' })).toMatchObject({ kind: 'refused', title: 'Not moved', detail: 'This entry changed while you were moving it. Reload and try again.' })
    expect(moveOutcome({ success: false, status: 500, error: 'write_failed', message: 'The move could not be saved. Nothing changed. Try again.' })).toMatchObject({ kind: 'failed', title: 'Could not move', detail: 'The move could not be saved. Nothing changed. Try again.' })
  })

  it('place: done, refused with the server\'s reason, failed', () => {
    expect(placeOutcome({ success: true, data: { placed: true } }, { name: 'Pat Example', team: 'The Examples' })).toMatchObject({ kind: 'done', tone: 'ok', title: 'Pat Example placed in The Examples' })
    expect(placeOutcome({ success: false, status: 409, error: 'already_placed', message: 'That entrant has already been placed in a team, possibly by someone else just now. Nothing was added. Reload to see where.' })).toMatchObject({ kind: 'refused', title: 'Not placed' })
    expect(placeOutcome({ success: false, status: 500, error: 'write_failed', message: 'The change could not be saved in full. Reload and check the teams before trying again.', stage: 'flip' })).toMatchObject({ kind: 'failed', title: 'Could not place', detail: 'The change could not be saved in full. Reload and check the teams before trying again.' })
  })
})

describe('moveChoices — other times of the same event only', () => {
  const targets = (over = {}) => ({
    success: true,
    data: {
      entry: { id: 'r-team', lead_first_name: 'Alex', headcount: 2 },
      source: { event_id: 'e1' },
      targets: [
        { id: 'e1', same_event: true, name: 'This event', waves: [{ id: 'w1', start_time: '09:00:00', label: 'Wave A', spots_left: 2, current: true }, { id: 'w2', start_time: '10:30:00', label: null, spots_left: 0, current: false }, { id: 'w3', start_time: '12:00:00', label: null, spots_left: null, current: false }] },
        { id: 'e2', same_event: false, name: 'Another date', price_gap_cents: 500, waves: [{ id: 'w9', start_time: '09:00:00', spots_left: 5 }] },
      ],
      ...over,
    },
  })

  it('lists this event\'s times, the current one marked, and never another date', () => {
    const c = moveChoices(targets())
    expect(c.state).toBe('ok')
    expect(c.eventId).toBe('e1')
    expect(c.leadFirstName).toBe('Alex')
    expect(c.times).toEqual([
      { id: 'w1', text: 'Wave A · 09:00', current: true, left: 2, hint: 'Current time' },
      { id: 'w2', text: '10:30', current: false, left: 0, hint: 'Full' },
      { id: 'w3', text: '12:00', current: false, left: null, hint: 'No limit' },
    ])
    expect(JSON.stringify(c)).not.toContain('w9')
  })

  it('says so when there is no other time, and where other dates are moved', () => {
    const onlyOther = moveChoices(targets({ targets: [{ id: 'e2', same_event: false, waves: [{ id: 'w9' }] }] }))
    // The answer cannot say why (one time only, past, or unpublished): one neutral line.
    expect(onlyOther).toEqual({ state: 'none', note: `No other time is available to move to. ${OTHER_DATES_NOTE}` })
    expect(onlyOther.note).not.toMatch(/This event has no other time/)
    expect(moveChoices(targets({ targets: [] })).state).toBe('none')
    expect(moveChoices(targets({ targets: [{ id: 'e1', same_event: true, waves: [{ id: 'w1', current: true }] }] })).state).toBe('none')
  })

  it('a failed read says why, in words', () => {
    expect(moveChoices(NETWORK)).toMatchObject({ state: 'failed' })
    expect(moveChoices(null).state).toBe('failed')
    expect(moveChoices({ success: false, status: 403, error: 'Forbidden' }).note).toMatch(/for managers/)
    expect(moveChoices({ success: false, status: 500, error: 'load_failed', message: 'The entry could not be read. Try again.' }).note).toBe('The entry could not be read. Try again.')
  })
})

describe('the lists', () => {
  const placed = solo({ id: 'r-placed', status: 'placed', placed_into_registration_id: 'r-team', lead_name: 'Kim Example', teams: { name: 'Kim Example (looking for a team)', size: 1, team_members: [member('Kim Example', 'captain', 'kim@example.test')] }, contact: { first_name: 'Kim', last_name: 'Example', email: 'kim@example.test' } })
  const all = [team(), single(), solo(), placed, team({ id: 'r-cancelled', status: 'cancelled', teams: { name: 'Gone Team', size: 2, team_members: [member('Lee Example', 'captain'), member('Max Example')] }, lead_name: 'Lee Example' })]

  it('buildEntriesView keeps the server\'s order and words each row', () => {
    const v = buildEntriesView(all)
    expect(v.total).toBe(5)
    expect(v.rows.map((r) => [r.name, r.sub, r.chip.label])).toEqual([
      ['The Examples', '2 people · Wave A · 09:00', 'Confirmed'],
      ['Jo Example', '1 person · Wave A · 09:00', 'Confirmed'],
      ['Pat Example', '1 person · Wave A · 09:00', 'Looking for a team'],
      ['Kim Example', '1 person · Wave A · 09:00', 'Placed in a team'],
      ['Gone Team', '2 people · Wave A · 09:00', 'Cancelled'],
    ])
    expect(v.rows[3].placedInto).toBe('The Examples')
    expect(v.rows[0].placedInto).toBeNull()
  })

  it('search finds a team, a person or an email, as plain text', () => {
    expect(buildEntriesView(all, { query: 'examples' }).rows.map((r) => r.id)).toEqual(['r-team'])
    expect(buildEntriesView(all, { query: 'sam' }).rows.map((r) => r.id)).toEqual(['r-team'])
    expect(buildEntriesView(all, { query: 'JO@EXAMPLE' }).rows.map((r) => r.id)).toEqual(['r-one'])
    expect(buildEntriesView(all, { query: '%' }).rows).toEqual([])
    expect(buildEntriesView(all, { query: 'nobody' }).total).toBe(5)
  })

  it('a list that is not one is empty, never a crash', () => {
    for (const v of [null, undefined, 'x', [null, {}, { status: 'confirmed' }]]) expect(buildEntriesView(v)).toEqual({ total: 0, capNote: null, rows: [] })
  })

  it('soloCount counts only solos still waiting; unknown is null, not zero', () => {
    expect(soloCount(all)).toBe(1)
    expect(soloCount([team(), placed])).toBe(0)
    expect(soloCount([solo({ status: 'pending_payment' }), solo({ status: 'cancelled' })])).toBe(0)
    expect(soloCount(null)).toBeNull()
    expect(soloCount(undefined)).toBeNull()
    expect(solosHeading(1)).toBe('1 solo entrant waiting')
    expect(solosHeading(3)).toBe('3 solo entrants waiting')
  })

  it('buildSolosView lists who is waiting and the confirmed teams they can join', () => {
    const other = team({ id: 'r-other', wave_id: 'w2', wave: W2, teams: { name: 'Late Team', size: 3, team_members: [member('A Example', 'captain'), member('B Example'), member('C Example')] } })
    const v = buildSolosView([...all, other, team({ id: 'r-unpaid', status: 'pending_payment' })])
    expect(v.solos.map((s) => [s.name, s.email, s.time, s.paid, s.paidOk])).toEqual([['Pat Example', 'pat@example.test', 'Wave A · 09:00', 'Confirmed', true]])
    // Confirmed entries that are not solos: never a cancelled, unpaid or placed row.
    expect(v.teams.map((t) => t.id)).toEqual(['r-team', 'r-one', 'r-other'])
    const split = teamsForSolo(v.solos[0], v.teams)
    expect(split.sameTime.map((t) => t.id)).toEqual(['r-team', 'r-one'])
    expect(split.otherTimes.map((t) => [t.id, t.time, t.people])).toEqual([['r-other', '10:30', 3]])
  })

  it('a solo\'s payment is said in words, never a raw status, and free is not called paid', () => {
    expect(soloPaymentChip(solo({ payment: null }))).toEqual({ label: 'No payment recorded', tone: 'warn' })
    expect(soloPaymentChip(solo({ payment: { status: 'pending' } })).label).toBe('Awaiting payment')
    for (const status of ['refunded', 'failed', 'expired', 'some_new_state', undefined]) {
      expect(soloPaymentChip(solo({ payment: { status } })).label).toBe('Payment not completed')
    }
    // The list sends no amount today: a completed payment may be a free place.
    expect(soloPaymentChip(solo())).toEqual({ label: 'Confirmed', tone: 'ok' })
    expect(soloPaymentChip(solo({ payment: { status: 'completed', amount_cents: 2500 } })).label).toBe('Paid')
    expect(soloPaymentChip(solo({ payment: { status: 'completed', amount_cents: 0 } })).label).toBe('Free')
    expect(buildSolosView([solo({ payment: { status: 'refunded' } })]).solos[0]).toMatchObject({ paid: 'Payment not completed', paidOk: false })
    expect(buildSolosView(null)).toEqual({ capNote: null, solos: [], teams: [] })
  })

  it('a list of exactly 1,000 entries says it may be cut short', () => {
    const many = Array.from({ length: 1000 }, (_, i) => single({ id: `r-${i}` }))
    expect(ENTRIES_CAP_NOTE).toBe('Showing the first 1,000 entries. Use Teams on the web for the rest.')
    expect(buildEntriesView(many).capNote).toBe(ENTRIES_CAP_NOTE)
    expect(buildEntriesView(many, { query: 'nobody' }).capNote).toBe(ENTRIES_CAP_NOTE)
    expect(buildSolosView(many).capNote).toBe(ENTRIES_CAP_NOTE)
    expect(buildEntriesView(many.slice(1)).capNote).toBeNull()
    expect(buildSolosView(many.slice(1)).capNote).toBeNull()
  })

  it('a failed list read never prints raw server text for a fault; a 4xx keeps the server\'s reason', () => {
    const fixed = 'Could not load entries. Pull down to try again.'
    for (const res of [null, undefined, NETWORK, HTML_502, { success: false, status: 500, error: 'relation "x" does not exist' }, { success: false, status: 503, message: 'upstream said no' }, { success: false, error: 'TypeError: boom' }]) {
      expect(listLoadError(res), JSON.stringify(res)).toBe(fixed)
    }
    expect(listLoadError(null, 'the list')).toBe('Could not load the list. Pull down to try again.')
    expect(listLoadError({ success: false, status: 403, error: 'Events feature is disabled at this location' })).toBe('Events feature is disabled at this location')
    expect(listLoadError({ success: false, status: 404, error: 'Not found' })).toBe('Not found')
    expect(listLoadError({ success: false, status: 401, error: 'Unauthorized' })).toMatch(/signed out/)
    expect(listLoadError({ success: false, status: 400, error: 'bad_request' })).toBe(fixed)
  })
})

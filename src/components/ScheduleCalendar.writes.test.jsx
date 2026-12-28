// @vitest-environment jsdom
//
// Every write the rota makes, pinned to the exact request: the address, the
// method and the whole body. Staff are paid by and turn up to what these
// send, so a change of looks must not change one of them. (Replace, offer,
// fill-usual and the block edit form have their own suites.)

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup, screen, fireEvent, act, waitFor, within } from '@testing-library/react'

const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }))
vi.mock('next/navigation', () => ({
  useRouter: () => nav,
  usePathname: () => '/schedule',
  useSearchParams: () => new URLSearchParams(),
}))

import ScheduleCalendar from '@/components/ScheduleCalendar'
import { answerQuestion, questionOpen } from '../../tests/helpers/rota-question.js'

vi.setConfig({ testTimeout: 20000 })
const WAIT = { timeout: 5000 }

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const mondayOf = (d) => { const m = new Date(d); m.setDate(m.getDate() - ((m.getDay() + 6) % 7)); m.setHours(0, 0, 0, 0); return m }
const plus = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x }
// The page works out its own week when it draws, so the test and the page must read the same day even
// when the run crosses midnight on a Sunday. Only the date is held; timers stay real.
vi.useFakeTimers({ toFake: ['Date'], now: new Date(2027, 0, 13, 12) })
const MONDAY = mondayOf(new Date())
const TODAY = iso(new Date())
const DATE = iso(MONDAY) > TODAY ? iso(MONDAY) : TODAY

const TEMPLATE = { id: 't1', name: 'Morning', start_time: '09:00', end_time: '12:00', active: true, max_coaches: 3 }
const on = (id, name, over = {}) => ({ id: `a-${id}`, profile_id: id, status: 'confirmed', start_time_override: null, end_time_override: null, partial_reason: null, profiles: { full_name: name }, ...over })
const MORNING = {
  id: 'b1', location_id: 'loc1', block_date: DATE, template_id: 't1', start_time: '09:00:00', end_time: '12:00:00',
  min_coaches: 1, max_coaches: 4, shift_templates: TEMPLATE, shift_assignments: [on('u2', 'Coach A')],
}
const EVENING = { ...MORNING, id: 'b2', start_time: '17:00:00', end_time: '20:00:00', shift_templates: { ...TEMPLATE, name: 'Evening' }, shift_assignments: [] }
const person = (id, full_name, role = 'staff') => ({ id, full_name, role, active: true, profile_locations: [{ location_id: 'loc1' }] })
const STAFF = [person('u1', 'Casey Manager', 'manager'), person('u2', 'Coach A'), person('u3', 'Coach B'), person('u4', 'Coach C')]
const MANAGER = { id: 'u1', role: 'manager', activeLocation: { id: 'loc1', name: 'Studio A' } }
const COACH = { id: 'u2', role: 'staff', activeLocation: { id: 'loc1', name: 'Studio A' } }

const CLASH = 'Coach B is on Lunch 11:30-13:00 at Studio B that day, overlapping this shift.'
const IMPACT = { blockCount: 2, periodProjectedEur: 0, monthProjectedTotalEur: 0, monthlyBudgetEur: 100, overBudget: false, staffingGaps: [] }

const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body })
// `answers`: one entry per write, in order; the last repeats.
let writes
function start({ user = MANAGER, answers = [reply({ success: true })], blocks = [MORNING, EVENING] } = {}) {
  writes = []
  global.fetch = vi.fn(async (url, init) => {
    const u = String(url)
    const method = init?.method || 'GET'
    if (method !== 'GET') {
      const body = init.body === undefined ? undefined : JSON.parse(init.body)
      if (body?.dry_run) { writes.push({ url: u, method, body }); return reply({ success: true, impact: IMPACT }) }
      const real = writes.filter((w) => !w.body?.dry_run).length
      writes.push({ url: u, method, body })
      return answers[Math.min(real, answers.length - 1)]
    }
    if (u.includes('/candidates')) return reply({}, 500) // the plain A to Z list
    if (u.includes('/api/schedule/blocks')) return reply({ success: true, data: blocks })
    if (u.includes('/api/schedule/templates')) return reply({ success: true, data: [TEMPLATE] })
    if (u.includes('/api/staff')) return reply({ success: true, data: STAFF })
    if (u.includes('contractor-spend') || u.includes('week-cost')) return reply({ success: true, data: null })
    return reply({ success: true, data: [] })
  })
  return act(async () => { render(<ScheduleCalendar user={user} />) })
}

// The person's answer to the question `trigger` raises. Returns its words.
async function answering(yes, trigger) {
  await trigger()
  const words = await answerQuestion(yes)
  expect(questionOpen()).toBeNull() // asked once
  return words
}

const click = (el) => act(async () => { fireEvent.click(el) })
const button = (name) => screen.getByRole('button', { name })
const openShift = (name = 'Morning') => click(button(new RegExp(`^Manage .*${name} shift,`)))
const more = async (name, role = 'menuitem') => {
  await click(button('More'))
  await click(screen.getByRole(role, { name }))
}
const settled = () => act(async () => { await new Promise((r) => setTimeout(r, 0)) })

beforeEach(() => { nav.push.mockClear() })
// No test may leave a question on screen that it did not answer.
afterEach(() => { const left = questionOpen(); cleanup(); expect(left).toBeNull() })

describe('putting coaches on a shift', () => {
  async function assign(names) {
    await openShift()
    await click(button(/Add coach/))
    for (const n of names) await click(await screen.findByRole('checkbox', { name: new RegExp(n) }))
    await click(button(/^Assign \d coach/))
  }

  it('one POST with every ticked coach, and no question', async () => {
    await start({ answers: [reply({ success: true, assigned: [{}, {}], skipped: [], warnings: [] })] })
    await assign(['Coach B', 'Coach C'])
    expect(writes).toEqual([{ url: '/api/schedule/blocks/b1/assignments', method: 'POST', body: { profile_ids: ['u3', 'u4'] } }])
  })

  const HELD = reply({ success: true, assigned: [{ profile_id: 'u4' }], skipped: [{ profile_id: 'u3', reason: 'clash', message: CLASH }], warnings: [] })

  it('a clash: yes sends the held coach alone, with confirm_clashes', async () => {
    await start({ answers: [HELD, reply({ success: true, assigned: [{ profile_id: 'u3' }], skipped: [], warnings: [] })] })
    const words = await answering(true, () => assign(['Coach B', 'Coach C']))
    expect(words).toContain(CLASH)
    expect(words).toContain('Assign anyway?')
    await waitFor(() => expect(writes).toHaveLength(2))
    expect(writes[1]).toEqual({ url: '/api/schedule/blocks/b1/assignments', method: 'POST', body: { profile_ids: ['u3'], confirm_clashes: true } })
  })

  it('a clash: no sends nothing more, and says who was skipped', async () => {
    await start({ answers: [HELD] })
    await answering(false, () => assign(['Coach B', 'Coach C']))
    expect(await screen.findByText(/Assigned 1 coach\. Coach B: skipped \(on another shift too close to this one\)/)).toBeTruthy()
    expect(writes).toHaveLength(1)
  })

  it('a refused save says so, keeps the picker, and changes nothing on the rota', async () => {
    await start({ answers: [reply({ error: 'The rota is locked' }, 400)] })
    await assign(['Coach B'])
    expect(await screen.findByText('The rota is locked')).toBeTruthy()
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(within(screen.getAllByTestId('shift-card')[0]).queryByText('Coach B')).toBeNull()
  })
})

describe('one coach onto several shifts', () => {
  async function bulk() {
    await more(/Select multiple/, 'menuitemcheckbox')
    await click(button(/^Select .*Morning shift,/))
    await click(button(/^Select .*Evening shift,/))
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'u3' } })
    await click(button('Assign to 2'))
  }

  it('one POST with the shifts and the coach', async () => {
    await start({ answers: [reply({ success: true, assigned: [{}, {}], skipped: [], warnings: [] })] })
    await bulk()
    expect(writes).toEqual([{ url: '/api/schedule/blocks/bulk-assign', method: 'POST', body: { block_ids: ['b1', 'b2'], profile_id: 'u3' } }])
    expect(await screen.findByText('2 assigned')).toBeTruthy()
  })

  const HELD = reply({ success: true, assigned: [{}], skipped: [{ block_id: 'b1', reason: 'clash', message: CLASH }], warnings: [] })

  it('a clash: yes sends the held shift alone, with confirm_clashes', async () => {
    await start({ answers: [HELD, reply({ success: true, assigned: [{}], skipped: [], warnings: [] })] })
    expect(await answering(true, bulk)).toContain(CLASH)
    await waitFor(() => expect(writes).toHaveLength(2))
    expect(writes[1].body).toEqual({ block_ids: ['b1'], profile_id: 'u3', confirm_clashes: true })
  })

  it('a clash: no sends nothing more', async () => {
    await start({ answers: [HELD] })
    await answering(false, bulk)
    expect(await screen.findByText('1 assigned · 1 skipped (1 clash)')).toBeTruthy()
    expect(writes).toHaveLength(1)
  })
})

describe('taking a coach off a shift', () => {
  const remove = async () => { await openShift(); await click(button('Remove Coach A from this shift')) }

  it('yes: DELETE for that assignment, with no body', async () => {
    await start()
    expect(await answering(true, remove)).toContain('Remove this coach from the shift?')
    await waitFor(() => expect(writes).toEqual([{ url: '/api/schedule/assignments/a-u2', method: 'DELETE', body: undefined }]))
  })

  it('no: nothing is sent', async () => {
    await start()
    await answering(false, remove)
    await settled()
    expect(writes).toEqual([])
  })

  it('a refusal says so and the coach stays on the shift', async () => {
    await start({ answers: [reply({ error: 'This shift has started' }, 409)] })
    await answering(true, remove)
    expect(await screen.findByText('This shift has started')).toBeTruthy()
    expect(screen.getAllByTestId('shift-card').some((card) => within(card).queryByText('Coach A'))).toBe(true)
  })
})

describe('one coach’s own times', () => {
  async function edit(from, to, reason) {
    await openShift()
    await click(button(/^(Adjust actual|Edit adjusted) times for Coach A/))
    const [s, e] = screen.getByRole('dialog').querySelectorAll('input[type="time"]')
    fireEvent.change(s, { target: { value: from } })
    fireEvent.change(e, { target: { value: to } })
    if (reason !== undefined) fireEvent.change(screen.getByPlaceholderText(/left early/), { target: { value: reason } })
    await click(button('Save'))
  }
  const URL = '/api/schedule/assignments/a-u2'

  it('sends the changed end, null for the time left alone, and the reason', async () => {
    await start()
    await edit('09:00', '11:00', ' left early ')
    expect(writes).toEqual([{ url: URL, method: 'PUT', body: { start_time_override: null, end_time_override: '11:00', partial_reason: 'left early' } }])
  })

  it('Clear override sends three nulls', async () => {
    await start({ blocks: [{ ...MORNING, shift_assignments: [on('u2', 'Coach A', { start_time_override: '10:00:00', partial_reason: 'late' })] }] })
    await openShift()
    await click(button(/^Edit adjusted times for Coach A/))
    await click(button('Clear override'))
    expect(writes).toEqual([{ url: URL, method: 'PUT', body: { start_time_override: null, end_time_override: null, partial_reason: null } }])
  })

  const CLASHED = reply({ success: false, code: 'shift_clash', error: CLASH }, 409)

  it('a clash: yes sends the same times with confirm_clashes', async () => {
    await start({ answers: [CLASHED, reply({ success: true })] })
    const words = await answering(true, () => edit('09:00', '13:00'))
    expect(words).toContain(CLASH)
    expect(words).toContain('Save anyway?')
    await waitFor(() => expect(writes).toHaveLength(2))
    expect(writes[1].body).toEqual({ start_time_override: null, end_time_override: '13:00', partial_reason: null, confirm_clashes: true })
  })

  it('a clash: no sends nothing more, says it was not saved and keeps the typed times', async () => {
    await start({ answers: [CLASHED] })
    await answering(false, () => edit('09:00', '13:00'))
    expect(await screen.findByText('Not saved: the new hours clash with another shift.')).toBeTruthy()
    expect(screen.getByRole('dialog').querySelectorAll('input[type="time"]')[1].value).toBe('13:00')
    expect(writes).toHaveLength(1)
  })
})

describe('adding and deleting a slot', () => {
  it('Add slot posts the studio, the template and the day', async () => {
    await start()
    await click(screen.getAllByRole('button', { name: /Add slot/ })[2])
    const dialog = screen.getByRole('dialog')
    fireEvent.change(within(dialog).getByRole('combobox'), { target: { value: 't1' } })
    await click(within(dialog).getByRole('button', { name: 'Add slot' }))
    expect(writes).toEqual([{ url: '/api/schedule/blocks', method: 'POST', body: { location_id: 'loc1', template_id: 't1', block_date: iso(plus(MONDAY, 2)) } }])
  })

  const del = async () => { await openShift(); await click(button(/Delete this slot/)) }

  it('delete: yes sends DELETE, closes the shift and passes on a warning', async () => {
    await start({ answers: [reply({ success: true, warning: 'It may come back overnight.' })] })
    const words = await answering(true, del)
    expect(words).toContain('Any assigned coaches are removed too.')
    expect(words).toContain('Delete this shift slot?')
    expect(words).toContain('deactivate its template in Manage templates instead.')
    await waitFor(() => expect(writes).toEqual([{ url: '/api/schedule/blocks/b1', method: 'DELETE', body: undefined }]))
    expect(await screen.findByText('It may come back overnight.')).toBeTruthy()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('delete: no sends nothing and leaves the shift open', async () => {
    await start()
    await answering(false, del)
    await settled()
    expect(writes).toEqual([])
    expect(screen.getByRole('dialog', { name: 'Morning' })).toBeTruthy()
  })
})

describe('publishing', () => {
  const period = { location_id: 'loc1', period_start: iso(MONDAY), period_end: iso(plus(MONDAY, 6)) }

  it('previews with a dry run, then publishes the same week', async () => {
    await start({ answers: [reply({ success: true, impact: IMPACT, published_summary: { shifts: 2, coaches: 1 } })] })
    await click(button('Publish'))
    await screen.findByText('Shifts in this period', {}, WAIT)
    expect(writes).toEqual([{ url: '/api/schedule/rosters', method: 'POST', body: { ...period, dry_run: true } }])
    await click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Publish' }))
    await screen.findByTestId('publish-success', {}, WAIT)
    expect(writes).toHaveLength(2)
    expect(writes[1]).toEqual({ url: '/api/schedule/rosters', method: 'POST', body: { ...period, force_over_budget: true } })
  })

  it('a refused publish says so and never says published', async () => {
    await start({ answers: [reply({ error: 'Nothing was published' }, 500)] })
    await click(button('Publish'))
    await screen.findByText('Shifts in this period', {}, WAIT)
    await click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Publish' }))
    expect((await screen.findAllByText('Nothing was published', {}, WAIT)).length).toBeGreaterThan(0)
    expect(screen.queryByTestId('publish-success')).toBeNull()
  })
})

describe('copying', () => {
  it('last week: the exact dates and mode', async () => {
    await start({ answers: [reply({ success: true, copied: 2, skipped: 0 })] })
    await more('Copy last week')
    await click(await screen.findByRole('button', { name: /Exact copy/ }))
    expect(writes).toEqual([{ url: '/api/schedule/shifts/copy-week', method: 'POST', body: { location_id: 'loc1', source_start: iso(plus(MONDAY, -7)), target_start: iso(MONDAY), mode: 'exact' } }])
  })

  it('last month: the exact dates and mode', async () => {
    await start({ answers: [reply({ success: true, copied: 2, skipped: 0 })] })
    await more('Copy last month')
    await click(await screen.findByRole('button', { name: /From templates/ }))
    const thursday = plus(MONDAY, 3)
    const target = new Date(thursday.getFullYear(), thursday.getMonth(), 1)
    const source = new Date(target.getFullYear(), target.getMonth() - 1, 1)
    expect(writes).toEqual([{ url: '/api/schedule/shifts/copy-month', method: 'POST', body: { location_id: 'loc1', source_month_start: iso(source), target_month_start: iso(target), mode: 'template' } }])
  })

  // Copy never asks about a clash: the server skips it and the toast counts it.
  it('clashes are skipped and counted, never asked about', async () => {
    await start({ answers: [reply({ success: true, copied: 5, skipped: 1, skipped_clash: 1 })] })
    await more('Copy last week')
    await click(await screen.findByRole('button', { name: /Exact copy/ }))
    expect(await screen.findByText(/Copied 5 shifts\. 1 skipped/)).toBeTruthy()
    expect(writes).toHaveLength(1)
  })
})

describe('a coach asking to swap their own shift', () => {
  it('posts the assignment and the reason', async () => {
    await start({ user: COACH })
    await openShift()
    await click(button('Request a swap for Coach A'))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Exam that day' } })
    await click(button('Submit swap request'))
    expect(writes).toEqual([{ url: '/api/schedule/swaps', method: 'POST', body: { requester_shift_id: 'a-u2', reason: 'Exam that day' } }])
    expect(await screen.findByText('Swap request submitted, waiting for manager approval')).toBeTruthy()
  })
})

describe('leaving with unpublished changes', () => {
  async function editThenLeave() {
    await openShift('Evening')
    await click(button(/Add coach/))
    await click(await screen.findByRole('checkbox', { name: /Coach C/ }))
    await click(button('Assign 1 coach'))
    await settled()
    fireEvent.keyDown(document, { key: 'Escape' })
    await click(button('More'))
    return screen.getByRole('menuitem', { name: 'Time off' })
  }

  it('no: the page stays, and nothing is published or sent', async () => {
    await start({ answers: [reply({ success: true, assigned: [{}], skipped: [], warnings: [] })] })
    const link = await editThenLeave()
    let stopped
    const words = await answering(false, () => act(async () => { stopped = !fireEvent.click(link) }))
    expect(words).toBe('You have unpublished roster changes.\n\nLeave without publishing?')
    expect(stopped).toBe(true)
    expect(nav.push).not.toHaveBeenCalled()
    expect(writes).toHaveLength(1)
  })

  it('yes: the link is followed as pressed, once, with no second question', async () => {
    await start({ answers: [reply({ success: true, assigned: [{}], skipped: [], warnings: [] })] })
    const link = await editThenLeave()
    const followed = vi.fn((e) => e.preventDefault())
    link.addEventListener('click', followed)
    await answering(true, () => click(link))
    expect(followed).toHaveBeenCalledTimes(1)
    expect(writes).toHaveLength(1)
  })
})

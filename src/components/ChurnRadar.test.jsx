// @vitest-environment jsdom
// The churn page: what it loads and when, what each button sends, and what is
// hidden from a studio that cannot use it.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react'
import ChurnRadar from './ChurnRadar'

const row = (over = {}) => ({
  contactId: 'c1', name: 'Rowan Ashby', tier: 'high', score: 70, membershipPlan: 'Unlimited monthly',
  membershipStatus: 'member', monthlyValueCents: 12900, daysSinceAttended: 20, daysToRenewal: null, lastContacted: null,
  signals: [{ key: 'gone_quiet', severity: 'critical', label: 'Gone quiet', detail: 'no class for 20 days' }], ...over,
})
const summary = {
  activeBase: 40, atRisk: 2, highRisk: 1, quarantine: 1, paused: 3, overdue: 1, unpaidCharges: 2, awaitingAuth: 1,
  snoozed: 0, revenueAtRiskCents: 25800, overdueValueCents: 12900, recovery: { contacted: 0, recovered: 0, recoveryRate: 0 },
  trend: null, bySegment: { member: { activeBase: 30 }, credit: { activeBase: 10 } },
}
let answers
let sent

function answer(path, body, status = 200) { answers[path] = { body, status } }

beforeEach(() => {
  sent = []
  answers = {}
  answer('/api/churn-radar', { success: true, source: 'glofox', data: { summary, radar: [row(), row({ contactId: 'c2', name: 'Tegan Moss', tier: 'low', score: 20 })], pinned: [] } })
  answer('/api/churn-radar/winback', { success: true, data: { winback: [{ contactId: 'w1', name: 'Ivo Larkin', tier: 'medium', daysSinceAttended: 60 }], summary: {} } })
  answer('/api/churn-radar/overdue', { success: true, data: { overdue: [{ contactId: 'o1', name: 'Priya Sandell', amountOwedCents: 12900, invoiceCount: 1, daysOverdue: 6 }] } })
  answer('/api/churn-radar/unpaid-charges', { success: true, data: { charges: [] } })
  answer('/api/churn-radar/awaiting-authorization', { success: true, data: { charges: [] } })
  answer('/api/churn-radar/quarantine', { success: true, data: { items: [{ contactId: 'q1', name: 'Milo Hartwell', membershipPlan: 'Unlimited monthly', joinedAt: '2026-01-31T12:00:00Z' }, { contactId: 'q2', name: 'Wren Oakes', membershipPlan: 'Unlimited monthly', joinedAt: null }] } })
  answer('/api/churn-radar/digest-settings', { success: true, data: { recipients: ['owner@example.test'] } })
  answer('/api/churn-radar/dunning-settings', { success: true, data: { dunning_sequence_id: 's1', dunning_auto_enroll: false, sequences: [{ id: 's1', name: 'Pay now reminders', status: 'active' }, { id: 's2', name: 'Older reminders', status: 'paused' }] } })
  answer('/api/churn-radar/action', { success: true, data: {} })
  answer('/api/churn-radar/refresh-member', { success: true, data: { still_flagged: false } })
  global.fetch = vi.fn(async (url, opts = {}) => {
    const method = opts.method || 'GET'
    sent.push({ url, method, body: opts.body ? JSON.parse(opts.body) : undefined })
    const a = answers[`${method} ${url}`] || answers[url]
    if (!a) throw new Error(`no answer for ${url}`)
    return { ok: a.status < 400, status: a.status, json: async () => a.body }
  })
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

const gets = (url) => sent.filter((s) => s.method === 'GET' && s.url === url).length
const writes = () => sent.filter((s) => s.method !== 'GET')
const button = (name) => screen.getByRole('button', { name })
async function open() {
  render(<ChurnRadar />)
  await screen.findByText('Rowan Ashby')
  await screen.findByDisplayValue('owner@example.test')
}
const openTab = (name) => fireEvent.click(button(name))

describe('ChurnRadar: loading', () => {
  it('loads the radar and the two settings, and leaves the other lists until their tab is opened', async () => {
    await open()
    expect(sent.map((s) => s.url).sort()).toEqual(['/api/churn-radar', '/api/churn-radar/digest-settings', '/api/churn-radar/dunning-settings'])
    openTab(/^Win-back/)
    await screen.findByText('Ivo Larkin')
    openTab(/^At risk/i)
    openTab(/^Win-back/)
    expect(gets('/api/churn-radar/winback')).toBe(1)
  })

  it('says so when the radar cannot be read', async () => {
    answer('/api/churn-radar', { success: false, error: 'Radar offline' }, 500)
    render(<ChurnRadar />)
    expect(await screen.findByText(/Radar offline/)).toBeTruthy()
    expect(screen.queryByText('Nobody at risk right now')).toBeNull()
    const figure = document.querySelector('[data-figure="At risk"]')
    expect(figure.textContent).toMatch(/Not known/)
    expect(figure.textContent).not.toMatch(/0/)
  })

  it('groups the at-risk list by risk, highest first', async () => {
    await open()
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent).slice(0, 2)).toEqual(['High risk 1', 'Low risk 1'])
  })

  it('says so when one list cannot be read', async () => {
    answer('/api/churn-radar/overdue', { success: false, error: 'Overdue offline' }, 500)
    await open()
    openTab(/^Overdue/)
    expect(await screen.findByText(/Overdue offline/)).toBeTruthy()
    expect(screen.queryByText('No failed membership payments')).toBeNull()
  })

  it('never shows 0 for a count the source cannot read', async () => {
    answer('/api/churn-radar', { success: true, source: 'un1t_online', data: { summary: { ...summary, unpaidCharges: null, awaitingAuth: null }, radar: [row()], pinned: [] } })
    await open()
    expect(button(/^Unpaid charges/).textContent).toMatch(/not available from un1t\.online/)
    expect(button(/^Awaiting authori[sz]ation/).textContent).not.toMatch(/0/)
  })
})

describe('ChurnRadar: what a button sends', () => {
  it('Mark contacted posts once, then reloads the radar and the lists already open', async () => {
    await open()
    openTab(/^Win-back/)
    await screen.findByText('Ivo Larkin')
    openTab(/^At risk/i)
    fireEvent.click(screen.getAllByRole('button', { name: 'Mark contacted' })[0])
    await screen.findByText('Logged as contacted')
    expect(writes()).toEqual([{ url: '/api/churn-radar/action', method: 'POST', body: { contact_id: 'c1', action: 'contacted' } }])
    await waitFor(() => expect(gets('/api/churn-radar/winback')).toBe(2))
    expect(gets('/api/churn-radar')).toBe(2)
    expect(gets('/api/churn-radar/overdue')).toBe(0)
  })

  it.each([['Assign task', 'task_assigned'], ['Snooze', 'snoozed']])('%s sends %s', async (label, action) => {
    await open()
    fireEvent.click(screen.getAllByRole('button', { name: label })[0])
    await waitFor(() => expect(writes()).toEqual([{ url: '/api/churn-radar/action', method: 'POST', body: { contact_id: 'c1', action } }]))
  })

  it('a refused action shows the reason and reloads nothing', async () => {
    answer('/api/churn-radar/action', { success: false, error: 'Already snoozed' }, 409)
    await open()
    fireEvent.click(screen.getAllByRole('button', { name: 'Snooze' })[0])
    expect(await screen.findByText('Already snoozed')).toBeTruthy()
    expect(gets('/api/churn-radar')).toBe(1)
  })

  it('Refresh from Glofox asks for that one member', async () => {
    await open()
    fireEvent.click(screen.getAllByRole('button', { name: 'Refresh from Glofox' })[0])
    await screen.findByText(/account is clear/)
    expect(writes()).toEqual([{ url: '/api/churn-radar/refresh-member', method: 'POST', body: { contact_id: 'c1' } }])
  })
})

describe('ChurnRadar: not a member', () => {
  it('does nothing on No, and sends dismissed on Yes', async () => {
    await open()
    fireEvent.click(screen.getAllByRole('button', { name: 'Not a member' })[0])
    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toMatch(/Rowan Ashby/)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(writes()).toEqual([])
    fireEvent.click(screen.getAllByRole('button', { name: 'Not a member' })[0])
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Not a member' }))
    await waitFor(() => expect(writes()).toEqual([{ url: '/api/churn-radar/action', method: 'POST', body: { contact_id: 'c1', action: 'dismissed' } }]))
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('ChurnRadar: who sees which button', () => {
  const slipping = { key: 'payment_slipping', severity: 'critical', label: 'Payment slipping', detail: 'late' }
  const at = (source, extra = {}) => answer('/api/churn-radar', { success: true, source, ...extra, data: { summary, radar: [row({ signals: [slipping] })], pinned: [] } })

  it('a Glofox studio can re-pull and remind', async () => {
    at('glofox'); await open()
    expect(button('Refresh from Glofox')).toBeTruthy()
    fireEvent.click(button('Send payment reminder'))
    await waitFor(() => expect(writes()[0].body).toEqual({ contact_id: 'c1', action: 'payment_reminder' }))
  })

  it('a un1t.online studio can remind but not re-pull', async () => {
    at('un1t_online'); await open()
    expect(button('Send payment reminder')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Refresh from Glofox' })).toBeNull()
  })

  it('any other source has neither', async () => {
    at(null); await open()
    expect(screen.queryByRole('button', { name: 'Send payment reminder' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Refresh from Glofox' })).toBeNull()
  })

  it('no reminder on a row whose payments are fine', async () => {
    await open()
    expect(screen.queryByRole('button', { name: 'Send payment reminder' })).toBeNull()
  })

  it('a studio with no WhatsApp number gets the note, not the button', async () => {
    at('glofox', { outreachAvailable: false }); await open()
    expect(screen.queryByRole('button', { name: /WhatsApp/ })).toBeNull()
    expect(screen.getByText(/No WhatsApp number at this studio yet/)).toBeTruthy()
  })
})

describe('ChurnRadar: quarantine', () => {
  it('sends the ticked records with the decision, then reloads both', async () => {
    await open()
    openTab(/^Quarantine/)
    await screen.findByText('Milo Hartwell')
    expect(screen.queryByRole('button', { name: /^Keep/ })).toBeNull()
    fireEvent.click(screen.getAllByRole('checkbox')[1])
    fireEvent.click(button('Keep 1'))
    await waitFor(() => expect(gets('/api/churn-radar/quarantine')).toBe(2))
    expect(writes()).toEqual([{ url: '/api/churn-radar/quarantine', method: 'POST', body: { contact_ids: ['q1'], decision: 'keep' } }])
  })

  it('Select all then Mark stale sends every record', async () => {
    await open()
    openTab(/^Quarantine/)
    fireEvent.click(await screen.findByLabelText(/^Select all/))
    fireEvent.click(button('Mark 2 stale'))
    await waitFor(() => expect(writes()[0]?.body).toEqual({ contact_ids: ['q1', 'q2'], decision: 'stale' }))
  })
})

describe('ChurnRadar: settings', () => {
  it('saves the digest recipients, one per line or comma', async () => {
    await open()
    fireEvent.change(screen.getByDisplayValue('owner@example.test'), { target: { value: 'a@example.test, b@example.test\n\nc@example.test' } })
    fireEvent.click(button('Save recipients'))
    await waitFor(() => expect(writes()).toEqual([{ url: '/api/churn-radar/digest-settings', method: 'PUT', body: { recipients: ['a@example.test', 'b@example.test', 'c@example.test'] } }]))
  })

  it('saves the reminder automation, and never auto-starts one when none is chosen', async () => {
    await open()
    const select = await screen.findByRole('combobox')
    fireEvent.click(screen.getByLabelText(/Start reminders automatically/))
    fireEvent.click(button('Save payment reminders'))
    await waitFor(() => expect(writes()[0]?.body).toEqual({ dunning_sequence_id: 's1', dunning_auto_enroll: true }))
    await waitFor(() => expect(button('Save payment reminders').disabled).toBe(false))
    fireEvent.change(select, { target: { value: '' } })
    fireEvent.click(button('Save payment reminders'))
    await waitFor(() => expect(writes()[1]?.body).toEqual({ dunning_sequence_id: null, dunning_auto_enroll: false }))
  })

  it('settings that cannot be read are not offered as an empty box to save', async () => {
    answer('/api/churn-radar/digest-settings', { success: false, error: 'Digest offline' }, 500)
    render(<ChurnRadar />)
    expect(await screen.findByText(/Digest offline/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Save recipients' })).toBeNull()
    expect(writes()).toEqual([])
  })

  it('a refused save says why', async () => {
    answer('PUT /api/churn-radar/digest-settings', { success: false, error: 'Not an email address' }, 400)
    await open()
    fireEvent.click(button('Save recipients'))
    expect(await screen.findByText('Not an email address')).toBeTruthy()
  })
})

describe('ChurnRadar: overdue', () => {
  it('lists who owes what, linked to the person', async () => {
    await open()
    openTab(/^Overdue/)
    const link = await screen.findByRole('link', { name: 'Priya Sandell' })
    expect(link.getAttribute('href')).toBe('/contacts/o1')
    expect(screen.getAllByText(/€129 owed/).length).toBeGreaterThan(1)
  })
})

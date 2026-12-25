// @vitest-environment jsdom
// LOOK.6: which class fee calls each button makes, and what they carry.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, act, within } from '@testing-library/react'
import { stubFetch, LOST, pressTwice } from '../../tests/helpers/fetch-log.js'
import ClassFeesReview from './ClassFeesReview'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const SETTINGS = {
  enabled: true, chargingPaused: false, lateCancelFeeCents: 1000, noShowFeeCents: 1550, reviewEmails: ['desk@example.test'],
  forgiveness: { swap: { on: true, minutes: 60 }, spotRefilled: { on: false }, newMember: { on: true, days: 14 }, firstOffence: { on: false, days: 30 }, monthlyCap: { on: true, cap: 3 } },
  noticeEnabled: true, appealsEnabled: true, noticeSubject: 'Your fee', noticeBody: 'Hello', appealLine: 'Appeal {appeal_link}', detectHour: 23, chargeHour: 17,
}
const FEE = { id: 'f1', contact_id: 'c1', member_name: 'Sam Demo', class_title: 'Strength', starts_at: '2026-12-01T18:00:00Z', kind: 'late_cancel', minutes_before_start: 40, penalty: 'fee', amount_cents: 1550, status: 'pending', charge_description: 'Late cancel, Strength' }
const mount = async ({ fee = {}, write = () => ({ success: true, data: {} }), canEdit = true, rows, settings = {} } = {}) => {
  const log = stubFetch((m, url) => {
    if (m !== 'GET') return write(url)
    if (url.includes('/exemptions')) return { success: true, data: { rows: [{ id: 'x1', contact_id: 'c9', member_name: 'Ann Demo' }] } }
    return { success: true, data: { rows: rows ?? [{ ...FEE, ...fee }], settings: { ...SETTINGS, ...settings }, zone: 'Europe/Dublin' } }
  })
  await act(async () => { render(<ClassFeesReview locationId="L1" canEditSettings={canEdit} />) })
  return log
}
const press = async (name, root = screen) => { await act(async () => { fireEvent.click(root.getByRole('button', { name })) }) }
const buttons = () => screen.getAllByRole('button').map((b) => b.textContent).filter((t) => /^(Waive|Charge anyway|Never charge|Appeal link)$/.test(t))

describe('class fees', () => {
  it('reads due fees first, then the tab pressed', async () => {
    const { reads } = await mount()
    expect(reads).toEqual(['/api/class-fees?location_id=L1&tab=due'])
    await press('Outstanding')
    await press('Never charged')
    expect(reads.slice(1)).toEqual(['/api/class-fees?location_id=L1&tab=outstanding', '/api/class-fees/exemptions?location_id=L1', '/api/class-fees?location_id=L1&tab=due'])
  })
  it.each([
    ['pending', ['Waive', 'Never charge', 'Appeal link']], ['outstanding', ['Waive', 'Never charge', 'Appeal link']], ['retry_scheduled', ['Waive', 'Never charge', 'Appeal link']],
    ['appealed', ['Waive', 'Charge anyway', 'Never charge']], ['preview', ['Waive', 'Never charge']], ['charging', []], ['charged', []], ['waived', []],
  ])('a fee that is %s offers %j', async (status, expected) => {
    await mount({ fee: { status } })
    expect(buttons().sort()).toEqual([...expected].sort())
    if (status !== 'waived') expect(screen.getByText('€15.50')).toBeTruthy()
  })
  it('waives with a reason, once, then reads the list again', async () => {
    const { writes, reads } = await mount()
    await press('Waive')
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.getByRole('button', { name: 'Waive fee' }).disabled).toBe(true)
    fireEvent.change(dialog.getByLabelText(/Reason/), { target: { value: 'Ill' } })
    await pressTwice(act, fireEvent, () => dialog.getByRole('button', { name: 'Waive fee' }))
    expect(writes).toEqual([['POST', '/api/class-fees/f1/waive', { location_id: 'L1', reason: 'Ill' }]])
    expect(reads).toHaveLength(2)
    expect(screen.queryByRole('dialog')).toBeNull()
  })
  it('a refused waive keeps the reason', async () => {
    await mount({ write: () => ({ status: 409, json: { success: false, error: 'Already charged.' } }) })
    await press('Waive')
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'Ill' } })
    await press('Waive fee')
    expect(screen.getByText('Already charged.')).toBeTruthy()
    expect(screen.getByLabelText(/Reason/).value).toBe('Ill')
  })
  it('charge anyway, never charge and the appeal link each send the studio', async () => {
    const a = await mount({ fee: { status: 'appealed' } })
    await press('Charge anyway')
    expect(screen.getByRole('dialog').textContent).toContain('Sam Demo, Strength, €15.50')
    await press('Keep on hold')
    expect(a.writes).toEqual([])
    await press('Charge anyway')
    await press('Charge fee')
    expect(a.writes).toEqual([['POST', '/api/class-fees/f1/charge-anyway', { location_id: 'L1' }]])
    expect(screen.getByText('Back to charging: taken at the next hourly run.')).toBeTruthy()
    cleanup()
    const b = await mount({ write: () => ({ success: true, data: { waived: 2, url: 'https://app.example.test/a' } }) })
    await press('Appeal link')
    expect(screen.getByText('Appeal link copied: https://app.example.test/a')).toBeTruthy()
    await press('Never charge')
    await press('Cancel')
    expect(b.writes).toHaveLength(1)
    await press('Never charge')
    await press('Never charge them')
    expect(b.writes).toEqual([['POST', '/api/class-fees/f1/appeal-link', { location_id: 'L1' }], ['POST', '/api/class-fees/exemptions', { location_id: 'L1', contact_id: 'c1' }]])
  })
  it('a refused charge is said on the row', async () => {
    await mount({ fee: { status: 'appealed' }, write: () => ({ status: 409, json: { success: false, error: 'This fee is not waiting on an appeal.' } }) })
    await press('Charge anyway')
    await press('Charge fee')
    expect(screen.getByText('This fee is not waiting on an appeal.')).toBeTruthy()
  })
  it('a charge with no answer is not known, never failed', async () => {
    await mount({ fee: { status: 'appealed' }, write: () => LOST })
    await press('Charge anyway')
    await press('Charge fee')
    expect(screen.getByText(/it is not known whether this went through/)).toBeTruthy()
  })
  it('takes someone off the never charged list', async () => {
    const { writes } = await mount()
    await press('Never charged')
    await press('Remove')
    expect(writes).toEqual([['DELETE', '/api/class-fees/exemptions', { location_id: 'L1', contact_id: 'c9' }]])
  })
  it('saves the settings as cents and numbers, once', async () => {
    const { writes } = await mount()
    fireEvent.change(screen.getByLabelText('Late cancellation fee (€)'), { target: { value: '12,5' } })
    await pressTwice(act, fireEvent, () => screen.getByRole('button', { name: 'Save settings' }))
    expect(writes).toEqual([['PUT', '/api/class-fees/settings', {
      location_id: 'L1', enabled: true, charging_paused: false, late_cancel_fee_cents: 1250, no_show_fee_cents: 1550, review_emails: ['desk@example.test'],
      forgiveness: { swap: true, swap_minutes: 60, spot_refilled: false, new_member: true, new_member_days: 14, first_offence: false, first_offence_days: 30, monthly_cap: true, monthly_cap_count: 3 },
      notice_enabled: true, appeals_enabled: true, notice_subject: 'Your fee', notice_body: 'Hello', appeal_line: 'Appeal {appeal_link}',
    }]])
    expect(screen.getByText('Saved')).toBeTruthy()
  })
  it('a refused save keeps what was typed; a viewer has no save button', async () => {
    await mount({ write: () => ({ status: 500, json: { success: false, error: 'Not saved.' } }) })
    fireEvent.change(screen.getByLabelText('No-show fee (€)'), { target: { value: '20' } })
    await press('Save settings')
    expect(screen.getByText('Not saved.')).toBeTruthy()
    expect(screen.getByLabelText('No-show fee (€)').value).toBe('20')
    cleanup()
    await mount({ canEdit: false })
    expect(screen.queryByRole('button', { name: 'Save settings' })).toBeNull()
    expect(screen.getByLabelText('No-show fee (€)').disabled).toBe(true)
  })
  it('a list that did not load is not an empty list', async () => {
    stubFetch(() => LOST)
    await act(async () => { render(<ClassFeesReview locationId="L1" canEditSettings />) })
    expect(screen.queryByText('Nothing here')).toBeNull()
  })
})

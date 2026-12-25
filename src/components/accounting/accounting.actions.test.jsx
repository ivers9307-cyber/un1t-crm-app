// @vitest-environment jsdom
// LOOK.6: what the accounting overview sends to match receipts and bills.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react'
import { stubFetch, LOST, pressTwice } from '../../../tests/helpers/fetch-log.js'
import AccountingTabs from './AccountingTabs'
import HuntInboxesCard from './HuntInboxesCard'

afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() })
const LINE = { id: 'L1', line_date: '2026-12-01', amount: -45.5, description: 'BAND SHOP', reference: 'REF1', bank_account_name: 'Main', status: 'uncovered', hunt_queued_at: null, hunt_attempts: 0 }
const COUNTS = { uncovered: 3, submitted: 1, covered: 12, not_found: 1, needs_attention: 1, ignored: 2 }
const mount = async ({ line = {}, write = () => ({ success: true, data: {} }), data } = {}) => {
  const log = stubFetch((m, url) => {
    if (m !== 'GET') return write(url)
    if (url.endsWith('/accounts')) return { success: true, data: { accounts: [{ id: 'A1', name: 'Main' }] } }
    return data ?? { success: true, data: { lines: [{ ...LINE, ...line }], counts: COUNTS, lastRun: { started_at: '2026-12-04T10:00:00Z', trigger: 'cron' } } }
  })
  const view = await act(async () => render(<AccountingTabs locationName="Studio One" />))
  return { ...log, container: view.container }
}
const btn = (name) => screen.getAllByRole('button', { name })[0]
const press = async (name) => { await act(async () => { fireEvent.click(btn(name)) }) }
const twice = (name) => pressTwice(act, fireEvent, () => btn(name))
const pick = async (input, file) => { await act(async () => { fireEvent.change(input, { target: { files: [file] } }) }); await act(async () => { await new Promise((r) => setTimeout(r, 5)) }) }

describe('matching receipts to the bank', () => {
  it('counts 70 percent matched: 14 of 20', async () => {
    const { reads } = await mount()
    expect(screen.getByText('70%')).toBeTruthy()
    expect(screen.getAllByText('-€45.50').length).toBeGreaterThan(0)
    expect(reads).toEqual(['/api/accounting/coverage'])
    await press('Covered')
    expect(reads.at(-1)).toBe('/api/accounting/coverage?status=covered')
  })
  it('searches the inbox again, once, and reads the board again', async () => {
    const { writes, reads } = await mount()
    await twice(/Re-hunt|Search inbox/)
    expect(writes).toEqual([['POST', '/api/accounting/coverage/L1/rehunt', null]])
    expect(reads).toHaveLength(2)
  })
  it('ignores a line with a trimmed reason, and nothing without one', async () => {
    const { writes } = await mount()
    const why = (value) => fireEvent.change(screen.getByLabelText('Why should this line be ignored?'), { target: { value } })
    await press('Ignore')
    await press('Cancel')
    await press('Ignore')
    why(' a ')
    expect(btn('Ignore line').disabled).toBe(true)
    why('  Bank fee  ')
    await twice('Ignore line')
    expect(writes).toEqual([['POST', '/api/accounting/coverage/L1/ignore', { reason: 'Bank fee' }]])
  })
  it('puts an ignored line back', async () => {
    const { writes } = await mount({ line: { status: 'ignored' } })
    expect(screen.queryByRole('button', { name: 'Ignore' })).toBeNull()
    await twice(/Un-ignore|Stop ignoring/)
    expect(writes).toEqual([['POST', '/api/accounting/coverage/L1/unignore', null]])
  })
  it('uploads a receipt to the line', async () => {
    const { writes, container } = await mount()
    const f = new File(['x'], 'r.pdf', { type: 'application/pdf' })
    await pick(container.querySelector('input[accept=".pdf,image/*"]'), f)
    expect(writes).toEqual([['POST', '/api/accounting/coverage/L1/upload', { file: f }]])
  })
  it('a line being searched for cannot be searched again; one in review or covered has no buttons', async () => {
    await mount({ line: { hunt_queued_at: '2026-12-04T10:00:00Z' } })
    expect(btn(/^Searching/).disabled).toBe(true)
    for (const status of ['submitted', 'covered']) {
      cleanup()
      await mount({ line: { status } })
      expect(screen.queryByRole('button', { name: /^(Upload|Ignore|Copy request)$/ })).toBeNull()
    }
  })
  it('a refusal is shown', async () => {
    await mount({ write: () => ({ status: 400, json: { success: false, error: 'No inbox to search.' } }) })
    await press(/Re-hunt|Search inbox/)
    expect(screen.getByText('No inbox to search.')).toBeTruthy()
  })
  it('refreshes from Xero once, then reads the board again', async () => {
    const { writes, reads } = await mount()
    await twice(/Refresh from Xero|Pulling/)
    expect(writes).toEqual([['POST', '/api/accounting/coverage/refresh', null]])
    expect(reads).toHaveLength(2)
  })
  it('clears the open lines only after a yes that says how many', async () => {
    const { writes } = await mount()
    await press('Clear board')
    expect(screen.getByRole('dialog').textContent).toContain('Remove all 6 open lines from the board?')
    await press('Cancel')
    expect(writes).toEqual([])
    await press('Clear board')
    await press('Remove 6 lines')
    expect(writes).toEqual([['POST', '/api/accounting/coverage/clear', null]])
  })
  it('a refresh that was refused still says why after the board is read again', async () => {
    const { reads } = await mount({ write: () => ({ status: 400, json: { success: false, error: 'Xero is not connected.' } }) })
    await press(/Refresh from Xero/)
    expect(reads).toHaveLength(2)
    expect(screen.getByText('Xero is not connected.')).toBeTruthy()
  })
  it('a refusal to ignore keeps the reason that was typed', async () => {
    await mount({ write: () => LOST })
    await press('Ignore')
    fireEvent.change(screen.getByLabelText('Why should this line be ignored?'), { target: { value: 'Bank fee' } })
    await press('Ignore line')
    expect(screen.getByText(/it is not known whether this went through/)).toBeTruthy()
    expect(screen.getByLabelText('Why should this line be ignored?').value).toBe('Bank fee')
  })
  it('figures that could not be read are not 0, 100% or an empty board', async () => {
    stubFetch(() => LOST)
    await act(async () => { render(<AccountingTabs locationName="Studio One" />) })
    expect(screen.getAllByText('Not known').length).toBeGreaterThan(3)
    expect(screen.queryByText('100%')).toBeNull()
    expect(screen.queryByText('Nothing here')).toBeNull()
    await press('Bills to pay')
    expect(screen.queryByText('€0.00')).toBeNull()
    expect(screen.queryByText('Nothing owed')).toBeNull()
    expect(screen.getByText('The bills could not be loaded')).toBeTruthy()
  })
  it('imports a statement for the chosen account', async () => {
    const { writes, container } = await mount({ write: () => ({ success: true, data: { tracked: 2, covered: 1, alreadyTracked: 0, duplicates: 0, parsedRows: 9, warnings: [] } }) })
    await press('Import statement CSV')
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'A1' } })
    await pick(container.querySelector('input[accept=".csv,text/csv"]'), new File(['a,b'], 's.csv', { type: 'text/csv' }))
    expect(writes).toEqual([['POST', '/api/accounting/coverage/import-statement', { bankAccountId: 'A1', bankAccountName: 'Main', csvText: 'a,b' }]])
    expect(screen.getByText(/2 new lines tracked, 1 covered/)).toBeTruthy()
  })
  it('polls every minute while a search is running, and not otherwise', async () => {
    vi.useFakeTimers()
    const { reads } = await mount({ line: { hunt_queued_at: '2026-12-04T10:00:00Z' } })
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000) })
    expect(reads).toHaveLength(2)
    cleanup()
    const quiet = await mount()
    await act(async () => { await vi.advanceTimersByTimeAsync(180_000) })
    expect(quiet.reads).toHaveLength(1)
  })
})

describe('bills to pay', () => {
  it('shows what is owed by age, and reads again on Refresh', async () => {
    const data = { success: true, data: { asOf: '2026-12-10', supplierCount: 1, totals: { total: 300.1, overdue: 200, d90_plus: 0, billCount: 2 }, suppliers: [{ contactId: 'c', contactName: 'Kit Store', oldestDays: 40, total: 300.1, buckets: { not_due: 100.1, d1_30: 0, d31_60: 200, d61_90: 0, d90_plus: 0 } }], lines: [], counts: {} } }
    const { reads } = await mount({ data })
    await press(/^(Payables|Bills to pay)$/)
    expect(screen.getAllByText('€300.10').length).toBeGreaterThan(1)
    expect(screen.getAllByText(/40d overdue|40 days overdue/).length).toBeGreaterThan(0)
    await press('Refresh')
    expect(reads.filter((u) => u.endsWith('/payables'))).toHaveLength(2)
  })
})

describe('inboxes searched for receipts', () => {
  const box = { id: 'm1', label: 'Bills', email: 'bills@example.test', last_error: null }
  const card = async (write = () => ({ success: true, data: { id: 'n' } })) => {
    const log = stubFetch((m) => (m === 'GET' ? { success: true, data: [box] } : write()))
    await act(async () => { render(<HuntInboxesCard />) })
    return log
  }
  const fill = () => {
    fireEvent.change(document.querySelector('input[type=text]'), { target: { value: 'New' } })
    fireEvent.change(document.querySelector('input[type=email]'), { target: { value: 'new@example.test' } })
    fireEvent.change(document.querySelector('input[type=password]'), { target: { value: 'test-app-pass-0' } })
  }
  it('adds one, once', async () => {
    const { writes, reads } = await card()
    await press('Add inbox')
    expect(btn('Save').disabled).toBe(true)
    fill()
    await twice(/^(Save|Verifying…)$/)
    expect(writes).toEqual([['POST', '/api/accounting/mailboxes', { label: 'New', email: 'new@example.test', password: 'test-app-pass-0' }]])
    expect(reads).toHaveLength(2)
    expect(document.querySelector('input[type=password]')).toBeNull()
  })
  it.each([['refused', () => ({ status: 400, json: { success: false, error: 'IMAP login failed: no' } })], ['no answer', () => LOST]])('%s: keeps what was typed', async (_, write) => {
    await card(write)
    await press('Add inbox')
    fill()
    await press('Save')
    expect(document.querySelector('input[type=email]').value).toBe('new@example.test')
    expect(document.querySelector('input[type=password]').value).toBe('test-app-pass-0')
  })
  it('removes one after a yes', async () => {
    const { writes } = await card()
    await press('Remove Bills')
    await press('Cancel')
    expect(writes).toEqual([])
    await press('Remove Bills')
    await press('Remove inbox')
    expect(writes).toEqual([['DELETE', '/api/accounting/mailboxes/m1', null]])
  })
})

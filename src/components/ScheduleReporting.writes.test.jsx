// @vitest-environment jsdom
//
// What the Reporting tab sends, pinned to the exact request. (Pause, edit and
// delete are in ScheduleReporting.schedules.test.jsx.)
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, cleanup, screen, fireEvent, act } from '@testing-library/react'
import ScheduleReporting from '@/components/ScheduleReporting'

const USER = { id: 'u1', role: 'manager', activeLocation: { id: 'loc1', name: 'Studio A' }, locations: [{ id: 'loc1', role: 'manager' }] }
let writes
async function start() {
  writes = []
  global.fetch = vi.fn(async (url, init) => {
    if (init?.method && init.method !== 'GET') {
      writes.push({ url: String(url), method: init.method, body: JSON.parse(init.body) })
      return { ok: true, status: 200, json: async () => ({ success: true, data: { report_type: 'staff_hours', period_start: '2026-05-04', period_end: '2026-05-10', report_data: {}, summary: {} } }) }
    }
    return { ok: true, status: 200, json: async () => ({ success: true, data: [] }) }
  })
  await act(async () => { render(<ScheduleReporting user={USER} />) })
}
const click = (el) => act(async () => { fireEvent.click(el) })
afterEach(cleanup)

describe('ScheduleReporting writes', () => {
  it('Generate posts the report, the dates and the studio', async () => {
    await start()
    await click(screen.getByRole('button', { name: /Staff Hours Worked/ }))
    const [from, to] = document.querySelectorAll('input[type="date"]')
    fireEvent.change(from, { target: { value: '2026-05-04' } })
    fireEvent.change(to, { target: { value: '2026-05-10' } })
    await click(screen.getByRole('button', { name: 'Generate' }))
    expect(writes).toEqual([{ url: '/api/schedule/reports', method: 'POST', body: { report_type: 'staff_hours', period_start: '2026-05-04', period_end: '2026-05-10', location_id: 'loc1' } }])
  })

  it('Schedule posts the whole schedule', async () => {
    await start()
    await click(screen.getByRole('button', { name: /Staff Hours Worked/ }))
    await click(screen.getByRole('button', { name: 'Schedule' }))
    await click(screen.getByRole('checkbox'))
    fireEvent.change(screen.getByPlaceholderText(/manager@/), { target: { value: 'one@example.test, two@example.test' } })
    await click(screen.getByRole('button', { name: 'Create schedule' }))
    expect(writes).toEqual([{
      url: '/api/schedule/reports/scheduled', method: 'POST',
      body: {
        report_type: 'staff_hours', report_name: 'Weekly Staff Hours Worked', frequency: 'weekly', day_of_week: 1, day_of_month: null,
        deliver_email: true, email_recipients: ['one@example.test', 'two@example.test'], location_id: 'loc1',
      },
    }])
  })
})

describe('ScheduleReporting when the lists cannot be read', () => {
  it('says so, instead of "none" or a count of 0', async () => {
    global.fetch = vi.fn(async () => ({ ok: false, status: 500, json: async () => ({ success: false, error: 'The server is busy' }) }))
    await act(async () => { render(<ScheduleReporting user={USER} />) })
    expect(document.body.textContent).not.toMatch(/\(0\)/)
    for (const tab of ['Report history', 'Scheduled']) {
      await click(screen.getByRole('button', { name: tab }))
      expect(screen.getByText('These reports could not be loaded')).toBeTruthy()
      expect(screen.queryByText(/No reports generated yet|No scheduled reports/)).toBeNull()
    }
  })
})

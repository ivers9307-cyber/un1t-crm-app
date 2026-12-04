// @vitest-environment jsdom
//
// MCPAGENT.2 — the add and edit dialog of a job on the Agent access card:
// what, when (on the studio's clock), which days and who is emailed. People
// are picked from the studio's candidates; an address is never typed.

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react'

import AgentJobDialog from './AgentJobDialog'

const KINDS = [
  { key: 'sales_brief', label: 'Morning sales brief', description: 'Who to speak to in class today.' },
  { key: 'inbox_digest', label: 'Inbox digest', description: 'What is waiting in the inbox.' },
]
const CANDIDATES = [
  { id: 'p-1', full_name: 'Ana Byrne', role: 'manager' },
  { id: 'p-2', full_name: 'Cian Doyle', role: 'staff' },
  { id: 'p-3', full_name: 'Eve Flynn', role: 'head_coach' },
]
const job = (over = {}) => ({
  id: 'job-1', kind: 'inbox_digest', kind_label: 'Inbox digest', local_time: '06:30', days: [1, 3, 6],
  send_when_empty: true, enabled: true, run_requested_at: null,
  recipients: [{ id: 'p-2', full_name: 'Cian Doyle', qualifies: true }, { id: 'p-9', full_name: 'Gone Person', qualifies: false }],
  last_run: null, ...over,
})

let fetchMock
const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body })
const calls = (method) => fetchMock.mock.calls
  .filter(([, init]) => init?.method === method)
  .map(([url, init]) => ({ url, body: init.body ? JSON.parse(init.body) : undefined }))

let writeReply
beforeEach(() => {
  writeReply = reply(201, { success: true, data: { job: job({ id: 'job-new' }) } })
  fetchMock = vi.fn(async (url, init) => {
    if (init?.method === 'GET') return reply(200, { success: true, data: { candidates: CANDIDATES } })
    return writeReply
  })
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const dayBoxes = () => within(screen.getByRole('group', { name: 'Days' })).getAllByRole('checkbox')
const people = () => within(screen.getByRole('group', { name: 'Send to' }))
const open = async (props = {}) => {
  const onSaved = vi.fn()
  const onClose = vi.fn()
  render(<AgentJobDialog agentId="agent-1" job={null} kinds={KINDS} onSaved={onSaved} onClose={onClose} {...props} />)
  await waitFor(() => expect(people().getByLabelText('Ana Byrne')).toBeTruthy())
  return { onSaved, onClose }
}

describe('AgentJobDialog — a new job', () => {
  it('asks the studio for the people who can be picked', async () => {
    await open()
    // The kind goes with the ask: who can be picked depends on it (BIZBRIEF.1).
    expect(calls('GET')).toEqual([{ url: '/api/settings/org-agents/agent-1/recipient-candidates?kind=sales_brief', body: undefined }])
    expect(people().getAllByRole('checkbox').map((box) => box.checked)).toEqual([false, false, false])
  })

  it('starts at 07:00, Monday to Friday, on the first kind, with the hints', async () => {
    await open()
    expect(screen.getByRole('dialog', { name: 'Add job' })).toBeTruthy()
    expect(screen.getByLabelText('What').value).toBe('sales_brief')
    expect(within(screen.getByLabelText('What')).getAllByRole('option').map((o) => o.textContent)).toEqual(['Morning sales brief', 'Inbox digest'])
    expect(screen.getByText('Who to speak to in class today.')).toBeTruthy()
    expect(screen.getByLabelText('Time').value).toBe('07:00')
    expect(screen.getByText("On the studio's own clock.")).toBeTruthy()
    expect(dayBoxes().map((box) => box.checked)).toEqual([true, true, true, true, true, false, false])
    for (const day of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']) expect(screen.getByLabelText(day)).toBeTruthy()
    expect(screen.getByText('People assigned at this studio who hold Contacts.')).toBeTruthy()
    expect(screen.getByLabelText('Also send when there is nobody to flag').checked).toBe(false)
  })

  it('posts the shape the route expects and hands the saved job back', async () => {
    const { onSaved } = await open()
    fireEvent.change(screen.getByLabelText('What'), { target: { value: 'inbox_digest' } })
    // Another kind may let other people in, so the list is asked for again.
    await waitFor(() => expect(calls('GET').at(-1).url).toBe('/api/settings/org-agents/agent-1/recipient-candidates?kind=inbox_digest'))
    await waitFor(() => expect(people().getByLabelText('Eve Flynn')).toBeTruthy())
    fireEvent.change(screen.getByLabelText('Time'), { target: { value: '06:45' } })
    fireEvent.click(screen.getByLabelText('Fri'))
    fireEvent.click(screen.getByLabelText('Sun'))
    fireEvent.click(people().getByLabelText('Eve Flynn'))
    fireEvent.click(people().getByLabelText('Ana Byrne'))
    fireEvent.click(screen.getByLabelText('Also send when there is nobody to flag'))
    fireEvent.click(screen.getByRole('button', { name: 'Save job' }))
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    expect(calls('POST')).toEqual([{
      url: '/api/settings/org-agents/agent-1/jobs',
      body: { kind: 'inbox_digest', local_time: '06:45', days: [1, 2, 3, 4, 7], recipient_ids: ['p-1', 'p-3'], send_when_empty: true },
    }])
    expect(onSaved.mock.calls[0][0].id).toBe('job-new')
  })

  it('a kind that needs one more permission says so, and a person the new kind leaves out is not sent', async () => {
    const kinds = [KINDS[0], { key: 'business_brief', label: 'Weekly business brief', description: 'Numbers.', reader_permission_label: 'Dashboard · Business' }]
    fetchMock.mockImplementation(async (url, init) => {
      if (init?.method !== 'GET') return writeReply
      const list = String(url).endsWith('kind=business_brief') ? [CANDIDATES[0]] : CANDIDATES
      return reply(200, { success: true, data: { candidates: list } })
    })
    const { onSaved } = await open({ kinds })
    expect(screen.getByText('People assigned at this studio who hold Contacts.')).toBeTruthy()
    fireEvent.click(people().getByLabelText('Ana Byrne'))
    fireEvent.click(people().getByLabelText('Cian Doyle'))
    fireEvent.change(screen.getByLabelText('What'), { target: { value: 'business_brief' } })
    await waitFor(() => expect(screen.getByText('People assigned at this studio who hold Contacts and Dashboard · Business.')).toBeTruthy())
    await waitFor(() => expect(people().getAllByRole('checkbox')).toHaveLength(1))
    fireEvent.click(screen.getByRole('button', { name: 'Save job' }))
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    expect(calls('POST')[0].body).toMatchObject({ kind: 'business_brief', recipient_ids: ['p-1'] })
  })

  it('cannot be saved with no day picked', async () => {
    await open()
    for (const day of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']) fireEvent.click(screen.getByLabelText(day))
    expect(screen.getByRole('button', { name: 'Save job' }).disabled).toBe(true)
  })

  it('shows the server refusal as given and stays open', async () => {
    writeReply = reply(409, { success: false, error: 'An agent can have up to 5 jobs.', code: 'limit_reached' })
    const { onSaved, onClose } = await open()
    fireEvent.click(screen.getByRole('button', { name: 'Save job' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('An agent can have up to 5 jobs.'))
    expect(onSaved).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('says so when the people could not be loaded', async () => {
    fetchMock.mockResolvedValueOnce(reply(500, { success: false, error: 'Could not load the people just now.' }))
    render(<AgentJobDialog agentId="agent-1" job={null} kinds={KINDS} onSaved={() => {}} onClose={() => {}} />)
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Could not load the people just now.'))
  })

  it('Cancel closes without saving', async () => {
    const { onClose } = await open()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(calls('POST')).toEqual([])
  })

  it('every button states its type', async () => {
    await open()
    const buttons = screen.getAllByRole('button')
    expect(buttons.length).toBeGreaterThan(1)
    for (const b of buttons) expect(b.getAttribute('type'), b.textContent || b.getAttribute('aria-label')).toBe('button')
  })
})

describe('AgentJobDialog — editing a job', () => {
  it('shows the job as saved: kind, time, days, people and the checkbox', async () => {
    await open({ job: job() })
    expect(screen.getByRole('dialog', { name: 'Edit job' })).toBeTruthy()
    expect(screen.getByLabelText('What').value).toBe('inbox_digest')
    expect(screen.getByLabelText('Time').value).toBe('06:30')
    expect(dayBoxes().map((box) => box.checked)).toEqual([true, false, true, false, false, true, false])
    expect(people().getByLabelText('Ana Byrne').checked).toBe(false)
    expect(people().getByLabelText('Cian Doyle').checked).toBe(true)
    expect(screen.getByLabelText('Also send when there is nobody to flag').checked).toBe(true)
  })

  it('keeps a person who no longer qualifies on the list, and says they will be skipped', async () => {
    await open({ job: job() })
    const gone = people().getByLabelText('Gone Person')
    expect(gone.checked).toBe(true)
    expect(within(gone.closest('li')).getByText('No longer qualifies, will be skipped')).toBeTruthy()
    expect(within(people().getByLabelText('Cian Doyle').closest('li')).queryByText('No longer qualifies, will be skipped')).toBeNull()
  })

  it('saving unchanged sends the same days and people back with a PATCH', async () => {
    writeReply = reply(200, { success: true, data: { job: job() } })
    const { onSaved } = await open({ job: job() })
    fireEvent.click(screen.getByRole('button', { name: 'Save job' }))
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    expect(calls('PATCH')).toEqual([{
      url: '/api/settings/org-agents/agent-1/jobs/job-1',
      body: { kind: 'inbox_digest', local_time: '06:30', days: [1, 3, 6], recipient_ids: ['p-2', 'p-9'], send_when_empty: true },
    }])
    expect(calls('POST')).toEqual([])
  })

  it('a changed list and changed days are what is sent', async () => {
    writeReply = reply(200, { success: true, data: { job: job({ days: [3, 6, 7] }) } })
    const { onSaved } = await open({ job: job() })
    fireEvent.click(screen.getByLabelText('Mon'))
    fireEvent.click(screen.getByLabelText('Sun'))
    fireEvent.click(people().getByLabelText('Gone Person'))
    fireEvent.click(people().getByLabelText('Ana Byrne'))
    fireEvent.click(screen.getByRole('button', { name: 'Save job' }))
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    expect(calls('PATCH')[0].body).toEqual({ kind: 'inbox_digest', local_time: '06:30', days: [3, 6, 7], recipient_ids: ['p-1', 'p-2'], send_when_empty: true })
    expect(onSaved.mock.calls[0][0].days).toEqual([3, 6, 7])
  })
})

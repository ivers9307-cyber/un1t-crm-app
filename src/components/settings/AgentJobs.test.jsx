// @vitest-environment jsdom
//
// MCPAGENT.2 — the jobs of one agent on the Agent access card: the list, the
// on/off switch, Run now, History, Edit and Remove.

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react'

import AgentJobs, { formatDays } from './AgentJobs'
import { formatWhen } from './AgentRunHistory'

const KINDS = [{ key: 'sales_brief', label: 'Morning sales brief', description: 'Who to speak to in class today.' }]
const CANDIDATES = [{ id: 'p-1', full_name: 'Ana Byrne', role: 'manager' }, { id: 'p-2', full_name: 'Cian Doyle', role: 'staff' }]
const job = (over = {}) => ({
  id: 'job-1', kind: 'sales_brief', kind_label: 'Morning sales brief', local_time: '07:00', days: [1, 2, 3, 4, 5],
  send_when_empty: false, enabled: true, run_requested_at: null,
  recipients: [{ id: 'p-1', full_name: 'Ana Byrne', qualifies: true }, { id: 'p-2', full_name: 'Cian Doyle', qualifies: true }],
  last_run: null, ...over,
})

const BASE = '/api/settings/org-agents/agent-1'
const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body })
const ok = (data, status = 200) => reply(status, data === undefined ? { success: true } : { success: true, data })

/** `'METHOD url'` → the answer; set per test. */
let routes
let fetchMock
const calls = (method) => fetchMock.mock.calls
  .filter(([, init]) => init?.method === method)
  .map(([url, init]) => ({ url, body: init.body ? JSON.parse(init.body) : undefined }))

beforeEach(() => {
  routes = {
    [`GET ${BASE}/jobs`]: ok({ jobs: [job()], kinds: KINDS }),
    [`GET ${BASE}/recipient-candidates`]: ok({ candidates: CANDIDATES }),
  }
  fetchMock = vi.fn(async (url, init) => routes[`${init?.method} ${url}`] || routes[`${init?.method} ${String(url).split('?')[0]}`] || reply(404, { success: false, error: 'Not found' }))
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const LINE = 'Morning sales brief · 07:00 · Mon to Fri · 2 people'
const open = async (text = LINE) => {
  render(<AgentJobs agentId="agent-1" agentName="Alpha Studio Agent" />)
  await waitFor(() => expect(screen.getByText(text)).toBeTruthy())
  return screen.getByText(text).closest('li')
}

describe('formatDays', () => {
  it('reads a run of days as a range and anything else as a list', () => {
    expect(formatDays([1, 2, 3, 4, 5])).toBe('Mon to Fri')
    expect(formatDays([1, 2, 3, 4, 5, 6, 7])).toBe('Mon to Sun')
    expect(formatDays([5, 6, 7])).toBe('Fri to Sun')
    expect(formatDays([1, 3, 5])).toBe('Mon, Wed, Fri')
    expect(formatDays([6, 7])).toBe('Sat, Sun')
    expect(formatDays([3])).toBe('Wed')
    expect(formatDays([7, 1, 2])).toBe('Mon, Tue, Sun')
    expect(formatDays([])).toBe('')
  })
})

describe('AgentJobs', () => {
  it('loads the jobs of that agent when it opens', async () => {
    await open()
    expect(calls('GET')).toEqual([{ url: `${BASE}/jobs`, body: undefined }])
    expect(screen.getByRole('heading', { name: 'Jobs' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Add job' })).toBeTruthy()
  })

  it('says so when there are none', async () => {
    routes[`GET ${BASE}/jobs`] = ok({ jobs: [], kinds: KINDS })
    render(<AgentJobs agentId="agent-1" agentName="Alpha Studio Agent" />)
    await waitFor(() => expect(screen.getByText('No jobs yet.')).toBeTruthy())
    expect(screen.getByRole('button', { name: 'Add job' })).toBeTruthy()
  })

  it('says why when the jobs could not be read, and offers nothing to add', async () => {
    routes[`GET ${BASE}/jobs`] = reply(500, { success: false, error: 'Could not load the jobs just now.' })
    render(<AgentJobs agentId="agent-1" agentName="Alpha Studio Agent" />)
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Could not load the jobs just now.'))
    expect(screen.queryByRole('button', { name: 'Add job' })).toBeNull()
    expect(screen.queryByText('No jobs yet.')).toBeNull()
  })

  it('a job row reads kind, time, days and how many people, with its actions and switch', async () => {
    const row = await open()
    expect(within(row).getByText('Not run yet')).toBeTruthy()
    for (const name of ['Run now', 'History', 'Edit', 'Remove']) expect(within(row).getByRole('button', { name })).toBeTruthy()
    const toggle = within(row).getByRole('switch')
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    const named = toggle.getAttribute('aria-labelledby').split(' ').map((id) => document.getElementById(id).textContent)
    expect(named).toEqual(['On', LINE])
  })

  it('one person is "1 person", and days that are not a run are listed', async () => {
    routes[`GET ${BASE}/jobs`] = ok({ jobs: [job({ days: [1, 3], recipients: [{ id: 'p-1', full_name: 'Ana Byrne', qualifies: true }] })], kinds: KINDS })
    await open('Morning sales brief · 07:00 · Mon, Wed · 1 person')
  })

  it('shows the last run: outcome, when and cost in euro', async () => {
    routes[`GET ${BASE}/jobs`] = ok({ jobs: [job({ last_run: { status: 'ok', started_at: '2026-12-01T07:00:05Z', cost_cents: 3.4, emailed_count: 2 } })], kinds: KINDS })
    const row = await open()
    expect(within(row).getByText(`Sent, ${formatWhen('2026-12-01T07:00:05Z')}, €0.03`)).toBeTruthy()
    expect(within(row).queryByText('Not run yet')).toBeNull()
  })

  it.each(Object.entries({
    ok: 'Sent',
    plain: 'Sent as a plain list',
    failed: 'Failed',
    missed: 'Missed (more than 3 hours late)',
    skipped_cap: 'Skipped: spend ceiling reached',
    skipped_off: 'Skipped: Agent access is off',
    running: 'Running',
  }))('a last run with status %s reads "%s"', async (status, label) => {
    routes[`GET ${BASE}/jobs`] = ok({ jobs: [job({ last_run: { status, started_at: '2026-12-01T07:00:05Z', cost_cents: 0, emailed_count: 2 } })], kinds: KINDS })
    const row = await open()
    expect(within(row).getByText(`${label}, ${formatWhen('2026-12-01T07:00:05Z')}, €0.00`)).toBeTruthy()
  })

  it.each(Object.entries({
    ok: 'Ready, nobody emailed',
    plain: 'Plain list ready, nobody emailed',
  }))('a %s run that emailed nobody is not called sent', async (status, label) => {
    routes[`GET ${BASE}/jobs`] = ok({ jobs: [job({ last_run: { status, started_at: '2026-12-01T07:00:05Z', cost_cents: 0, emailed_count: 0 } })], kinds: KINDS })
    const row = await open()
    expect(within(row).getByText(`${label}, ${formatWhen('2026-12-01T07:00:05Z')}, €0.00`)).toBeTruthy()
  })

  it('the switch label reads Off for a job that is off', async () => {
    routes[`GET ${BASE}/jobs`] = ok({ jobs: [job({ enabled: false })], kinds: KINDS })
    const row = await open()
    expect(within(row).getByText('Off')).toBeTruthy()
    expect(within(row).queryByText('On')).toBeNull()
  })

  it('names a person who no longer qualifies and says they will be skipped', async () => {
    routes[`GET ${BASE}/jobs`] = ok({ jobs: [job({ recipients: [{ id: 'p-1', full_name: 'Ana Byrne', qualifies: true }, { id: 'p-9', full_name: 'Gone Person', qualifies: false }] })], kinds: KINDS })
    const row = await open()
    const note = within(row).getByText('No longer qualifies, will be skipped')
    expect(note.parentElement.textContent).toBe('Gone Person: No longer qualifies, will be skipped')
    expect(within(row).queryByText(/Ana Byrne/)).toBeNull()
  })

  it('switches a job off with a PATCH and shows the saved state', async () => {
    routes[`PATCH ${BASE}/jobs/job-1`] = ok({ job: job({ enabled: false }) })
    const row = await open()
    fireEvent.click(within(row).getByRole('switch'))
    await waitFor(() => expect(within(row).getByRole('switch').getAttribute('aria-checked')).toBe('false'))
    expect(calls('PATCH')).toEqual([{ url: `${BASE}/jobs/job-1`, body: { enabled: false } }])
  })

  it('a switch that did not save stays where it was and says why', async () => {
    routes[`PATCH ${BASE}/jobs/job-1`] = reply(500, { success: false, error: 'Could not save the job just now.' })
    const row = await open()
    fireEvent.click(within(row).getByRole('switch'))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Could not save the job just now.'))
    expect(within(row).getByRole('switch').getAttribute('aria-checked')).toBe('true')
  })

  it('Run now posts the request and says it is queued', async () => {
    routes[`POST ${BASE}/jobs/job-1/run`] = ok({ queued_at: '2026-12-01T09:00:00Z' })
    const row = await open()
    expect(within(row).queryByText('Queued. It starts within 5 minutes.')).toBeNull()
    fireEvent.click(within(row).getByRole('button', { name: 'Run now' }))
    await waitFor(() => expect(within(row).getByText('Queued. It starts within 5 minutes.')).toBeTruthy())
    expect(calls('POST')).toEqual([{ url: `${BASE}/jobs/job-1/run`, body: undefined }])
  })

  it('a job that is already waiting for its run shows the queued line', async () => {
    routes[`GET ${BASE}/jobs`] = ok({ jobs: [job({ run_requested_at: '2026-12-01T09:00:00Z' })], kinds: KINDS })
    const row = await open()
    expect(within(row).getByText('Queued. It starts within 5 minutes.')).toBeTruthy()
  })

  it('Run now on a job that is off shows what the server said, and queues nothing', async () => {
    routes[`GET ${BASE}/jobs`] = ok({ jobs: [job({ enabled: false })], kinds: KINDS })
    routes[`POST ${BASE}/jobs/job-1/run`] = reply(409, { success: false, error: 'Switch the job on before running it.', code: 'job_off' })
    const row = await open()
    fireEvent.click(within(row).getByRole('button', { name: 'Run now' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Switch the job on before running it.'))
    expect(within(row).queryByText('Queued. It starts within 5 minutes.')).toBeNull()
  })

  it('Run now while the agent is off shows what the server said, and queues nothing', async () => {
    routes[`POST ${BASE}/jobs/job-1/run`] = reply(409, { success: false, error: 'Switch the agent on before running a job.', code: 'agent_off' })
    const row = await open()
    fireEvent.click(within(row).getByRole('button', { name: 'Run now' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Switch the agent on before running a job.'))
    expect(within(row).queryByText('Queued. It starts within 5 minutes.')).toBeNull()
  })

  it('switching a queued job off takes the queued line away (the server cleared the request)', async () => {
    routes[`GET ${BASE}/jobs`] = ok({ jobs: [job({ run_requested_at: '2026-12-01T09:00:00Z' })], kinds: KINDS })
    routes[`PATCH ${BASE}/jobs/job-1`] = ok({ job: job({ enabled: false, run_requested_at: null }) })
    const row = await open()
    expect(within(row).getByText('Queued. It starts within 5 minutes.')).toBeTruthy()
    fireEvent.click(within(row).getByRole('switch'))
    await waitFor(() => expect(within(row).getByRole('switch').getAttribute('aria-checked')).toBe('false'))
    expect(within(row).queryByText('Queued. It starts within 5 minutes.')).toBeNull()
  })

  it('History opens the runs under the row, and closes again', async () => {
    routes[`GET ${BASE}/jobs/job-1/runs`] = ok({ runs: [] })
    const row = await open()
    const history = within(row).getByRole('button', { name: 'History' })
    expect(history.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(history)
    await waitFor(() => expect(within(row).getByText('No runs yet.')).toBeTruthy())
    expect(history.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(history)
    expect(within(row).queryByText('No runs yet.')).toBeNull()
  })

  it('Add job opens the dialog; the saved job joins the list', async () => {
    routes[`GET ${BASE}/jobs`] = ok({ jobs: [], kinds: KINDS })
    routes[`POST ${BASE}/jobs`] = ok({ job: job({ id: 'job-2' }) }, 201)
    render(<AgentJobs agentId="agent-1" agentName="Alpha Studio Agent" />)
    await waitFor(() => expect(screen.getByText('No jobs yet.')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Add job' }))
    const dialog = screen.getByRole('dialog', { name: 'Add job' })
    await waitFor(() => expect(within(dialog).getByLabelText('Ana Byrne')).toBeTruthy())
    fireEvent.click(within(dialog).getByLabelText('Ana Byrne'))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save job' }))
    await waitFor(() => expect(screen.getByText(LINE)).toBeTruthy())
    expect(calls('POST')).toEqual([{
      url: `${BASE}/jobs`,
      body: { kind: 'sales_brief', local_time: '07:00', days: [1, 2, 3, 4, 5], recipient_ids: ['p-1'], send_when_empty: false },
    }])
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByText('No jobs yet.')).toBeNull()
  })

  it('Edit opens the dialog on that job; the saved job replaces the row', async () => {
    routes[`PATCH ${BASE}/jobs/job-1`] = ok({ job: job({ local_time: '06:15' }) })
    const row = await open()
    fireEvent.click(within(row).getByRole('button', { name: 'Edit' }))
    const dialog = screen.getByRole('dialog', { name: 'Edit job' })
    await waitFor(() => expect(within(dialog).getByLabelText('Ana Byrne').checked).toBe(true))
    fireEvent.change(within(dialog).getByLabelText('Time'), { target: { value: '06:15' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save job' }))
    await waitFor(() => expect(screen.getByText('Morning sales brief · 06:15 · Mon to Fri · 2 people')).toBeTruthy())
    expect(calls('PATCH')[0].body.local_time).toBe('06:15')
    expect(screen.queryByText(LINE)).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('removes a job only after the admin confirms, and drops the row', async () => {
    routes[`DELETE ${BASE}/jobs/job-1`] = ok()
    const row = await open()
    fireEvent.click(within(row).getByRole('button', { name: 'Remove' }))
    expect(calls('DELETE')).toEqual([])
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('Remove this job? Its past briefs are kept.')).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove job' }))
    await waitFor(() => expect(screen.queryByText(LINE)).toBeNull())
    expect(calls('DELETE')).toEqual([{ url: `${BASE}/jobs/job-1`, body: undefined }])
    expect(screen.getByText('No jobs yet.')).toBeTruthy()
  })

  it('cancelling the confirmation removes nothing', async () => {
    const row = await open()
    fireEvent.click(within(row).getByRole('button', { name: 'Remove' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))
    expect(calls('DELETE')).toEqual([])
    expect(screen.getByText(LINE)).toBeTruthy()
  })

  it('every button states its type, so none can submit a form by accident', async () => {
    const row = await open()
    fireEvent.click(within(row).getByRole('button', { name: 'Edit' }))
    await waitFor(() => expect(within(screen.getByRole('dialog')).getByLabelText('Ana Byrne')).toBeTruthy())
    for (const b of screen.getAllByRole('button')) expect(b.getAttribute('type'), b.textContent || b.getAttribute('aria-label')).toBe('button')
    for (const b of screen.getAllByRole('switch')) expect(b.getAttribute('type')).toBe('button')
  })
})

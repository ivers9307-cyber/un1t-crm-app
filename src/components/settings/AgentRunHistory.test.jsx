// @vitest-environment jsdom
//
// MCPAGENT.2 — a job's history on the Agent access card: the last runs (when,
// outcome, cost, people emailed) and, per run, the tools it called.

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react'

import AgentRunHistory, { RUN_STATUS_LABELS, formatCost, formatWhen } from './AgentRunHistory'

const run = (over = {}) => ({
  id: 'run-1', trigger: 'scheduled', status: 'ok', error_code: null,
  started_at: '2026-12-01T07:00:05Z', finished_at: '2026-12-01T07:00:40Z',
  cost_cents: 3.4, emailed_count: 2, skipped_recipients: 0,
  calls: [
    { tool: 'list_pipeline', ok: true, error_code: null, duration_ms: 182 },
    { tool: 'get_contact', ok: false, error_code: 'not_found', duration_ms: 12 },
  ],
  ...over,
})

let fetchMock
const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body })
beforeEach(() => {
  fetchMock = vi.fn(async () => reply(200, { success: true, data: { runs: [run()] } }))
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('RUN_STATUS_LABELS', () => {
  it('names every status a run can have, in plain words', () => {
    expect(RUN_STATUS_LABELS).toEqual({
      ok: 'Sent',
      plain: 'Sent as a plain list',
      failed: 'Failed',
      missed: 'Missed (more than 3 hours late)',
      skipped_cap: 'Skipped: spend ceiling reached',
      skipped_off: 'Skipped: Agent access is off',
      running: 'Running',
    })
  })
})

describe('formatCost', () => {
  it('shows cents, whole or fractional, as euro with two decimals', () => {
    expect(formatCost(0)).toBe('€0.00')
    expect(formatCost(3.4)).toBe('€0.03')
    expect(formatCost(125)).toBe('€1.25')
    expect(formatCost(null)).toBe('€0.00')
  })
})

describe('AgentRunHistory', () => {
  it('loads the runs of that job when it opens and lists them under the four columns', async () => {
    render(<AgentRunHistory agentId="agent-1" jobId="job-1" />)
    await waitFor(() => expect(screen.getByText('Sent')).toBeTruthy())
    expect(fetchMock.mock.calls[0][0]).toBe('/api/settings/org-agents/agent-1/jobs/job-1/runs')
    expect(fetchMock.mock.calls[0][1].method).toBe('GET')
    expect(screen.getAllByRole('columnheader').map((th) => th.textContent)).toEqual(['When', 'Outcome', 'Cost', 'People emailed'])
    const row = screen.getByText('Sent').closest('tr')
    expect(within(row).getByText(formatWhen('2026-12-01T07:00:05Z'))).toBeTruthy()
    expect(within(row).getByText('€0.03')).toBeTruthy()
    expect(within(row).getByText('2')).toBeTruthy()
  })

  it('says so when there are no runs', async () => {
    fetchMock.mockResolvedValueOnce(reply(200, { success: true, data: { runs: [] } }))
    render(<AgentRunHistory agentId="agent-1" jobId="job-1" />)
    await waitFor(() => expect(screen.getByText('No runs yet.')).toBeTruthy())
    expect(screen.queryByRole('table')).toBeNull()
  })

  it.each(Object.entries({
    ok: 'Sent',
    plain: 'Sent as a plain list',
    failed: 'Failed',
    missed: 'Missed (more than 3 hours late)',
    skipped_cap: 'Skipped: spend ceiling reached',
    skipped_off: 'Skipped: Agent access is off',
    running: 'Running',
  }))('a run with status %s reads "%s"', async (status, label) => {
    fetchMock.mockResolvedValueOnce(reply(200, { success: true, data: { runs: [run({ status })] } }))
    render(<AgentRunHistory agentId="agent-1" jobId="job-1" />)
    await waitFor(() => expect(screen.getByText(label)).toBeTruthy())
  })

  it('a failed run also shows its error code', async () => {
    fetchMock.mockResolvedValueOnce(reply(200, { success: true, data: { runs: [run({ status: 'failed', error_code: 'timed_out', emailed_count: null })] } }))
    render(<AgentRunHistory agentId="agent-1" jobId="job-1" />)
    await waitFor(() => expect(screen.getByText('Failed')).toBeTruthy())
    const code = screen.getByText('timed_out')
    expect(code.className).toMatch(/\bfont-mono\b/)
    expect(code.className).toMatch(/\btext-un1t-subtle\b/)
  })

  it('a run that did not fail never shows an error code', async () => {
    fetchMock.mockResolvedValueOnce(reply(200, { success: true, data: { runs: [run({ status: 'plain', error_code: 'model_failed' })] } }))
    render(<AgentRunHistory agentId="agent-1" jobId="job-1" />)
    await waitFor(() => expect(screen.getByText('Sent as a plain list')).toBeTruthy())
    expect(screen.queryByText('model_failed')).toBeNull()
  })

  it('counts the people who were skipped beside the people emailed', async () => {
    fetchMock.mockResolvedValueOnce(reply(200, { success: true, data: { runs: [run({ emailed_count: 3, skipped_recipients: 1 })] } }))
    render(<AgentRunHistory agentId="agent-1" jobId="job-1" />)
    await waitFor(() => expect(screen.getByText('3 (1 skipped)')).toBeTruthy())
  })

  it('counts the emails that could not be sent, beside the skipped, only when above zero', async () => {
    fetchMock.mockResolvedValueOnce(reply(200, {
      success: true,
      data: {
        runs: [
          run({ id: 'r1', emailed_count: 3, skipped_recipients: 1, failed_recipients: 1 }),
          run({ id: 'r2', emailed_count: 4, skipped_recipients: 0, failed_recipients: 2 }),
          run({ id: 'r3', emailed_count: 0, skipped_recipients: 0, failed_recipients: 3, status: 'failed', error_code: 'delivery_failed' }),
          run({ id: 'r4', emailed_count: 5, skipped_recipients: 0, failed_recipients: 0 }),
          run({ id: 'r5', emailed_count: 6, skipped_recipients: null, failed_recipients: null }),
        ],
      },
    }))
    render(<AgentRunHistory agentId="agent-1" jobId="job-1" />)
    await waitFor(() => expect(screen.getByText('3 (1 skipped, 1 failed)')).toBeTruthy())
    expect(screen.getByText('4 (2 failed)')).toBeTruthy()
    expect(screen.getByText('0 (3 failed)')).toBeTruthy()
    expect(screen.getByText('5')).toBeTruthy()
    expect(screen.getByText('6')).toBeTruthy()
  })

  it('a run expands to its tool calls: the tool, worked or the error code, and how long', async () => {
    render(<AgentRunHistory agentId="agent-1" jobId="job-1" />)
    await waitFor(() => expect(screen.getByText('Sent')).toBeTruthy())
    expect(screen.queryByText('list_pipeline · Worked · 182 ms')).toBeNull()
    const toggle = screen.getByRole('button', { name: formatWhen('2026-12-01T07:00:05Z') })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText('list_pipeline · Worked · 182 ms')).toBeTruthy()
    expect(screen.getByText('get_contact · not_found · 12 ms')).toBeTruthy()
    fireEvent.click(toggle)
    expect(screen.queryByText('list_pipeline · Worked · 182 ms')).toBeNull()
  })

  it('a run without tool calls says so when expanded', async () => {
    fetchMock.mockResolvedValueOnce(reply(200, { success: true, data: { runs: [run({ calls: [] })] } }))
    render(<AgentRunHistory agentId="agent-1" jobId="job-1" />)
    await waitFor(() => expect(screen.getByText('Sent')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: formatWhen('2026-12-01T07:00:05Z') }))
    expect(screen.getByText('No tool calls.')).toBeTruthy()
  })

  it('says why when the history could not be read', async () => {
    fetchMock.mockResolvedValueOnce(reply(500, { success: false, error: 'Could not load the history just now.' }))
    render(<AgentRunHistory agentId="agent-1" jobId="job-1" />)
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Could not load the history just now.'))
    expect(screen.queryByText('No runs yet.')).toBeNull()
  })

  it('every button states its type', async () => {
    render(<AgentRunHistory agentId="agent-1" jobId="job-1" />)
    await waitFor(() => expect(screen.getByText('Sent')).toBeTruthy())
    const buttons = screen.getAllByRole('button')
    expect(buttons.length).toBeGreaterThan(0)
    for (const b of buttons) expect(b.getAttribute('type'), b.textContent).toBe('button')
  })
})

describe('AgentRunHistory: Send again', () => {
  const people = [
    { id: 'p1', full_name: 'Ann', qualifies: true },
    { id: 'p2', full_name: 'Olga', qualifies: false },
  ]
  const open = async (over, recipients = people) => {
    fetchMock.mockImplementation(async (url, init) => (init.method === 'GET'
      ? reply(200, { success: true, data: { runs: [run({ has_brief: true, ...over })] } })
      : reply(200, { success: true, data: { sent_to: 'Ann' } })))
    render(<AgentRunHistory agentId="agent-1" jobId="job-1" recipients={recipients} />)
    await waitFor(() => expect(screen.getByText('Sent')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { expanded: false }))
  }

  it('offers only the people who qualify, and sends the stored brief to the one picked', async () => {
    await open()
    const select = screen.getByLabelText('Send this brief again to')
    expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual(['Choose a person', 'Ann'])
    const button = screen.getByRole('button', { name: 'Send again' })
    expect(button.disabled).toBe(true)
    fireEvent.change(select, { target: { value: 'p1' } })
    fireEvent.click(button)
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Sent to Ann.'))
    const [url, init] = fetchMock.mock.calls[1]
    expect(url).toBe('/api/settings/org-agents/agent-1/jobs/job-1/runs/run-1/resend')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({ profile_id: 'p1' })
  })

  it('shows the server\'s reason when the send is refused', async () => {
    await open()
    fetchMock.mockImplementation(async () => reply(502, { success: false, error: 'The email could not be sent just now.' }))
    fireEvent.change(screen.getByLabelText('Send this brief again to'), { target: { value: 'p1' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send again' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('The email could not be sent just now.'))
  })

  it('a run that made no brief offers nothing, and an empty list says so', async () => {
    await open({ has_brief: false })
    expect(screen.queryByLabelText('Send this brief again to')).toBeNull()
    cleanup()
    await open({}, [])
    expect(screen.getByText("Nobody on this job's list can be sent the brief.")).toBeTruthy()
  })
})

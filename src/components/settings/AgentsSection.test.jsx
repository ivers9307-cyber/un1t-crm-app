// @vitest-environment jsdom
//
// MCPAGENT.1 — the Agents section of the Agent access card: list, add, switch
// on and off, permissions (with the pay switch and the spend ceiling), remove.

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react'

import AgentsSection from './AgentsSection'
import { DEFAULT_WEB_PERMISSIONS_BY_ROLE } from 'shared/permissions'

const ORG = 'org-1'
const STUDIOS = [{ id: 'loc-a', name: 'Alpha Studio' }, { id: 'loc-b', name: 'Beta Studio' }]
const agent = (over = {}) => ({
  id: 'agent-1', name: 'Alpha Studio Agent', location_id: 'loc-a', location_name: 'Alpha Studio', role: 'staff',
  enabled: true, may_read_pay: false, daily_spend_cap_cents: 200, permissions: {}, created_at: '2026-11-30T10:00:00Z', ...over,
})

let fetchMock
const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body })
beforeEach(() => {
  fetchMock = vi.fn(async () => reply(200, { success: true, data: { agent: agent() } }))
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const lastCall = () => {
  const [url, init] = fetchMock.mock.calls.at(-1)
  return { url, method: init?.method, body: init?.body ? JSON.parse(init.body) : undefined }
}

describe('AgentsSection', () => {
  it('says what an agent is, and that there are none yet', () => {
    render(<AgentsSection organizationId={ORG} agents={[]} studios={STUDIOS} />)
    expect(screen.getByText('Agents')).toBeTruthy()
    expect(screen.getByText('An agent works as the studio, not as a person. Give it a job to put it to work.')).toBeTruthy()
    expect(screen.getByText('No agents yet.')).toBeTruthy()
  })

  it('says so when the agents could not be read, and offers nothing to press', () => {
    render(<AgentsSection organizationId={ORG} agents={null} studios={STUDIOS} />)
    expect(screen.getByText('Could not load the agents just now. Reload the page to try again.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Add agent' })).toBeNull()
  })

  it('lists each agent with its studio and role', () => {
    render(<AgentsSection organizationId={ORG} agents={[agent(), agent({ id: 'agent-2', name: 'Beta Brief', location_id: 'loc-b', location_name: 'Beta Studio', role: 'head_coach', enabled: false })]} studios={STUDIOS} />)
    expect(screen.getByText('Alpha Studio Agent')).toBeTruthy()
    expect(screen.getByText('Alpha Studio · Staff')).toBeTruthy()
    expect(screen.getByText('Beta Studio · Head coach')).toBeTruthy()
    const switches = screen.getAllByRole('switch')
    expect(switches.map((s) => s.getAttribute('aria-checked'))).toEqual(['true', 'false'])
  })

  it('every button states its type, so none can submit a form by accident', () => {
    render(<AgentsSection organizationId={ORG} agents={[agent()]} studios={STUDIOS} />)
    fireEvent.click(screen.getByRole('button', { name: 'Add agent' }))
    for (const b of screen.getAllByRole('button')) expect(b.getAttribute('type'), b.textContent).toBeTruthy()
    for (const b of screen.getAllByRole('switch')) expect(b.getAttribute('type')).toBe('button')
  })

  it('adds an agent: the name is pre-filled from the studio and only agent roles are offered', async () => {
    fetchMock.mockResolvedValueOnce(reply(201, { success: true, data: { agent: agent({ id: 'agent-9', name: 'Beta Studio Agent', location_id: 'loc-b', location_name: 'Beta Studio', role: 'manager' }) } }))
    render(<AgentsSection organizationId={ORG} agents={[]} studios={STUDIOS} />)
    fireEvent.click(screen.getByRole('button', { name: 'Add agent' }))
    expect(screen.getByLabelText('Name').value).toBe('Alpha Studio Agent')
    fireEvent.change(screen.getByLabelText('Studio'), { target: { value: 'loc-b' } })
    expect(screen.getByLabelText('Name').value).toBe('Beta Studio Agent')
    expect(within(screen.getByLabelText('Role')).getAllByRole('option').map((o) => o.value)).toEqual(['staff', 'reception', 'head_coach', 'manager'])
    fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'manager' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create agent' }))
    await waitFor(() => expect(screen.getByText('Beta Studio · Manager')).toBeTruthy())
    expect(lastCall()).toEqual({ url: '/api/settings/org-agents', method: 'POST', body: { organization_id: ORG, location_id: 'loc-b', name: 'Beta Studio Agent', role: 'manager' } })
    expect(screen.queryByText('No agents yet.')).toBeNull()
  })

  it('a name the admin typed is kept when the studio changes', () => {
    render(<AgentsSection organizationId={ORG} agents={[]} studios={STUDIOS} />)
    fireEvent.click(screen.getByRole('button', { name: 'Add agent' }))
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Morning Brief' } })
    fireEvent.change(screen.getByLabelText('Studio'), { target: { value: 'loc-b' } })
    expect(screen.getByLabelText('Name').value).toBe('Morning Brief')
  })

  it.each([
    ['name_taken', 'Another agent at this studio already has that name.'],
    ['limit_reached', 'A studio can have up to 5 agents.'],
  ])('shows the server\'s reason for %s and keeps the form open', async (code, error) => {
    fetchMock.mockResolvedValueOnce(reply(409, { success: false, error, code }))
    render(<AgentsSection organizationId={ORG} agents={[]} studios={STUDIOS} />)
    fireEvent.click(screen.getByRole('button', { name: 'Add agent' }))
    fireEvent.click(screen.getByRole('button', { name: 'Create agent' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(error))
    expect(screen.getByLabelText('Name')).toBeTruthy()
  })

  it('a save that got no answer says it is not known whether it saved', async () => {
    fetchMock.mockRejectedValueOnce(new Error('offline'))
    render(<AgentsSection organizationId={ORG} agents={[]} studios={STUDIOS} />)
    fireEvent.click(screen.getByRole('button', { name: 'Add agent' }))
    fireEvent.click(screen.getByRole('button', { name: 'Create agent' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('No answer came back, so it is not known whether this was saved. Reload the page to check.'))
  })

  it('switches an agent off with a PATCH and shows the saved state', async () => {
    fetchMock.mockResolvedValueOnce(reply(200, { success: true, data: { agent: agent({ enabled: false }) } }))
    render(<AgentsSection organizationId={ORG} agents={[agent()]} studios={STUDIOS} />)
    fireEvent.click(screen.getByRole('switch'))
    await waitFor(() => expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('false'))
    expect(lastCall()).toEqual({ url: '/api/settings/org-agents/agent-1', method: 'PATCH', body: { enabled: false } })
  })

  it('a switch that did not save stays where it was and says why', async () => {
    fetchMock.mockResolvedValueOnce(reply(500, { success: false, error: 'Could not save the agent just now.' }))
    render(<AgentsSection organizationId={ORG} agents={[agent()]} studios={STUDIOS} />)
    fireEvent.click(screen.getByRole('switch'))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Could not save the agent just now.'))
    expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('true')
  })

  it('removes an agent only after the admin confirms, and drops the row', async () => {
    fetchMock.mockResolvedValueOnce(reply(200, { success: true }))
    render(<AgentsSection organizationId={ORG} agents={[agent()]} studios={STUDIOS} />)
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    expect(screen.getByText('Remove Alpha Studio Agent? Its history is kept under its name. This cannot be undone.')).toBeTruthy()
    expect(fetchMock).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Remove agent' }))
    await waitFor(() => expect(screen.queryByText('Alpha Studio Agent')).toBeNull())
    expect(lastCall()).toMatchObject({ url: '/api/settings/org-agents/agent-1', method: 'DELETE' })
  })

  it('cancelling the confirmation removes nothing', () => {
    render(<AgentsSection organizationId={ORG} agents={[agent()]} studios={STUDIOS} />)
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(fetchMock).not.toHaveBeenCalled()
    expect(screen.getByText('Alpha Studio Agent')).toBeTruthy()
  })
})

describe('AgentsSection — jobs (MCPAGENT.2)', () => {
  const jobsReply = () => reply(200, { success: true, data: { jobs: [], kinds: [] } })

  it('the Jobs button opens that agent\'s jobs under its row, loading them then, and closes them again', async () => {
    fetchMock.mockResolvedValue(jobsReply())
    render(<AgentsSection organizationId={ORG} agents={[agent(), agent({ id: 'agent-2', name: 'Beta Brief', location_id: 'loc-b', location_name: 'Beta Studio' })]} studios={STUDIOS} />)
    expect(fetchMock).not.toHaveBeenCalled()
    const row = screen.getByText('Beta Brief').closest('li')
    const button = within(row).getByRole('button', { name: 'Jobs' })
    expect(button.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(button)
    await waitFor(() => expect(within(row).getByText('No jobs yet.')).toBeTruthy())
    expect(button.getAttribute('aria-expanded')).toBe('true')
    expect(fetchMock.mock.calls.map(([url, init]) => `${init.method} ${url}`)).toEqual(['GET /api/settings/org-agents/agent-2/jobs'])
    expect(within(row).getByRole('region', { name: 'Jobs of Beta Brief' })).toBeTruthy()
    fireEvent.click(button)
    expect(screen.queryByText('No jobs yet.')).toBeNull()
  })

  it('opening another agent\'s jobs closes the first', async () => {
    fetchMock.mockResolvedValue(jobsReply())
    render(<AgentsSection organizationId={ORG} agents={[agent(), agent({ id: 'agent-2', name: 'Beta Brief', location_id: 'loc-b', location_name: 'Beta Studio' })]} studios={STUDIOS} />)
    const [first, second] = screen.getAllByRole('button', { name: 'Jobs' })
    fireEvent.click(first)
    await waitFor(() => expect(screen.getByRole('region', { name: 'Jobs of Alpha Studio Agent' })).toBeTruthy())
    fireEvent.click(second)
    await waitFor(() => expect(screen.getByRole('region', { name: 'Jobs of Beta Brief' })).toBeTruthy())
    expect(screen.queryByRole('region', { name: 'Jobs of Alpha Studio Agent' })).toBeNull()
    await waitFor(() => expect(screen.getByText('No jobs yet.')).toBeTruthy())
  })

  it('with the jobs open every button still states its type', async () => {
    fetchMock.mockResolvedValue(jobsReply())
    render(<AgentsSection organizationId={ORG} agents={[agent()]} studios={STUDIOS} />)
    fireEvent.click(screen.getByRole('button', { name: 'Jobs' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add job' })).toBeTruthy())
    for (const b of screen.getAllByRole('button')) expect(b.getAttribute('type'), b.textContent).toBeTruthy()
  })
})

describe('AgentsSection — permissions', () => {
  const open = (a = agent()) => {
    render(<AgentsSection organizationId={ORG} agents={[a]} studios={STUDIOS} />)
    fireEvent.click(screen.getByRole('button', { name: 'Permissions' }))
    return screen.getByRole('dialog')
  }
  const row = (dialog, label) => within(dialog).getByText(label).closest('[data-permission]')

  it('shows the pay switch off, with what it means, and the ceiling in euro', () => {
    const dialog = open()
    const pay = within(dialog).getByRole('switch', { name: 'May read pay' })
    expect(pay.getAttribute('aria-checked')).toBe('false')
    expect(within(dialog).getByText('Lets this agent read salaries and hourly rates where a tool allows it. Off unless you switch it on.')).toBeTruthy()
    expect(within(dialog).getByLabelText('Daily spend ceiling (€)').value).toBe('2.00')
  })

  it('shows each permission as the role default until it is overridden', () => {
    const dialog = open(agent({ permissions: { email: true } }))
    const contacts = row(dialog, 'Contacts')
    const expected = DEFAULT_WEB_PERMISSIONS_BY_ROLE.staff.contacts === true
    expect(within(contacts).getByRole('switch').getAttribute('aria-checked')).toBe(String(expected))
    expect(within(contacts).getByText(`${expected ? 'On' : 'Off'} (role default)`)).toBeTruthy()
    const email = row(dialog, 'Email Marketing')
    expect(within(email).getByRole('switch').getAttribute('aria-checked')).toBe('true')
    expect(within(email).getByText('On')).toBeTruthy()
    expect(within(email).getByRole('button', { name: 'Reset to default' })).toBeTruthy()
    expect(within(contacts).queryByRole('button', { name: 'Reset to default' })).toBeNull()
  })

  it('never offers Connect an Agent: that permission is for people', () => {
    const dialog = open()
    expect(within(dialog).queryByText('Connect an Agent')).toBeNull()
  })

  it('toggling a permission saves the whole override set with that one change', async () => {
    const expected = DEFAULT_WEB_PERMISSIONS_BY_ROLE.staff.contacts === true
    fetchMock.mockResolvedValueOnce(reply(200, { success: true, data: { agent: agent({ permissions: { email: true, contacts: !expected } }) } }))
    const dialog = open(agent({ permissions: { email: true } }))
    fireEvent.click(within(row(dialog, 'Contacts')).getByRole('switch'))
    await waitFor(() => expect(within(row(dialog, 'Contacts')).getByRole('switch').getAttribute('aria-checked')).toBe(String(!expected)))
    expect(lastCall()).toEqual({ url: '/api/settings/org-agents/agent-1', method: 'PATCH', body: { permissions: { email: true, contacts: !expected } } })
  })

  it('Reset to default removes only that override', async () => {
    fetchMock.mockResolvedValueOnce(reply(200, { success: true, data: { agent: agent({ permissions: { contacts: false } }) } }))
    const dialog = open(agent({ permissions: { email: true, contacts: false } }))
    fireEvent.click(within(row(dialog, 'Email Marketing')).getByRole('button', { name: 'Reset to default' }))
    await waitFor(() => expect(within(row(dialog, 'Email Marketing')).queryByRole('button', { name: 'Reset to default' })).toBeNull())
    expect(lastCall().body).toEqual({ permissions: { contacts: false } })
  })

  it('switching pay on is one PATCH of that switch', async () => {
    fetchMock.mockResolvedValueOnce(reply(200, { success: true, data: { agent: agent({ may_read_pay: true }) } }))
    const dialog = open()
    fireEvent.click(within(dialog).getByRole('switch', { name: 'May read pay' }))
    await waitFor(() => expect(within(dialog).getByRole('switch', { name: 'May read pay' }).getAttribute('aria-checked')).toBe('true'))
    expect(lastCall().body).toEqual({ may_read_pay: true })
  })

  it('saves the ceiling in cents, and refuses one that is not an amount between 0 and 50', async () => {
    fetchMock.mockResolvedValueOnce(reply(200, { success: true, data: { agent: agent({ daily_spend_cap_cents: 350 }) } }))
    const dialog = open()
    const input = within(dialog).getByLabelText('Daily spend ceiling (€)')
    fireEvent.change(input, { target: { value: '3.50' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save ceiling' }))
    await waitFor(() => expect(lastCall().body).toEqual({ daily_spend_cap_cents: 350 }))
    fetchMock.mockClear()
    for (const bad of ['', 'lots', '-1', '50.01']) {
      fireEvent.change(input, { target: { value: bad } })
      fireEvent.click(within(dialog).getByRole('button', { name: 'Save ceiling' }))
      expect(within(dialog).getByRole('alert').textContent).toBe('Enter an amount between €0 and €50.')
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('changing the role is saved and the defaults shown follow it', async () => {
    fetchMock.mockResolvedValueOnce(reply(200, { success: true, data: { agent: agent({ role: 'manager' }) } }))
    const dialog = open()
    fireEvent.change(within(dialog).getByLabelText('Role'), { target: { value: 'manager' } })
    await waitFor(() => expect(lastCall().body).toEqual({ role: 'manager' }))
    const expected = DEFAULT_WEB_PERMISSIONS_BY_ROLE.manager.email === true
    await waitFor(() => expect(within(row(dialog, 'Email Marketing')).getByRole('switch').getAttribute('aria-checked')).toBe(String(expected)))
  })
})

describe('AgentsSection — names and labels (AGENTROW.1)', () => {
  it('every switch is named for what it switches', () => {
    render(<AgentsSection organizationId={ORG} agents={[agent()]} studios={STUDIOS} />)
    expect(screen.getByRole('switch', { name: 'Alpha Studio Agent' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Permissions' }))
    expect(screen.getByRole('switch', { name: 'May read pay' })).toBeTruthy()
    expect(screen.getByRole('switch', { name: 'Contacts' })).toBeTruthy()
    const unnamed = screen.getAllByRole('switch').filter((el) => {
      const ids = (el.getAttribute('aria-labelledby') || '').split(' ').filter(Boolean)
      const text = ids.map((id) => document.getElementById(id)?.textContent || '').join('').trim()
      return !text && !el.getAttribute('aria-label')
    })
    expect(unnamed).toEqual([])
  })

  it('the agent row wraps and never cuts the name', () => {
    render(<AgentsSection organizationId={ORG} agents={[agent()]} studios={STUDIOS} />)
    const name = screen.getByText('Alpha Studio Agent')
    expect(name.className).not.toMatch(/\btruncate\b/)
    expect(name.closest('li').className).toMatch(/\bflex-wrap\b/)
  })
})

// @vitest-environment jsdom
//
// MCP.1 — Connected apps on /account: the grants come from the browser
// client (supabase.auth.oauth.listGrants), usage from our own route, and
// Revoke goes through revokeGrant({ clientId }) after a confirm.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react'

const listGrants = vi.fn()
const revokeGrant = vi.fn()
vi.mock('@/lib/supabase', () => ({
  createBrowserClient: () => ({ auth: { oauth: { listGrants, revokeGrant } } }),
}))
vi.mock('@/lib/use-viewer-zone', () => ({ useViewerZone: () => null }))

import ConnectedAppsCard from './ConnectedAppsCard'

const C1 = '20000000-0000-4000-8000-000000000001'
const URL_ = 'https://crm.example.test/api/mcp'
const GRANT = {
  client: { id: C1, name: 'Claude', uri: 'https://claude.ai', logo_uri: '' },
  scopes: ['openid'],
  granted_at: '2026-10-20T09:00:00.000Z',
}
const USAGE = { success: true, data: { clients: [{ client_id: C1, last_used_at: '2026-10-31T09:30:00.000Z', calls_7d: 12 }] } }

let usageBody
beforeEach(() => {
  listGrants.mockReset()
  revokeGrant.mockReset()
  usageBody = USAGE
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => usageBody })))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

/** Answers the question the card asks in the page. */
const answer = async (name) => fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name }))

describe('ConnectedAppsCard', () => {
  it('lists grants with usage and revokes through revokeGrant', async () => {
    listGrants.mockResolvedValueOnce({ data: [GRANT], error: null }).mockResolvedValueOnce({ data: [], error: null })
    revokeGrant.mockResolvedValue({ data: {}, error: null })

    render(<ConnectedAppsCard connectorUrl={URL_} />)

    expect(await screen.findByText('Claude')).toBeTruthy()
    expect(await screen.findByText(/12 calls in the last 7 days/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /revoke/i }))
    await answer('Disconnect')
    await waitFor(() => expect(revokeGrant).toHaveBeenCalledWith({ clientId: C1 }))
    // reloaded: the empty state shows once the list is empty
    expect(await screen.findByText(/Nothing connected/)).toBeTruthy()
    expect(listGrants).toHaveBeenCalledTimes(2)
  })

  it('does nothing when the confirm is declined', async () => {
    listGrants.mockResolvedValue({ data: [GRANT], error: null })
    render(<ConnectedAppsCard connectorUrl={URL_} />)
    fireEvent.click(await screen.findByRole('button', { name: /revoke/i }))
    await answer('Cancel')
    expect(revokeGrant).not.toHaveBeenCalled()
  })

  it('shows the empty state with the connector URL', async () => {
    listGrants.mockResolvedValue({ data: [], error: null })
    render(<ConnectedAppsCard connectorUrl={URL_} />)
    expect(await screen.findByText(/Nothing connected/)).toBeTruthy()
    expect(screen.getByText(/https:\/\/crm\.example\.test\/api\/mcp/)).toBeTruthy()
  })

  it('shows the empty state without an address when the connector URL is unavailable', async () => {
    listGrants.mockResolvedValue({ data: [], error: null })
    render(<ConnectedAppsCard connectorUrl={null} />)
    const text = (await screen.findByText(/Nothing connected/)).textContent
    expect(text).toBe('Nothing connected. Add the CRM in Claude.')
  })

  it('shows a refusal from revokeGrant instead of dropping the row', async () => {
    listGrants.mockResolvedValue({ data: [GRANT], error: null })
    revokeGrant.mockResolvedValue({ data: null, error: { message: 'nope' } })
    render(<ConnectedAppsCard connectorUrl={URL_} />)
    fireEvent.click(await screen.findByRole('button', { name: /revoke/i }))
    await answer('Disconnect')
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(screen.getByText('Claude')).toBeTruthy()
  })

  it('a failed grant read is an error, never "nothing connected"', async () => {
    listGrants.mockResolvedValue({ data: null, error: { message: 'down' } })
    render(<ConnectedAppsCard connectorUrl={URL_} />)
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(screen.queryByText(/Nothing connected/)).toBeNull()
    expect(screen.queryByRole('button', { name: /revoke/i })).toBeNull()
  })

  it('a failed reload after a revoke shows the error, not "nothing connected"', async () => {
    listGrants.mockResolvedValueOnce({ data: [GRANT], error: null }).mockResolvedValueOnce({ data: null, error: { message: 'down' } })
    revokeGrant.mockResolvedValue({ data: {}, error: null })
    render(<ConnectedAppsCard connectorUrl={URL_} />)
    fireEvent.click(await screen.findByRole('button', { name: /revoke/i }))
    await answer('Disconnect')
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(screen.queryByText(/Nothing connected/)).toBeNull()
  })

  it('skips a grant with no client and never prints "Last used null"', async () => {
    listGrants.mockResolvedValue({ data: [{ scopes: [], granted_at: GRANT.granted_at }, { client: {}, scopes: [] }, GRANT], error: null })
    usageBody = { success: true, data: { clients: [{ client_id: C1, last_used_at: 'not a date', calls_7d: 2 }] } }
    render(<ConnectedAppsCard connectorUrl={URL_} />)
    expect(await screen.findByText('Claude')).toBeTruthy()
    expect(await screen.findByText(/2 calls in the last 7 days/)).toBeTruthy()
    expect(screen.getAllByRole('button', { name: /revoke/i })).toHaveLength(1)
    expect(screen.queryByText(/Last used null/)).toBeNull()
  })

  it('still lists the grants when usage cannot be read', async () => {
    listGrants.mockResolvedValue({ data: [GRANT], error: null })
    usageBody = { success: false, error: 'x' }
    render(<ConnectedAppsCard connectorUrl={URL_} />)
    expect(await screen.findByText('Claude')).toBeTruthy()
    expect(screen.queryByText(/calls in the last 7 days/)).toBeNull()
  })
})

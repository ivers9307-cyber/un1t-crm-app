// @vitest-environment jsdom
//
// LOOK.4.9: what the live board sends when a coach ends, pairs, claims or
// switches test mode, and that only "End all" asks first.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { render, cleanup, screen, fireEvent, waitFor } from '@testing-library/react'
import { answerAsk } from '@/components/answer-ask.test-helper.js'
import LiveClassClient from './LiveClassClient.jsx'

const S = (id, n) => ({ id, contactFirstName: n, contactName: `${n} Example`, currentBpm: 120, maxHrUsed: 190, lastSampleAt: new Date().toISOString() })
let live, calls
beforeEach(() => {
  calls = []
  live = { ok: true, sessions: [S('s1', 'Ash'), S('s2', 'Bo')], available_straps: [{ device_key: 'ant:12345', protocol: 'ant', name: 'Strap', lastBpm: 90, bridgeId: 'b1' }], roster: [], occurrence: null, test_mode_until: null }
  vi.stubGlobal('fetch', vi.fn(async (url, init) => {
    const u = String(url)
    if (init?.method) calls.push([u, init.method, init.body ? JSON.parse(init.body) : null])
    let body = live
    if (u.includes('/contacts')) body = { ok: true, class_name: 'Lift', contacts: [{ id: 'c1', name: 'Cam Example', on_roster: true }] }
    if (u.includes('/detections')) body = { ok: true, detections: [{ id: 'd1', device_key: 'ant:777', protocol: 'ant', last_name: 'Walsh', linked_contact: null, live_now: false, visit_count: 2, last_bpm: null, last_seen_at: new Date().toISOString() }] }
    if (u.includes('/test-mode')) body = { ok: true, test_mode_until: new Date(Date.now() + 7.2e6).toISOString() }
    return { ok: true, status: 200, json: async () => body }
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
const open = async () => {
  render(<LiveClassClient locationId="loc1" locationName="Studio" canMutate />)
  await screen.findByText('Ash')
}

describe('LiveClassClient: what it sends', () => {
  it('End all asks, No sends nothing, Yes ends all', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: /End all sessions/ }))
    expect(answerAsk(false).trim()).toBe('End all 2 active sessions?')
    expect(calls).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: /End all sessions/ }))
    answerAsk(true)
    await waitFor(() => expect(calls).toEqual([['/api/live/loc1/end-all', 'POST', null]]))
  })
  it('ending one session is one press, with no question', async () => {
    await open()
    fireEvent.click(screen.getAllByTitle('End this session')[1])
    await waitFor(() => expect(calls).toEqual([['/api/live/sessions/s2/end', 'POST', null]]))
    expect(screen.queryByRole('dialog')).toBeNull()
  })
  it('Pair sends the strap, its bridge and the member', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: /^Pair$/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Cam Example' }))
    await waitFor(() => expect(calls).toEqual([['/api/live/loc1/pair', 'POST', { device_key: 'ant:12345', contact_id: 'c1', bridge_id: 'b1' }]]))
    await waitFor(() => expect(screen.queryByPlaceholderText('Search members…')).toBeNull())
  })
  it('test mode goes on for two hours, then off', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: /Enable HR test mode/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Turn off' }))
    await waitFor(() => expect(calls).toEqual([['/api/live/loc1/test-mode', 'POST', { minutes: 120 }], ['/api/live/loc1/test-mode', 'DELETE', null]]))
  })
  it('Claim registers the strap with the chosen type and its own name', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'Detected' }))
    fireEvent.click(await screen.findByRole('button', { name: /Claim/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Watch' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Cam Example' }))
    await waitFor(() => expect(calls).toEqual([['/api/live/loc1/register-device', 'POST', { device_key: 'ant:777', contact_id: 'c1', device_type: 'watch', label: 'Walsh' }]]))
  })
})

// @vitest-environment jsdom
//
// What the connection screens say when a request got no answer, or was refused:
// the outcome is "not known" (never "saved", "off" or "not connected"), and
// everything typed is still there.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/settings/integrations-hub',
}))

import { answerAsk } from '../../answer-ask.test-helper'
import ConnectionsSection from '@/components/customer-agent/ConnectionsSection'
import OrgWhatsAppNumbers from '../whatsapp/OrgWhatsAppNumbers'
import XeroLocationCard from '../XeroLocationCard'
import ZoomControls from '../zoom/Controls'
import AcDevicesIntegrationTab from './AcDevicesIntegrationTab'
import AdsIntegrationTab from './AdsIntegrationTab'
import GlofoxIntegrationTab from './GlofoxIntegrationTab'
import UnifiIntegrationTab from './UnifiIntegrationTab'

const LOC = { id: 'L1', name: 'Test Studio', organization_id: 'O1', settings: {} }
const DROPPED = new TypeError('Failed to fetch')
const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body })
/** Reads answer `read(url)`; every write gets `write` (an Error is a dropped connection). */
function serve(read, write = DROPPED) {
  global.fetch = vi.fn(async (url, init = {}) => {
    const a = (init.method || 'GET') === 'GET' ? read(String(url)) : write
    if (a instanceof Error) throw a
    return json(...a)
  })
}
const press = async (el) => { await act(async () => { fireEvent.click(el) }) }
const answer = async (yes) => { await act(async () => { answerAsk(yes) }) }
const type = (el, value) => fireEvent.change(el, { target: { value } })
const open = async (ui) => { await act(async () => { render(ui) }) }
const button = (name) => screen.getByRole('button', { name })
const shown = () => document.body.textContent

beforeEach(() => { window.alert = vi.fn() })
afterEach(() => { expect(window.alert).not.toHaveBeenCalled(); cleanup(); delete global.fetch })

describe('no answer to a save', () => {
  it('UniFi and Glofox keep the typed key and say it may not be saved', async () => {
    serve(() => [{ success: true }])
    await open(<UnifiIntegrationTab location={LOC} canEdit />)
    type(screen.getByLabelText('API Token'), 'typed-one')
    await press(button(/^Save/))
    expect(shown()).toContain('No answer came back, so this may not be saved.')
    expect(screen.getByLabelText('API Token').value).toBe('typed-one')
    cleanup()
    await open(<GlofoxIntegrationTab location={LOC} canEdit />)
    type(screen.getByLabelText('API Key'), 'typed-two')
    await press(button(/^Save/))
    expect(shown()).toContain('No answer came back, so this may not be saved.')
    expect(screen.getByLabelText('API Key').value).toBe('typed-two')
  })

  it('Meta Ads keeps the typed token', async () => {
    serve(() => [{ success: true, data: [], report_recipients: [], conversions: {} }])
    await open(<AdsIntegrationTab location={LOC} canEdit />)
    type(screen.getAllByLabelText('Access token')[0], 'typed-one')
    await press(screen.getAllByRole('button', { name: /^Save/ })[2])
    expect(shown()).toContain('No answer came back')
    expect(screen.getAllByLabelText('Access token')[0].value).toBe('typed-one')
  })
})

describe('Instagram', () => {
  const ROW = { id: 'c1', platform: 'instagram', is_active: true, display_name: '@test_studio', external_account_id: '178', has_access_token: true, agent_enabled: false }
  const read = () => [{ success: true, connections: [ROW], can_edit_agent: true }]

  it('a Disconnect that failed, or got no answer, says so and still shows it connected', async () => {
    serve(read, [{ success: false, error: 'Not allowed here' }, 403])
    await open(<ConnectionsSection locationId="L1" embedded />)
    await press(button(/Disconnect/))
    expect(shown()).toContain('Not allowed here')
    expect(screen.getByText('Connected')).toBeTruthy()
    cleanup()
    serve(read)
    await open(<ConnectionsSection locationId="L1" embedded />)
    await press(button(/Disconnect/))
    expect(shown()).toContain('not known whether Instagram was disconnected')
    expect(screen.getByText('Connected')).toBeTruthy()
  })
})

describe('Climate', () => {
  const UNIT = { id: 'd1', label: 'Main floor', provider: 'sensibo', device_group: 'Gym', enabled: true, default_mode: 'cool', default_temp_c: 21, default_fan: 'auto', session_minutes: 30, external_auto_off_minutes: null }
  it('the unit form stays open with what was typed when its save fails', async () => {
    for (const [write, words] of [[DROPPED, 'not known whether that change was saved'], [[{ success: false, error: 'That label is taken' }, 400], 'That label is taken']]) {
      serve(() => [{ success: true, devices: [UNIT] }], write)
      await open(<AcDevicesIntegrationTab location={{ ...LOC, has_sensibo_key: true }} canEdit canManage />)
      await press(button(/^Edit device/))
      type(screen.getByLabelText('Label'), 'Studio floor')
      await press(button(/^Save$/))
      expect(shown()).toContain(words)
      expect(screen.getByLabelText('Label').value).toBe('Studio floor')
      cleanup()
    }
  })
})

describe('Glofox plans', () => {
  const loc = { ...LOC, settings: { glofox: { branch_id: 'b1', has_api_key: true, api_key: '••••••••' } } }
  it('says when the membership list could not load, rather than showing an empty one', async () => {
    serve(() => DROPPED)
    await open(<GlofoxIntegrationTab location={loc} canEdit />)
    expect(shown()).toContain('Could not load the membership list just now')
  })
})

describe('Xero, Zoom and the organisation numbers', () => {
  it('Xero: a Disconnect with no answer is not known', async () => {
    serve(() => [{ success: true, accounts: [] }])
    await open(<XeroLocationCard location={LOC} connection={{ location_id: 'L1', tenant_id: 't-1', tenant_name: 'Test Company Ltd' }} />)
    await press(button(/Disconnect/))
    await answer(true)
    expect(shown()).toContain('not known whether Xero was disconnected')
  })

  it('Zoom: a run with no answer is not known', async () => {
    serve(() => [{ success: true }])
    await open(<ZoomControls canManage initialGuard={null} />)
    await press(button('Run now'))
    expect(shown()).toContain('not known whether this ran')
  })

  it('a new WhatsApp number keeps everything typed when its save is refused', async () => {
    serve(() => [{ success: true, numbers: [], data: { configured: false } }], [{ success: false, error: 'That number is already used by another studio' }, 409])
    await open(<OrgWhatsAppNumbers organizationId="O1" organizationName="Test Org" locations={[{ id: 'L1', name: 'Test Studio' }]} />)
    await press(button(/Add WhatsApp number/))
    type(screen.getByLabelText(/^Label/), 'New line')
    type(screen.getByLabelText(/^Phone Number ID/), '444')
    type(screen.getByLabelText(/^Access token/), 'typed-token')
    await press(button(/^Save$/))
    expect(shown()).toContain('That number is already used by another studio')
    expect(screen.getByLabelText(/^Label/).value).toBe('New line')
    expect(screen.getByLabelText(/^Access token/).value).toBe('typed-token')
  })
})

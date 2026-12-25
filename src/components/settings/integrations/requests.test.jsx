// @vitest-environment jsdom
//
// LOOK.7: what each connection screen sends when it opens, and when something
// on it is connected, tested, synced, switched, saved or removed. Written
// against the screens as they were before the redesign, so the new layout has
// to send exactly the same.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, act, within } from '@testing-library/react'

const nav = vi.hoisted(() => ({ refresh: null }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: nav.refresh, push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/settings/integrations-hub',
}))

import XeroLocationCard from '../XeroLocationCard'
import BcaSubmitSettings from '../BcaSubmitSettings'
import ZoomControls from '../zoom/Controls'
import MembershipSourceCard from '../MembershipSourceCard'
import ConnectionsSection from '@/components/customer-agent/ConnectionsSection'
import OrgWhatsAppNumbers from '../whatsapp/OrgWhatsAppNumbers'
import AcDevicesIntegrationTab from './AcDevicesIntegrationTab'
import AdsIntegrationTab from './AdsIntegrationTab'
import GlofoxIntegrationTab from './GlofoxIntegrationTab'
import PaymentsIntegrationTab from './PaymentsIntegrationTab'
import UnifiIntegrationTab from './UnifiIntegrationTab'
import WhatsAppIntegrationTab from './WhatsAppIntegrationTab'
import { DEFAULT_BCA_CONFIG } from '@/lib/bca'
import { LOCATION_SECRET_MASK } from '@/lib/location-secrets'

const LOC = { id: 'L1', name: 'Test Studio', organization_id: 'O1', settings: {} }
const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body })
const OK = { success: true }

let writes
let reads
/** answer(method, url, body) gives [body, status?]; an Error is a dropped connection. */
function serve(answer = () => [OK]) {
  writes = []; reads = []
  global.fetch = vi.fn(async (url, init = {}) => {
    const method = init.method || 'GET'
    const body = init.body ? JSON.parse(init.body) : null
    if (method === 'GET') reads.push(String(url)); else writes.push([method, String(url), body])
    const a = answer(method, String(url), body)
    if (a instanceof Error) throw a
    return json(...a)
  })
}
const press = async (el) => { await act(async () => { fireEvent.click(el) }) }
const btn = (name) => screen.getByRole('button', { name })
const type = (el, value) => fireEvent.change(el, { target: { value } })
const open = async (ui) => { let r; await act(async () => { r = render(ui) }); return r }

/** Presses, then answers the question that press asks (a pop-up or a dialog). */
async function pressAndAnswer(el, yes) {
  window.confirm = vi.fn(() => yes)
  await press(el)
  const dialog = screen.queryByRole('dialog')
  if (!dialog) { expect(window.confirm).toHaveBeenCalledTimes(1); return }
  const buttons = within(dialog).getAllByRole('button')
  await press(yes ? buttons.at(-1) : buttons.at(-2))
}
/** The control that goes with a label, however the two are tied together. */
function control(label, root = document.body) {
  const q = within(root)
  const tied = q.queryAllByLabelText(label).filter((e) => /^(INPUT|SELECT|TEXTAREA)$/.test(e.tagName))
  if (tied.length) return tied[0]
  let el = q.getAllByText(label)[0]
  while (el && !el.querySelector('input,select,textarea')) el = el.parentElement
  return el.querySelector('input,select,textarea')
}

beforeEach(() => { nav.refresh = vi.fn(); window.alert = vi.fn(); window.confirm = vi.fn(() => true) })
afterEach(() => { cleanup(); vi.restoreAllMocks(); delete global.fetch })

describe('Xero', () => {
  const CONN = {
    location_id: 'L1', tenant_id: 't-1', tenant_name: 'Test Company Ltd', car_sales_account_code: '200',
    accounts_last_synced_at: null, contacts_last_synced_at: null,
  }
  const ORGS = {
    success: true,
    data: {
      current_tenant_id: 't-1',
      available: [{ tenant_id: 't-1', tenant_name: 'Test Company Ltd' }, { tenant_id: 't-2', tenant_name: 'Other Company Ltd' }],
      unavailable: [{ tenant_id: 't-3', tenant_name: 'Third Company Ltd', claimed_by: 'Second Studio' }],
    },
  }
  const ACCOUNTS = {
    success: true,
    accounts: [
      { xero_account_id: 'a', code: '200', name: 'Sales', account_type: 'REVENUE' },
      { xero_account_id: 'b', code: '260', name: 'Car sales', account_type: 'SALES' },
      { xero_account_id: 'c', code: '400', name: 'Advertising', account_type: 'EXPENSE' },
    ],
  }
  const answer = (m, url) => {
    if (url.includes('select-tenant') && m === 'GET') return [ORGS]
    if (url.includes('/xero/accounts')) return [ACCOUNTS]
    return [{ success: true, syncedCount: 3, deletedCount: 1, pages: 1 }]
  }
  let realLocation
  beforeEach(() => {
    realLocation = window.location
    delete window.location
    window.location = { href: 'start', reload: vi.fn(), assign: vi.fn() }
  })
  afterEach(() => { window.location = realLocation })

  it('opening reads the accounts list once, and nothing at all when not connected', async () => {
    serve(answer)
    await open(<XeroLocationCard location={LOC} connection={CONN} />)
    expect(reads).toEqual(['/api/locations/L1/xero/accounts?type=ALL'])
    expect(writes).toEqual([])
    cleanup()
    serve(answer)
    await open(<XeroLocationCard location={LOC} connection={null} />)
    expect(reads).toEqual([])
  })

  it('Connect and Reconnect go to the same sign-in address, with the way back', async () => {
    const returnTo = '/settings/integrations-hub?manage=xero&location=L1'
    serve(answer)
    await open(<XeroLocationCard location={LOC} connection={null} returnTo={returnTo} />)
    await press(btn(/Connect Xero/))
    const to = `/api/xero/connect?location_id=L1&return_to=${encodeURIComponent(returnTo)}`
    expect(window.location.href).toBe(to)
    cleanup(); window.location.href = 'start'
    await open(<XeroLocationCard location={LOC} connection={CONN} returnTo={returnTo} />)
    await press(btn(/Reconnect/))
    expect(window.location.href).toBe(to)
    cleanup()
    await open(<XeroLocationCard location={LOC} connection={null} />)
    await press(btn(/Connect Xero/))
    expect(window.location.href).toBe('/api/xero/connect?location_id=L1')
    expect(writes).toEqual([])
  })

  it('Disconnect asks first', async () => {
    serve(answer)
    await open(<XeroLocationCard location={LOC} connection={CONN} />)
    await pressAndAnswer(btn(/Disconnect/), false)
    expect(writes).toEqual([])
    await pressAndAnswer(btn(/Disconnect/), true)
    expect(writes).toEqual([['POST', '/api/xero/disconnect', { location_id: 'L1' }]])
    expect(nav.refresh).toHaveBeenCalled()
  })

  it('each refresh sends its own sync, with no body', async () => {
    serve(answer)
    await open(<XeroLocationCard location={LOC} connection={CONN} />)
    const [accounts, contacts] = screen.getAllByRole('button', { name: /Refresh/ })
    await press(accounts)
    await press(contacts)
    expect(writes).toEqual([
      ['POST', '/api/locations/L1/xero/sync-accounts', null],
      ['POST', '/api/locations/L1/xero/sync-contacts', null],
    ])
    expect(document.body.textContent).toMatch(/Synced 3 accounts \(removed 1 stale\)/)
    expect(document.body.textContent).toMatch(/Synced 3 contacts, removed 1 stale/)
  })

  it('changing organisation: lists on request, never offers a taken one, and warns before it switches', async () => {
    serve(answer)
    await open(<XeroLocationCard location={LOC} connection={CONN} />)
    expect(reads).toHaveLength(1)
    await press(btn(/Change organisation/))
    expect(reads.at(-1)).toBe('/api/xero/select-tenant?location_id=L1')
    expect(screen.queryByRole('button', { name: /Third Company|Use “Test Company/ })).toBeNull()
    expect(document.body.textContent).toMatch(/already used by Second Studio/)
    await pressAndAnswer(btn(/Use “Other Company Ltd”/), false)
    expect(writes).toEqual([])
    await pressAndAnswer(btn(/Use “Other Company Ltd”/), true)
    expect(writes).toEqual([['POST', '/api/xero/select-tenant', { location_id: 'L1', tenant_id: 't-2' }]])
    expect(window.location.reload).toHaveBeenCalledTimes(1)
  })

  it('a refused switch shows why (another studio has that organisation) and does not reload', async () => {
    serve((m, url) => (m === 'POST' ? [{ success: false, error: 'That organisation is used by Second Studio' }, 409] : answer(m, url)))
    await open(<XeroLocationCard location={LOC} connection={CONN} />)
    await press(btn(/Change organisation/))
    await pressAndAnswer(btn(/Use “Other Company Ltd”/), true)
    expect(screen.getByText('That organisation is used by Second Studio')).toBeTruthy()
    expect(window.location.reload).not.toHaveBeenCalled()
  })

  it('the car sales account offers only sales accounts, and blank means the default', async () => {
    serve(answer)
    await open(<XeroLocationCard location={LOC} connection={CONN} />)
    const select = screen.getByRole('combobox')
    expect([...select.options].map((o) => o.value)).toEqual(['', '200', '260'])
    expect(select.value).toBe('200')
    type(select, '260')
    await press(btn(/^Save/))
    type(select, '')
    await press(btn(/^Save/))
    expect(writes).toEqual([
      ['POST', '/api/locations/L1/xero/car-sales-account', { account_code: '260' }],
      ['POST', '/api/locations/L1/xero/car-sales-account', { account_code: null }],
    ])
  })
})

describe('BCA', () => {
  const CONFIG = { ...DEFAULT_BCA_CONFIG, send_from: 'from@example.test', send_to: 'to@example.test', cc: '', documents: DEFAULT_BCA_CONFIG.documents.slice(0, 2) }
  const answer = (m, u, body) => [{ success: true, data: { config: body } }]

  it('opens without a request and saves the whole set', async () => {
    serve(answer)
    await open(<BcaSubmitSettings location={LOC} initialConfig={CONFIG} />)
    expect(global.fetch).not.toHaveBeenCalled()
    type(control('Send from'), 'new@example.test')
    await press(btn(/Add document slot/))
    await press(btn(/^Save/))
    expect(writes).toHaveLength(1)
    const [method, url, body] = writes[0]
    expect([method, url]).toEqual(['PUT', '/api/locations/L1/bca-config'])
    expect(body.send_from).toBe('new@example.test')
    expect(body.send_to).toBe('to@example.test')
    expect(body.subject_template).toBe(CONFIG.subject_template)
    expect(body.documents).toHaveLength(3)
    expect(body.documents[2].label).toBe('Document 3 (placeholder)')
  })

  it('removes a slot only on yes, and a bad address is never sent', async () => {
    serve(answer)
    await open(<BcaSubmitSettings location={LOC} initialConfig={CONFIG} />)
    await pressAndAnswer(screen.getAllByTitle('Remove this slot')[1], false)
    expect(screen.getAllByTitle('Reset to placeholder label')).toHaveLength(2)
    await pressAndAnswer(screen.getAllByTitle('Remove this slot')[1], true)
    expect(screen.getAllByTitle('Reset to placeholder label')).toHaveLength(1)
    type(control('Send to (BCA recipient)'), 'nope')
    await press(btn(/^Save/))
    expect(writes).toEqual([])
    expect(screen.getByText('Please fix the highlighted fields.')).toBeTruthy()
  })
})

describe('Zoom', () => {
  const GUARD = { tripped: true, sample: [], threshold: 5, attempted: 9 }
  const RUN = '/api/integrations/zoom-contacts/run'
  const answer = () => [{ success: true, data: { counts: {} } }]

  it('previews, runs with a limit of 200, and bypasses the guard only from its dialog', async () => {
    serve(answer)
    await open(<ZoomControls canManage initialGuard={GUARD} />)
    expect(global.fetch).not.toHaveBeenCalled()
    await press(btn('Preview'))
    await press(btn('Run now'))
    await press(btn('Override guard'))
    expect(writes).toHaveLength(2)
    await press(btn('Cancel'))
    await press(btn('Override guard'))
    await press(btn('Delete these numbers'))
    expect(writes).toEqual([
      ['POST', RUN, { dry: true }],
      ['POST', RUN, { dry: false, limit: 200 }],
      ['POST', RUN, { dry: false, force: true }],
    ])
  })

  it('a limit that is not a number is not sent; a viewer only gets Preview; no guard, no override', async () => {
    serve(answer)
    await open(<ZoomControls canManage initialGuard={null} />)
    expect(btn('Override guard').disabled).toBe(true)
    type(control('Limit'), '0')
    await press(btn('Run now'))
    expect(writes).toEqual([])
    cleanup()
    await open(<ZoomControls canManage={false} initialGuard={GUARD} />)
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Preview'])
  })
})

describe('Payments', () => {
  const STRIPE = { ...LOC, settings: { payments: { provider: 'revolut', stripe_connected_account_id: 'acct_test' } } }

  it('reads the Stripe status only when there is an account, and saves only the provider', async () => {
    serve()
    await open(<PaymentsIntegrationTab location={LOC} canEdit />)
    expect(global.fetch).not.toHaveBeenCalled()
    type(screen.getByRole('combobox'), 'stripe_connect')
    await press(btn(/^Save/))
    expect(writes).toEqual([['POST', '/api/locations/L1/stripe-connect/select', { provider: 'stripe_connect' }]])
    cleanup()
    serve()
    await open(<PaymentsIntegrationTab location={STRIPE} canEdit />)
    expect(reads).toEqual(['/api/locations/L1/stripe-connect/status'])
    type(screen.getByRole('combobox'), 'stripe_connect')
    await press(btn(/Refresh status/))
    expect(reads).toHaveLength(2)
    expect(writes).toEqual([])
  })

  it('Connect Stripe asks for a link and opens it in a new tab', async () => {
    window.open = vi.fn()
    serve(() => [{ success: true, data: { url: 'https://stripe.example.test/onboard' } }])
    await open(<PaymentsIntegrationTab location={LOC} canEdit />)
    type(screen.getByRole('combobox'), 'stripe_connect')
    await press(btn(/Connect Stripe/))
    expect(writes).toEqual([['POST', '/api/locations/L1/stripe-connect/connect', null]])
    expect(window.open).toHaveBeenCalledWith('https://stripe.example.test/onboard', '_blank', 'noopener')
  })

  it('someone who cannot edit gets no control and sends nothing', async () => {
    serve()
    await open(<PaymentsIntegrationTab location={LOC} canEdit={false} />)
    expect(screen.queryAllByRole('button')).toHaveLength(0)
    expect(screen.queryByRole('combobox')).toBeNull()
    expect(global.fetch).not.toHaveBeenCalled()
  })
})

describe('Meta Ads', () => {
  const DATA = {
    success: true,
    data: [{ provider: 'meta', external_account_id: 'act_1', is_active: true, has_access_token: true, access_token: LOCATION_SECRET_MASK }],
    report_recipients: ['a@example.test'],
    conversions: { dataset_id: '123', has_token: true },
  }
  const answer = (m) => (m === 'GET' ? [DATA] : [{ success: true, data: DATA.data[0], report_recipients: ['a@example.test', 'b@example.test'], conversions: DATA.conversions }])
  const URL = '/api/settings/ads'
  const save = (n) => screen.getAllByRole('button', { name: /^Save/ })[n]
  const activeSwitch = () => screen.queryAllByRole('switch')[0]
    || screen.getAllByText('Active')[0].parentElement.parentElement.querySelector('button')

  it('one read, and an untouched save sends no token', async () => {
    serve(answer)
    await open(<AdsIntegrationTab location={LOC} canEdit />)
    expect(reads).toEqual([`${URL}?locationId=L1`])
    await press(save(1))
    await press(save(2))
    expect(writes).toEqual([
      ['PUT', URL, { locationId: 'L1', conversions: { dataset_id: '123' } }],
      ['PUT', URL, { locationId: 'L1', provider: 'meta', external_account_id: 'act_1', is_active: true }],
    ])
  })

  it('each part saves only itself; a typed token is sent once; Test sends no token', async () => {
    serve(answer)
    await open(<AdsIntegrationTab location={LOC} canEdit />)
    type(screen.getByPlaceholderText(/owner@example.com/), 'a@example.test, b@example.test ,')
    await press(save(0))
    type(screen.getByLabelText('Dataset access token'), ' typed-one ')
    await press(save(1))
    type(screen.getAllByLabelText('Access token')[0], 'typed-two')
    await press(activeSwitch())
    await press(save(2))
    await press(screen.getAllByRole('button', { name: 'Test connection' })[0])
    expect(writes).toEqual([
      ['PUT', URL, { locationId: 'L1', report_recipients: ['a@example.test', 'b@example.test'] }],
      ['PUT', URL, { locationId: 'L1', conversions: { dataset_id: '123', capi_access_token: 'typed-one' } }],
      ['PUT', URL, { locationId: 'L1', provider: 'meta', external_account_id: 'act_1', is_active: false, access_token: 'typed-two' }],
      ['POST', `${URL}/test`, { locationId: 'L1', provider: 'meta' }],
    ])
    expect(screen.getAllByLabelText('Access token')[0].value).toBe('')
  })

  it('a refused save keeps what was typed', async () => {
    serve((m, u) => (m === 'GET' ? answer(m, u) : [{ success: false, error: 'Not allowed' }, 403]))
    await open(<AdsIntegrationTab location={LOC} canEdit />)
    type(screen.getAllByLabelText('Access token')[0], 'typed-two')
    await press(save(2))
    expect(screen.getByText('Not allowed')).toBeTruthy()
    expect(screen.getAllByLabelText('Access token')[0].value).toBe('typed-two')
  })
})

describe('Instagram', () => {
  const ROW = {
    id: 'c1', platform: 'instagram', is_active: true, display_name: '@test_studio', external_account_id: '178',
    has_access_token: true, access_token: '••••••••', app_secret: '••••••••', agent_enabled: false,
  }
  const answer = (m) => (m === 'GET' ? [{ success: true, connections: [ROW], can_edit_agent: true }] : [OK])

  it('an untouched update never sends a masked token back', async () => {
    serve(answer)
    await open(<ConnectionsSection locationId="L1" embedded />)
    expect(reads).toEqual(['/api/locations/L1/channels'])
    await press(btn(/Update Instagram/))
    expect(writes).toEqual([['PATCH', '/api/locations/L1/channels/c1', {
      platform: 'instagram', is_active: true, display_name: '@test_studio', external_account_id: '178', agent_enabled: false,
    }]])
  })

  it('a token typed over the mask is sent; Disconnect deletes that connection', async () => {
    serve(answer)
    await open(<ConnectionsSection locationId="L1" embedded />)
    type(control(/Instagram access token/), 'typed-token')
    await press(btn(/Update Instagram/))
    expect(writes[0][2].access_token).toBe('typed-token')
    expect(writes[0][2]).not.toHaveProperty('app_secret')
    writes.length = 0
    await press(btn(/Disconnect/))
    expect(writes).toEqual([['DELETE', '/api/locations/L1/channels/c1', null]])
  })
})

describe('UniFi, Glofox and the membership source', () => {
  it('UniFi: no read; the save has no token unless one is typed', async () => {
    serve(() => [{ success: true, data: {} }])
    await open(<UnifiIntegrationTab location={{ ...LOC, settings: { unifi: { api_url: 'https://door.example.test', api_token: LOCATION_SECRET_MASK } } }} canEdit />)
    expect(global.fetch).not.toHaveBeenCalled()
    await press(btn(/^Save/))
    expect(writes).toHaveLength(1)
    expect(writes[0].slice(0, 2)).toEqual(['PUT', '/api/locations/L1/integrations/unifi'])
    expect(writes[0][2]).not.toHaveProperty('api_token')
    expect(JSON.stringify(writes)).not.toContain(LOCATION_SECRET_MASK)
  })

  it('Glofox: reads its plans and coaches only with a branch and a key', async () => {
    serve(() => [{ success: true, memberships: [], trainers: [], data: [] }])
    await open(<GlofoxIntegrationTab location={LOC} canEdit />)
    expect(reads).toEqual([])
    cleanup()
    serve(() => [{ success: true, memberships: [], trainers: [], data: [] }])
    await open(<GlofoxIntegrationTab location={{ ...LOC, settings: { glofox: { branch_id: 'b1', api_key: LOCATION_SECRET_MASK } } }} canEdit />)
    expect(reads.map((u) => u.split('?')[0]).sort()).toEqual(['/api/locations/L1/glofox-memberships', '/api/locations/L1/glofox-trainers'])
    expect(writes).toEqual([])
  })

  it('the membership source opens without a request', async () => {
    serve()
    await open(<MembershipSourceCard location={{ ...LOC, membership_source: 'glofox' }} state={{ source: 'glofox', state: 'configured' }} canEdit />)
    expect(global.fetch).not.toHaveBeenCalled()
  })
})

describe('Climate', () => {
  const UNIT = {
    id: 'd1', label: 'Main floor', provider: 'sensibo', device_group: 'Gym', enabled: true, default_mode: 'cool',
    default_temp_c: 21, default_fan: 'auto', session_minutes: 30, external_auto_off_minutes: null,
  }
  const base = '/api/locations/L1/ac-devices'
  const answer = (m, url) => {
    if (url.includes('discover')) return [{ success: true, data: [{ id: 'pod1', room_name: 'Back room' }] }]
    return [{ success: true, devices: [UNIT], data: {} }]
  }
  const tab = <AcDevicesIntegrationTab location={{ ...LOC, has_sensibo_key: true }} canEdit canManage />

  it('an edit sends every field of that unit', async () => {
    serve(answer)
    await open(tab)
    expect(reads).toEqual([`${base}?include_disabled=1`])
    await press(btn(/^Edit device/))
    type(control('Label'), 'Studio floor')
    type(control(/External auto-off \(min\)/), '45')
    await press(btn(/^Save$/))
    expect(writes).toEqual([['PATCH', `${base}/d1`, {
      label: 'Studio floor', device_group: 'Gym', default_mode: 'cool', default_temp_c: 21, default_fan: 'auto',
      session_minutes: 30, external_auto_off_minutes: 45,
    }]])
    expect(reads).toHaveLength(2)
  })

  it('switching a unit off asks first', async () => {
    serve(answer)
    await open(tab)
    await pressAndAnswer(btn(/^Disable device/), false)
    expect(writes).toEqual([])
    await pressAndAnswer(btn(/^Disable device/), true)
    expect(writes).toEqual([['PATCH', `${base}/d1`, { enabled: false }]])
  })

  it('a unit is added under the name given, and not at all without one', async () => {
    serve(answer)
    await open(tab)
    await press(btn(/Add Sensibo/))
    expect(writes).toEqual([['POST', `${base}/discover`, { provider: 'sensibo' }]])
    writes.length = 0
    const addAs = async (name) => {
      window.prompt = vi.fn(() => name)
      await press(btn(/Back room/))
      const dialog = screen.queryByRole('dialog')
      if (!dialog) return expect(window.prompt).toHaveBeenCalledWith('CRM label for this device?', 'Back room')
      const input = within(dialog).getByLabelText('CRM label for this device?')
      expect(input.value).toBe('Back room')
      if (name === null) return press(within(dialog).getByRole('button', { name: 'Cancel' }))
      type(input, name)
      await press(within(dialog).getByRole('button', { name: /^Add/ }))
      if (screen.queryByRole('dialog')) await press(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))
    }
    await addAs(null)
    await addAs('  ')
    expect(writes).toEqual([])
    await addAs(' Back unit ')
    expect(writes).toEqual([['POST', base, { provider: 'sensibo', provider_device_id: 'pod1', label: 'Back unit' }]])
  })
})

describe('WhatsApp at a studio', () => {
  const SET = { id: 's1', name: 'Plans', cards: [{ image_url: 'https://img.example.test/1.png', title: 'One' }, { image_url: 'https://img.example.test/2.png', title: 'Two' }] }
  const loc = { ...LOC, settings: { conversational_automation: { enable_welcome: true, prompts: ['Hello', '', '', ''] }, wa_card_sets: [SET] } }
  const NUMBERS = [
    { id: 'n1', label: 'Main line', display_phone: '+353 1 000 0000', is_active: true, on: true, is_default: true },
    { id: 'n2', label: 'Second line', display_phone: '+353 1 000 0001', is_active: true, on: false, is_default: false },
  ]
  const answer = (m, url) => {
    if (url.endsWith('/whatsapp/numbers')) return [{ success: true, data: { numbers: NUMBERS } }]
    if (url.includes('studio-picker')) return [{ success: true, data: { listed: false, keywords: [], has_number: true } }]
    return [{ success: true, data: {} }]
  }
  const openTab = () => open(<WhatsAppIntegrationTab location={loc} canEdit canSwitch />)

  it('opening only reads', async () => {
    serve(answer)
    await openTab()
    expect(writes).toEqual([])
    expect([...reads].sort()).toEqual([
      '/api/locations/L1/whatsapp/blast-signoff',
      '/api/locations/L1/whatsapp/consent-copy',
      '/api/locations/L1/whatsapp/numbers',
      '/api/locations/L1/whatsapp/purpose-templates',
      '/api/whatsapp/studio-picker?location_id=L1',
      '/api/whatsapp/templates?location_id=L1',
    ])
  })

  it('switching a number: on at once, the last one off only on yes, the default as its own choice', async () => {
    serve(answer)
    await openTab()
    const url = '/api/locations/L1/whatsapp/numbers'
    await press(screen.getByLabelText('Switch on Second line at this studio'))
    expect(window.confirm).not.toHaveBeenCalled()
    expect(writes).toEqual([['PUT', url, { numberId: 'n2', on: true }]])
    writes.length = 0
    await pressAndAnswer(screen.getByLabelText('Switch on Main line at this studio'), false)
    expect(writes).toEqual([])
    await pressAndAnswer(screen.getByLabelText('Switch on Main line at this studio'), true)
    expect(writes).toEqual([['PUT', url, { numberId: 'n1', on: false }]])
    expect(screen.getByLabelText('Make Second line the default at this studio').disabled).toBe(true)
  })

  it('chat openers send the trimmed prompts that are not blank', async () => {
    serve(answer)
    await openTab()
    type(control(/Ice breaker 2/), ' What times? ')
    await press(btn(/Save chat openers/))
    expect(writes).toEqual([['POST', '/api/whatsapp/conversational-automation', { location_id: 'L1', enable_welcome: true, prompts: ['Hello', 'What times?'] }]])
  })

  it('a card set is changed and deleted by sending the whole list', async () => {
    serve(answer)
    await openTab()
    await press(screen.getByTitle('Edit this card set'))
    type(control(/Set name/), 'New plans')
    await press(btn(/Save card set/))
    expect(writes).toEqual([['PUT', '/api/whatsapp/card-sets', { location_id: 'L1', sets: [{ ...SET, name: 'New plans' }] }]])
    writes.length = 0
    await pressAndAnswer(screen.getByTitle('Delete this card set'), false)
    expect(writes).toEqual([])
    await pressAndAnswer(screen.getByTitle('Delete this card set'), true)
    expect(writes).toEqual([['PUT', '/api/whatsapp/card-sets', { location_id: 'L1', sets: [] }]])
  })
})

describe('WhatsApp numbers of the organisation', () => {
  const NUMBER = {
    id: 'n1', label: 'Main line', display_phone: '+353 1 000 0000', phone_number_id: '111', business_account_id: '222', app_id: '333',
    is_active: true, location_id: 'L1', source: 'cloud_api', access_token_redacted: '••••••••',
  }
  const base = '/api/organizations/O1/whatsapp/numbers'
  const answer = (m, url) => (url.endsWith('/numbers') && m === 'GET' ? [{ success: true, numbers: [NUMBER] }] : [{ success: true, data: { configured: false } }])
  const openTab = () => open(<OrgWhatsAppNumbers organizationId="O1" organizationName="Test Org" locations={[{ id: 'L1', name: 'Test Studio' }, { id: 'L2', name: 'Second Studio' }]} />)
  const SAME = { label: 'Main line', display_phone: '+353 1 000 0000', business_account_id: '222', app_id: '333', is_active: true, home_location_id: 'L1' }

  it('an untouched save sends no token; a typed one is trimmed and sent', async () => {
    serve(answer)
    await openTab()
    expect(writes).toEqual([])
    await press(btn(/Main line/))
    await press(btn(/^Save$/))
    expect(writes).toEqual([['PATCH', `${base}/n1`, SAME]])
    writes.length = 0
    type(control(/New access token/), ' typed-token ')
    await press(btn(/^Save$/))
    expect(writes).toEqual([['PATCH', `${base}/n1`, { ...SAME, access_token: 'typed-token' }]])
  })

  it('making a number inactive, and removing it, ask first', async () => {
    serve(answer)
    await openTab()
    await press(btn(/Main line/))
    await press(screen.getByLabelText(/^Active/))
    await pressAndAnswer(btn(/^Save$/), false)
    expect(writes).toEqual([])
    await pressAndAnswer(btn(/^Save$/), true)
    expect(writes).toEqual([['PATCH', `${base}/n1`, { ...SAME, is_active: false }]])
    writes.length = 0
    await pressAndAnswer(btn('Remove this number'), false)
    expect(writes).toEqual([])
    await pressAndAnswer(btn('Remove this number'), true)
    expect(writes).toEqual([['DELETE', `${base}/n1`, null]])
  })

  it('a new number leaves out the optional ids that are blank, and needs a home studio', async () => {
    serve(answer)
    await openTab()
    await press(btn(/Add WhatsApp number/))
    type(control('Label'), 'New line')
    type(control('Phone Number ID'), ' 444 ')
    type(control('Access token'), 'typed-token')
    expect(btn(/^Save$/).disabled).toBe(true)
    type(control('Home studio', screen.getByRole('heading', { name: 'Add WhatsApp number' }).parentElement), 'L2')
    await press(btn(/^Save$/))
    expect(writes).toEqual([['POST', base, { label: 'New line', phone_number_id: '444', access_token: 'typed-token', source: 'cloud_api', home_location_id: 'L2' }]])
  })
})

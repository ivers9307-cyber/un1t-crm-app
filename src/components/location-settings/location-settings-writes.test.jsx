// @vitest-environment jsdom
//
// LOOK.7: what each studio settings part sends, and how often. Written against
// the screens as they were before the redesign, so the new layout has to send
// exactly the same.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, act, within } from '@testing-library/react'

const refresh = vi.fn()
const push = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh, push, replace: vi.fn() }) }))
vi.mock('@/components/settings/GeofenceMapPicker', () => ({ default: () => null }))
vi.mock('@/components/AcDeviceAllowlistPicker', () => ({
  default: ({ value, onChange }) => <button type="button" onClick={() => onChange(['ac-1'])}>{`AC ${JSON.stringify(value)}`}</button>,
}))
const dbCalls = []
let dbResult = { data: { id: 'L1' }, error: null }
vi.mock('@/lib/supabase', () => ({
  createBrowserClient: () => ({
    from: (table) => ({
      update: (body) => {
        const answer = Promise.resolve().then(() => dbResult)
        return { eq: (col, id) => { dbCalls.push([table, body, col, id]); return Object.assign(answer, { select: () => ({ single: () => answer }) }) } }
      },
    }),
  }),
}))

import LocationForm from '@/components/LocationForm'
import LocationFeatures from '@/components/LocationFeatures'
import RolePermissions from '@/components/RolePermissions'
import CarDepositSettings from '@/components/CarDepositSettings'
import BrandingSettings from '@/components/BrandingSettings'
import OrgBrandingSettings from '@/components/OrgBrandingSettings'
import CommsFrequencyCapCard from '@/components/settings/CommsFrequencyCapCard'
import SendQuietHoursCard from '@/components/settings/SendQuietHoursCard'
import EmailCopyCard from '@/components/settings/EmailCopyCard'
import EmailSpamFilterCard from '@/components/settings/EmailSpamFilterCard'
import GeofenceAttendanceCard from '@/components/settings/GeofenceAttendanceCard'
import PayrollLieuCard from '@/components/settings/PayrollLieuCard'
import ProgrammeBoardRulesCard from '@/components/settings/ProgrammeBoardRulesCard'
import LeadSourcesCard from '@/components/settings/LeadSourcesCard'
import SignatureLinksCard from '@/components/settings/SignatureLinksCard'
import NotificationConfigCard from '@/components/settings/NotificationConfigCard'
import EmailMailboxesCard from '@/components/settings/EmailMailboxesCard'
import MailboxConnectionSection from '@/components/settings/MailboxConnectionSection'
import EmailDomainWizard from '@/components/settings/EmailDomainWizard'
import NudgeUpdateButton from '@/components/settings/NudgeUpdateButton'
import { hydratePermissions, WEB_PERMISSIONS } from '@shared/permissions'

const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body })
let calls
/** Answers reads and writes; every write is kept as [method, url, body]. */
function serve(answer) {
  calls = []
  global.fetch = vi.fn(async (url, init = {}) => {
    const method = init.method || 'GET'
    const body = init.body instanceof FormData ? Object.fromEntries(init.body) : init.body ? JSON.parse(init.body) : null
    if (method !== 'GET') calls.push([method, String(url), body])
    return answer(method, String(url), body)
  })
}
/** One stored answer for every read, and the same data back from a write. */
const store = (data) => serve(() => json({ success: true, data }))
const press = async (el) => { await act(async () => { fireEvent.click(el) }) }
const button = (name) => screen.getByRole('button', { name })
const byId = (id) => document.getElementById(id)
const type = (el, value) => fireEvent.change(el, { target: { value } })
const draw = async (el) => { await act(async () => { render(el) }) }
const box = (sel) => document.querySelector(sel)

beforeEach(() => { refresh.mockClear(); push.mockClear(); dbCalls.length = 0; dbResult = { data: { id: 'L1' }, error: null } })
afterEach(() => { cleanup(); vi.restoreAllMocks(); delete global.fetch })

describe('Studio details', () => {
  const STUDIO = {
    id: 'L1', name: 'Riverside', slug: 'an-older-slug', address: '1 Quay St', phone: '+353 1 555 0100', email: 'hello@example.test',
    timezone: 'Europe/Dublin', country: 'IE', active: true, organization_id: 'O1', monthly_contractor_budget_eur: 2500,
    invoices_inbound_slug: 'riverside', email_inbox_reply_to: 'old@example.test', features: { retired: false }, settings: { glofox: { has_api_key: true } },
  }
  const save = () => press(button(/^Update studio$/))

  it('opening saves nothing; saving with no edits sends the stored details and nothing else', async () => {
    await draw(<LocationForm location={STUDIO} organizations={[{ id: 'O1', name: 'Group' }]} showEmailTab />)
    expect(dbCalls).toEqual([])
    await save()
    const [[table, body, col, id]] = dbCalls
    expect([dbCalls.length, table, col, id]).toEqual([1, 'locations', 'id', 'L1'])
    const { updated_at, ...rest } = body
    expect(Date.parse(updated_at)).toBeGreaterThan(0)
    expect(rest).toEqual({
      name: 'Riverside', slug: 'riverside', address: '1 Quay St', phone: '+353 1 555 0100', email: 'hello@example.test', country: 'IE', active: true,
      monthly_contractor_budget_eur: 2500, invoices_inbound_slug: 'riverside',
    })
    expect(push).toHaveBeenCalledWith('/settings')
  })

  it('blank fields go back as null, a zero budget as zero, a closed studio as closed', async () => {
    await draw(<LocationForm location={{ ...STUDIO, address: null, phone: null, email: null, active: false, monthly_contractor_budget_eur: 0, invoices_inbound_slug: null }} />)
    await save()
    expect(dbCalls[0][1]).toMatchObject({ address: null, phone: null, email: null, active: false, monthly_contractor_budget_eur: 0, invoices_inbound_slug: null })
  })

  it('a refused save keeps what was typed', async () => {
    dbResult = { data: null, error: { message: 'Not allowed' }, status: 403 }
    await draw(<LocationForm location={STUDIO} />)
    type(screen.getByPlaceholderText('e.g. Dublin City'), 'Riverside North')
    await save()
    expect(screen.getByText('Not allowed')).toBeTruthy()
    expect(screen.getByPlaceholderText('e.g. Dublin City').value).toBe('Riverside North')
    expect(push).not.toHaveBeenCalled()
  })

  it('a new studio is created once, on the server', async () => {
    serve(() => json({ success: true, data: { id: 'L9' } }))
    await draw(<LocationForm organizations={[{ id: 'O1', name: 'Group' }]} />)
    type(screen.getByPlaceholderText('e.g. Dublin City'), 'Harbour')
    type(screen.getByLabelText(/^Timezone/), 'Europe/London')
    await press(button(/^Create studio$/))
    expect(calls).toEqual([['POST', '/api/locations', {
      name: 'Harbour', organization_id: 'O1', address: null, phone: null, email: null, timezone: 'Europe/London', country: 'IE', active: true,
      monthly_contractor_budget_eur: null, invoices_inbound_slug: null,
    }]])
  })
})

describe('Features', () => {
  it('one press sends the whole stored map, unknown keys included', async () => {
    serve(() => json({ success: true }))
    await draw(<LocationFeatures location={{ id: 'L1', features: { retired_key: 'x', contacts: false } }} />)
    expect(calls).toEqual([])
    const first = [...document.querySelectorAll('[aria-label$=" toggle"]')][0]
    await press(first)
    expect(calls).toHaveLength(1)
    const [method, url, body] = calls[0]
    expect([method, url, Object.keys(body)]).toEqual(['PUT', '/api/locations/L1/features', ['features']])
    expect(body.features).toMatchObject({ retired_key: 'x', contacts: false })
    expect(Object.keys(body.features)).toHaveLength(3)
  })
})

describe('Role permissions', () => {
  const slice = (role, extra = {}) => ({ template: {}, effective: { ...hydratePermissions(null, role), retired_key: true, ...extra }, ac_device_ids: ['ac-9'], variants: {} })
  const DATA = { ...Object.fromEntries(['owner', 'manager', 'head_coach', 'reception'].map((r) => [r, slice(r)])), staff: { ...slice('staff'), variants: { fte: slice('staff', { variant_key: 1 }) } } }
  const item = WEB_PERMISSIONS.find((p) => !p.locationGateOnly && p.group !== 'approvals')
  const flip = () => press(screen.queryAllByRole('switch', { name: item.label })[0]
    || screen.getAllByText(item.label)[0].parentElement.parentElement.querySelector('button'))
  const save = () => press(button(/^Save .* permissions$/))

  it('sends one role, one employment type, with every stored key it was given', async () => {
    store(DATA)
    await draw(<RolePermissions locationId="L1" />)
    expect(calls).toEqual([])
    expect(button(/^Save Staff permissions$/).disabled).toBe(true)
    await flip(); await flip(); await save()
    expect(calls).toEqual([['PUT', '/api/locations/L1/role-permissions', { role: 'staff', employment_type: 'all', permissions: DATA.staff.effective, ac_device_ids: ['ac-9'] }]])
  })

  it('edits to another role or employment type wait their turn', async () => {
    store(DATA)
    await draw(<RolePermissions locationId="L1" />)
    await flip()
    await press(button(/^Manager/)); await flip(); await save()
    await press(button(/^Staff/)); await press(button(/^FTE/)); await press(button(/^AC /)); await save()
    expect(calls.map(([, , b]) => [b.role, b.employment_type, b.permissions[item.key], b.ac_device_ids])).toEqual([
      ['manager', 'all', DATA.manager.effective[item.key] !== true, ['ac-9']],
      ['staff', 'fte', DATA.staff.variants.fte.effective[item.key], ['ac-1']],
    ])
    expect(calls[1][2].permissions).toEqual(DATA.staff.variants.fte.effective)
  })

  it('a refused save keeps the switches', async () => {
    serve((m) => (m === 'GET' ? json({ success: true, data: DATA }) : json({ success: false, error: 'Not yours' }, 403)))
    await draw(<RolePermissions locationId="L1" />)
    await flip(); await save()
    expect(screen.getByText('Not yours')).toBeTruthy()
    await save()
    expect(calls[1]).toEqual(calls[0])
  })
})

describe('Car deposit', () => {
  const STORED = { id: 'L1', car_deposit_default_amount: '750.50', car_deposit_terms: 'Kept terms', car_deposit_terms_version: 4 }
  const save = () => press(button(/^Save deposit settings$/))

  it('no edits sends back what is stored and does not raise the terms version', async () => {
    await draw(<CarDepositSettings location={STORED} />)
    expect(dbCalls).toEqual([])
    await save()
    expect(dbCalls).toEqual([['locations', { car_deposit_default_amount: 750.5, car_deposit_terms: 'Kept terms' }, 'id', 'L1']])
  })

  it('new wording raises the version by one', async () => {
    await draw(<CarDepositSettings location={STORED} />)
    type(box('textarea'), 'New terms ')
    await save()
    expect(dbCalls[0][1]).toEqual({ car_deposit_default_amount: 750.5, car_deposit_terms: 'New terms', car_deposit_terms_version: 5 })
  })
})

describe('Branding', () => {
  const user = { activeLocation: { id: 'L2' } }
  const STORED = { company_name: 'Riverside', logo_url: 'https://img.example.test/logo.png', favicon_url: 'https://img.example.test/icon.png', email_signature: { phone: '1' } }

  it('the name, and a removed logo, keep the other two', async () => {
    store(STORED)
    await draw(<BrandingSettings user={user} locationId="L1" />)
    expect(calls).toEqual([])
    await press(button(/^Save( name)?$/))
    await press(screen.getAllByRole('button', { name: /Remove/ })[0])
    expect(calls).toEqual([
      ['PUT', '/api/settings/branding', { location_id: 'L1', company_name: 'Riverside', logo_url: STORED.logo_url, favicon_url: STORED.favicon_url }],
      ['PUT', '/api/settings/branding', { location_id: 'L1', company_name: 'Riverside', logo_url: null, favicon_url: STORED.favicon_url }],
    ])
  })

  it('an upload is sent to this studio, then saved beside the rest', async () => {
    serve((m, u) => json(u.endsWith('/upload') ? { success: true, url: 'https://img.example.test/new.png' } : { success: true, data: STORED }))
    await draw(<BrandingSettings user={user} locationId="L1" />)
    await act(async () => { fireEvent.change(document.querySelectorAll('input[type=file]')[1], { target: { files: [new File(['x'], 'i.png')] } }) })
    expect(calls[0].slice(0, 2)).toEqual(['POST', '/api/settings/branding/upload'])
    expect([calls[0][2].type, calls[0][2].location_id]).toEqual(['favicon', 'L1'])
    expect(calls[1]).toEqual(['PUT', '/api/settings/branding', { location_id: 'L1', company_name: 'Riverside', logo_url: STORED.logo_url, favicon_url: 'https://img.example.test/new.png' }])
  })

  it('the organisation part sends all six fields back', async () => {
    const data = { company_name: 'Group', short_name: 'Grp', legal_entity_name: 'Group Ltd', legal_trading_name: null, legal_address: '1 Quay St', privacy_contact_email: 'privacy@example.test' }
    store(data)
    await draw(<OrgBrandingSettings orgId="O1" orgName="Group" />)
    expect(calls).toEqual([])
    await press(button(/^Save/))
    expect(calls).toEqual([['PUT', '/api/settings/org-branding', { organization_id: 'O1', ...data }]])
  })
})

describe('Messages', () => {
  it('frequency cap', async () => {
    store({ enabled: false, min_hours_between: 36, can_edit: true })
    await draw(<CommsFrequencyCapCard locationId="L1" />)
    expect(button('Save').disabled).toBe(true)
    await press(screen.getByRole('switch', { name: 'Enable marketing frequency cap' }))
    type(byId('freq-cap-hours'), '48')
    await press(button('Save'))
    expect(calls).toEqual([['PUT', '/api/locations/L1/comms-frequency-cap', { enabled: true, min_hours_between: 48 }]])
  })

  it('quiet hours', async () => {
    store({ enabled: true, start_hour: 21, end_hour: 8, can_edit: true, timezone: 'Europe/Dublin' })
    await draw(<SendQuietHoursCard locationId="L1" />)
    expect(button('Save').disabled).toBe(true)
    type(byId('quiet-end'), '7')
    await press(button('Save'))
    expect(calls).toEqual([['PUT', '/api/locations/L1/send-quiet-hours', { enabled: true, start_hour: 21, end_hour: 7 }]])
  })

  it('email copy', async () => {
    store({ view_in_browser_label: 'Open it', hosted_copy_note: 'A note', default_view_in_browser_label: 'View', default_hosted_copy_note: 'Default', can_edit: true })
    await draw(<EmailCopyCard locationId="L1" />)
    expect(button('Save').disabled).toBe(true)
    await press(button(/^Reset to default$/))
    expect(calls).toEqual([])
    type(byId('hosted-copy-note'), 'Mine')
    await press(button('Save'))
    expect(calls).toEqual([['PUT', '/api/locations/L1/email-copy', { view_in_browser_label: 'View', hosted_copy_note: 'Mine' }]])
  })

  it('spam filter', async () => {
    store({ enabled: true, threshold: 5, default_threshold: 5, can_edit: true })
    await draw(<EmailSpamFilterCard locationId="L1" />)
    expect(button('Save').disabled).toBe(true)
    type(byId('spam-threshold'), '3.5')
    await press(button('Save'))
    expect(calls).toEqual([['PUT', '/api/locations/L1/email-spam-filter', { enabled: true, threshold: 3.5 }]])
  })

  it('email signature: an empty row is dropped, nothing at all clears it', async () => {
    store({ email_signature: { phone: '01 555 0100', links: [{ label: 'Book', url: 'https://example.test/book' }] } })
    await draw(<SignatureLinksCard locationId="L1" />)
    expect(calls).toEqual([])
    await press(button(/Add link/))
    await press(button(/^Save signature details$/))
    type(box('input'), '')
    await press(button('Remove link 1')); await press(button('Remove link 1'))
    await press(button(/^Save signature details$/))
    expect(calls).toEqual([
      ['PUT', '/api/settings/branding', { location_id: 'L1', email_signature: { phone: '01 555 0100', links: [{ label: 'Book', url: 'https://example.test/book' }] } }],
      ['PUT', '/api/settings/branding', { location_id: 'L1', email_signature: null }],
    ])
  })
})

describe('Attendance, pay and leads', () => {
  it('geofence', async () => {
    store({ enabled: true, latitude: 53.2905, longitude: -6.1988, radius_m: 150, gate_copy: 'Please allow', can_edit: true })
    await draw(<GeofenceAttendanceCard locationId="L1" />)
    expect(button('Save').disabled).toBe(true)
    type(byId('geo-att-radius'), '200')
    await press(button('Save'))
    expect(calls).toEqual([['PUT', '/api/locations/L1/geofence-attendance', { enabled: true, latitude: 53.2905, longitude: -6.1988, radius_m: 200, gate_copy: 'Please allow' }]])
  })

  it('Sunday multiplier: a number, or null for the default', async () => {
    store({ sunday_multiplier: 1.5, is_default: false, default_sunday_multiplier: 1.3333, min: 1, max: 3, can_edit: true })
    await draw(<PayrollLieuCard locationId="L1" />)
    type(box('input[type=number]'), '2'); await press(button('Save'))
    type(box('input[type=number]'), ''); await press(button('Save'))
    expect(calls).toEqual([['PUT', '/api/locations/L1/payroll', { sunday_multiplier: 2 }], ['PUT', '/api/locations/L1/payroll', { sunday_multiplier: null }]])
  })

  it('Programmes board', async () => {
    store({ has_board: true, can_edit: true, lead_sources: ['meta_a', 'meta_b'], glofox_plan_patterns: ['elites trial'] })
    await draw(<ProgrammeBoardRulesCard locationId="L1" />)
    type(screen.getByPlaceholderText('meta_50plus'), 'meta_a\nMETA_C')
    await press(button('Save'))
    expect(calls).toEqual([['PUT', '/api/locations/L1/pipeline-programmes', { lead_sources: ['meta_a', 'meta_c'], glofox_plan_patterns: ['elites trial'] }]])
  })

  it('lead sources', async () => {
    store({ studio_sources: ['partner'], sources: [{ value: 'web', origin: 'default' }], can_edit: true })
    await draw(<LeadSourcesCard locationId="L1" />)
    type(screen.getByPlaceholderText('clubhouse_partner'), 'partner\nfair')
    await press(button('Save'))
    expect(calls).toEqual([['PUT', '/api/locations/L1/lead-sources', { sources: ['partner', 'fair'] }]])
  })
})

describe('Push notifications', () => {
  const effective = { categories: { tasks: { lead_times_minutes: [60, 1440] }, bookings: { lead_times_minutes: [60], notify_roles: ['owner'] } } }
  const stored = { categories: { bookings: { lead_times_minutes: [60], notify_roles: ['owner'] }, retired: { keep: true } } }

  it('saving one kind sends every other stored one back untouched', async () => {
    store({ effective, stored, can_edit: true })
    await draw(<NotificationConfigCard locationId="L1" />)
    expect(calls).toEqual([])
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
    await press(screen.getAllByRole('button', { name: /^Remove 1h/ })[0])
    await press(button('Save'))
    expect(calls).toEqual([['PUT', '/api/locations/L1/notification-config', { categories: { ...stored.categories, tasks: { lead_times_minutes: [1440] } } }]])
  })
})

describe('Email accounts', () => {
  const BOX = { id: 'M1', address: 'sales@example.test', label: 'Sales', is_default: false, active: true, ingress: 'inbound', access: [
    { profile_id: 'P1', full_name: 'Morgan Vale', role: 'staff', access: 'granted' }, { profile_id: 'P2', full_name: 'Rory Finch', role: 'staff', access: 'none' }, { profile_id: 'P3', full_name: 'Ash Reed', role: 'owner', access: 'implicit' },
  ] }
  const STORAGE = { quota_bytes: 5e9, mailboxes: [{ mailbox_id: 'M1', label: 'Sales', address: BOX.address, bytes_used: 10, quota_bytes: 5e9, percent: 1, level: 'ok' }], unfiled: null }
  const open = async () => {
    serve((m, u) => json({ success: true, data: u.endsWith('/storage') ? (m === 'GET' ? STORAGE : { pruned: 0, bytes_freed: 0, remaining: 0 }) : { mailboxes: [BOX] } }))
    await draw(<EmailMailboxesCard locationId="L1" />)
  }
  const at = '/api/locations/L1/email/mailboxes'

  it('every change is its own request', async () => {
    await open()
    expect(calls).toEqual([])
    await press(button('Rename')); type(screen.getByLabelText(`Label for ${BOX.address}`), 'Desk'); await press(button('Save'))
    await press(button('Make default'))
    await press(button('Deactivate'))
    await press(button(/^Who can work this inbox/))
    await press(button(/^Revoke/)); await press(button(/^Grant/))
    await press(button('Recalculate'))
    type(byId('mailbox-address'), 'new@example.test'); type(byId('mailbox-label'), 'New')
    await press(button('Add account'))
    expect(calls).toEqual([
      ['PATCH', `${at}/M1`, { label: 'Desk' }],
      ['PATCH', `${at}/M1`, { is_default: true }],
      ['PATCH', `${at}/M1`, { active: false }],
      ['PUT', `${at}/M1/access`, { profile_id: 'P1', granted: false }],
      ['PUT', `${at}/M1/access`, { profile_id: 'P2', granted: true }],
      ['POST', '/api/locations/L1/email/storage', { action: 'recalculate' }],
      ['POST', at, { address: 'new@example.test', label: 'New', is_default: false }],
    ])
  })

  it('freeing space asks first: no sends nothing, yes sends it once', async () => {
    await open()
    window.confirm = vi.fn(() => false)
    await press(button('Free up space'))
    let ask = screen.queryByRole('dialog')
    if (ask) await press(within(ask).getAllByRole('button').at(-2))
    expect(calls).toEqual([])
    window.confirm = vi.fn(() => true)
    await press(button('Free up space'))
    ask = screen.queryByRole('dialog')
    if (ask) await press(within(ask).getAllByRole('button').at(-1))
    expect(calls).toEqual([['POST', '/api/locations/L1/email/storage', { action: 'prune', mailbox_id: 'M1', older_than_days: 365 }]])
  })

  it('a connected mailbox saved with no edits sends its own settings and a blank password', async () => {
    const connection = { provider: 'custom', username: 'sales', imap_host: 'imap.example.test', imap_port: 143, imap_secure: false, smtp_host: 'smtp.example.test', smtp_port: 587, smtp_secure: false, sent_folder: 'Sent' }
    store({ ingress: 'imap', connection, folders: [], oauth_providers: [] })
    await draw(<MailboxConnectionSection locationId="L1" mailbox={{ ...BOX, ingress: 'imap' }} />)
    expect(global.fetch).not.toHaveBeenCalled()
    await press(button(/^Mailbox connection/))
    await press(button('Change settings or password'))
    await press(button('Check and save'))
    expect(calls).toEqual([['PUT', `${at}/M1/connection`, { ...connection, password: '' }]])
  })
})

describe('Sending domain and update nudge', () => {
  it('creates, then checks, for the organisation named', async () => {
    const state = { account_configured: true, addon_active: true, status: 'not_configured', records: [] }
    serve(() => json({ success: true, data: { ...state, status: 'pending', sending_domain: 'mail.example.test' } }))
    await draw(<EmailDomainWizard initialState={state} organizationId="O1" />)
    type(screen.getByPlaceholderText('mail.yourgym.com'), ' mail.example.test ')
    await press(button('Create sending domain'))
    await press(button('Verify'))
    expect(calls).toEqual([
      ['POST', '/api/settings/email-domain', { organization_id: 'O1', domain: 'mail.example.test', from_local: 'hello' }],
      ['POST', '/api/settings/email-domain/verify', { organization_id: 'O1' }],
    ])
  })

  it('sends the people named, and the words only when they were changed', async () => {
    serve(() => json({ success: true, data: { sent: 1 } }))
    await draw(<NudgeUpdateButton recipients={[{ id: 'P1', name: 'Morgan Vale', version: '2.0.0' }]} />)
    const send = async (words) => {
      await press(button(/^Nudge to update/))
      if (words) type(byId('nudge-message'), words)
      await press(button('Send'))
    }
    await send(); await send('Please update today')
    expect(calls).toEqual([
      ['POST', '/api/staff-devices/nudge', { profile_ids: ['P1'] }],
      ['POST', '/api/staff-devices/nudge', { profile_ids: ['P1'], message: 'Please update today' }],
    ])
  })
})

describe('What could not be read cannot be saved over', () => {
  const PARTS = {
    RolePermissions, OrgBrandingSettings, CommsFrequencyCapCard, SendQuietHoursCard, EmailCopyCard, EmailSpamFilterCard, GeofenceAttendanceCard,
    PayrollLieuCard, ProgrammeBoardRulesCard, LeadSourcesCard, SignatureLinksCard, NotificationConfigCard, BrandingSettings,
  }
  const bad = { 'a refusal': async () => json({ success: false, error: 'Read refused' }, 500), 'no answer': async () => { throw new TypeError('Failed to fetch') } }
  for (const [name, Part] of Object.entries(PARTS)) {
    for (const [how, answer] of Object.entries(bad)) {
      it(`${name}: ${how} shows the reason and Try again, with nothing to fill in or save`, async () => {
        serve(answer)
        await draw(<Part locationId="L1" orgId="O1" user={{ activeLocation: { id: 'L1' } }} />)
        expect(document.body.textContent).toMatch(/Could not load/)
        if (how === 'a refusal') expect(document.body.textContent).toMatch(/Read refused/)
        expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Try again'])
        expect(document.querySelector('input, textarea, select')).toBeNull()
        expect(calls).toEqual([])
      })
    }
  }

  it('Try again brings the part back', async () => {
    let up = false
    serve(() => (up ? json({ success: true, data: { company_name: 'Riverside', logo_url: null, favicon_url: null } }) : json({ success: false }, 500)))
    await draw(<BrandingSettings user={{ activeLocation: { id: 'L1' } }} locationId="L1" />)
    up = true
    await press(button('Try again'))
    expect(byId('branding-name').value).toBe('Riverside')
  })

  it('one notification setting is not saved when the others cannot be read first', async () => {
    const slice = { lead_times_minutes: [60, 1440], notify_roles: ['owner'] }
    let reads = 0
    serve(() => (reads++ ? json({ success: false }, 500) : json({ success: true, data: { can_edit: true, stored: null, effective: { categories: { tasks: slice, bookings: slice } } } })))
    await draw(<NotificationConfigCard locationId="L1" />)
    await press(screen.getAllByRole('button', { name: /^Remove 1h/ })[0])
    await press(button('Save'))
    expect(calls).toEqual([])
    expect(screen.getByRole('alert').textContent).toMatch(/^Not saved: the other notification settings/)
    expect(button('Save').disabled).toBe(false)
  })

  it('a new studio cannot be added without the organisations; an old one says its name is missing', async () => {
    await draw(<LocationForm organizationsLoadFailed />)
    expect(button('Create studio').disabled).toBe(true)
    expect(screen.getByRole('alert').textContent).toMatch(/Could not load the organisations/)
    cleanup()
    await draw(<LocationForm location={{ id: 'L1', name: 'Riverside' }} organizationsLoadFailed />)
    expect(button('Update studio').disabled).toBe(false)
    expect(screen.getByRole('alert').textContent).toMatch(/Could not load the name/)
  })
})

describe('An answer that never came', () => {
  const lost = (data) => serve(async (method) => { if (method === 'GET') return json({ success: true, data }); throw new TypeError('Failed to fetch') })

  it('a studio edit says so and keeps what was typed', async () => {
    dbResult = { data: null, error: { message: 'TypeError: Failed to fetch' }, status: 0 }
    await draw(<LocationForm location={{ id: 'L1', name: 'Riverside' }} />)
    type(byId('studio-name'), 'Riverside North')
    await press(button('Update studio'))
    expect(screen.getByRole('alert').textContent).toMatch(/^No answer came back/)
    expect(byId('studio-name').value).toBe('Riverside North')
    expect(button('Update studio').disabled).toBe(false)
  })

  it('a new studio may already exist', async () => {
    lost()
    await draw(<LocationForm organizations={[{ id: 'O1', name: 'Group' }]} />)
    type(byId('studio-name'), 'Harbour')
    type(screen.getByLabelText(/^Timezone/), 'Europe/London')
    await press(button('Create studio'))
    expect(screen.getByRole('alert').textContent).toMatch(/may or may not have been created/)
    expect(push).not.toHaveBeenCalled()
  })

  it('a feature switch goes back and says to look again', async () => {
    lost()
    await draw(<LocationFeatures location={{ id: 'L1', features: {} }} />)
    const first = document.querySelector('[role="switch"]')
    await press(first)
    expect(first.getAttribute('aria-checked')).toBe('true')
    expect(screen.getByRole('alert').textContent).toMatch(/^No answer came back/)
  })

  it('an uploaded logo that was not saved is not shown as saved', async () => {
    serve(async (method) => {
      if (method === 'GET') return json({ success: true, data: { company_name: 'Riverside', logo_url: null, favicon_url: null } })
      if (method === 'POST') return json({ success: true, url: 'https://img.example.test/new.png' })
      return json({ success: false, error: 'Not allowed' }, 403)
    })
    await draw(<BrandingSettings user={{ activeLocation: { id: 'L1' } }} locationId="L1" />)
    await act(async () => { fireEvent.change(screen.getByLabelText('Choose a logo'), { target: { files: [new File(['x'], 'logo.png', { type: 'image/png' })] } }) })
    expect(calls.map(([m]) => m)).toEqual(['POST', 'PUT'])
    expect(screen.getByRole('alert').textContent).toBe('Not allowed')
    expect(document.querySelector('img')).toBeNull()
  })

  it('role permissions that were saved but could not be read back say exactly that', async () => {
    const slice = (role) => ({ template: {}, effective: hydratePermissions(null, role), ac_device_ids: null, variants: {} })
    const data = Object.fromEntries(['owner', 'manager', 'head_coach', 'reception', 'staff'].map((r) => [r, slice(r)]))
    let reads = 0
    serve((m) => (m === 'PUT' || !reads++ ? json({ success: true, data }) : json({ success: false, error: 'Down' }, 500)))
    await draw(<RolePermissions locationId="L1" />)
    await press(screen.getAllByRole('switch')[0])
    await press(button(/^Save Staff permissions$/))
    expect(screen.getByRole('alert').textContent).toMatch(/^Saved, but the permissions could not be read back/)
  })
})

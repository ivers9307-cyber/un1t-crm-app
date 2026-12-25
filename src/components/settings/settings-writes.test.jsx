// @vitest-environment jsdom
//
// LOOK.7: what each simple settings screen sends, and how often. Written
// against the screens as they were before the redesign, so the new layout has
// to send exactly the same.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, act, within } from '@testing-library/react'

const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh, push: vi.fn(), replace: vi.fn() }) }))

import HolidayManager from '@/components/HolidayManager'
import ClassCategoriesManager from '@/components/ClassCategoriesManager'
import IntegrationsAdmin from '@/components/IntegrationsAdmin'
import AuditLogTable from '@/components/AuditLogTable'
import ShiftTemplateManager from '@/components/ShiftTemplateManager'
import ApiKeysSettings from './ApiKeysSettings'
import CorpPromosCard from './CorpPromosCard'
import OffersEditorCard from './OffersEditorCard'
import StatusPageSettingsForm from './StatusPageSettingsForm'
import ScoringClient from '@/app/settings/scoring/ScoringClient'

const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body })
let calls
/** Answers reads and writes; every write is kept as [method, url, body]. */
function serve(answer) {
  calls = []
  global.fetch = vi.fn(async (url, init = {}) => {
    const method = init.method || 'GET'
    const body = init.body ? JSON.parse(init.body) : null
    if (method !== 'GET') calls.push([method, String(url), body])
    return answer(method, String(url), body)
  })
}
const reads = () => global.fetch.mock.calls.filter(([, o]) => !o?.method).map(([u]) => String(u))
const press = async (el) => { await act(async () => { fireEvent.click(el) }) }
const button = (name) => screen.getByRole('button', { name })
const type = (el, value) => fireEvent.change(el, { target: { value } })
/** Presses, then answers the question that press asks. */
async function pressAndAnswer(el, yes) {
  await press(el)
  const buttons = within(screen.getByRole('dialog')).getAllByRole('button')
  await press(yes ? buttons.at(-1) : buttons.at(-2))
}

beforeEach(() => { refresh.mockClear() })
afterEach(() => { cleanup(); vi.restoreAllMocks(); delete global.fetch })

describe('Bank holidays', () => {
  const ROWS = [
    { date: '2027-01-01', name: "New Year's Day", source: 'national' },
    { id: 'h1', date: '2027-05-15', name: 'Away day', source: 'custom' },
  ]
  const fill = (container, date, name) => {
    type(container.querySelector('input[type=date]'), date)
    type(container.querySelector('input[type=text]'), name)
  }

  it('adds one, trimmed, and clears the form', async () => {
    serve(() => json({ success: true, data: { id: 'h2', date: '2027-06-10', name: 'Closed', source: 'custom' } }))
    const { container } = render(<HolidayManager locationId="L1" initialHolidays={ROWS} />)
    fill(container, '2027-06-10', ' Closed ')
    await press(button(/^Add holiday$/i))
    expect(calls).toEqual([['POST', '/api/locations/L1/holidays', { date: '2027-06-10', name: 'Closed' }]])
    expect(container.querySelector('input[type=text]').value).toBe('')
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('a refused add keeps what was typed and says why', async () => {
    serve(() => json({ success: false, error: 'Not allowed' }, 403))
    const { container } = render(<HolidayManager locationId="L1" initialHolidays={ROWS} />)
    fill(container, '2027-06-10', 'Closed')
    await press(button(/^Add holiday$/i))
    expect(screen.getByText('Not allowed')).toBeTruthy()
    expect(container.querySelector('input[type=text]').value).toBe('Closed')
    expect(container.querySelector('input[type=date]').value).toBe('2027-06-10')
  })

  it('sends nothing without a date and a name', async () => {
    serve(() => json({ success: true }))
    render(<HolidayManager locationId="L1" initialHolidays={ROWS} />)
    await press(button(/^Add holiday$/i))
    expect(calls).toEqual([])
    expect(screen.getByText('Date and name are required')).toBeTruthy()
  })

  it('removes a custom one only on yes, and never a public holiday', async () => {
    serve(() => json({ success: true }))
    render(<HolidayManager locationId="L1" initialHolidays={ROWS} />)
    const bins = screen.getAllByTitle('Remove custom holiday')
    expect(bins).toHaveLength(1)
    await pressAndAnswer(bins[0], false)
    expect(calls).toEqual([])
    await pressAndAnswer(screen.getByTitle('Remove custom holiday'), true)
    expect(calls).toEqual([['DELETE', '/api/locations/L1/holidays/h1', null]])
    expect(screen.queryByText('Away day')).toBeNull()
  })
})

describe('Class categories', () => {
  const ROWS = [{ class_name: 'Engine', category: 'cardio' }, { class_name: 'Lift', category: null }]
  const pick = (row, name) => within(screen.getByText(row).closest('li')).getByRole('button', { name })

  it('saves every row once: a pick, and a second press clears', async () => {
    serve(() => json({ success: true }))
    render(<ClassCategoriesManager locationId="L1" initialSeen={ROWS} />)
    await press(pick('Lift', /strength/i))
    await press(pick('Engine', /cardio/i))
    expect(calls).toEqual([])
    await press(button('Save categories'))
    expect(calls).toEqual([['PUT', '/api/settings/class-categories', {
      location_id: 'L1', entries: [{ class_name: 'Engine', category: null }, { class_name: 'Lift', category: 'strength' }],
    }]])
    expect(screen.getByText('Saved')).toBeTruthy()
  })

  it('a failed save says so and keeps the picks', async () => {
    serve(() => json({ success: false, error: 'Database is unavailable' }, 500))
    render(<ClassCategoriesManager locationId="L1" initialSeen={ROWS} />)
    await press(pick('Lift', /strength/i))
    await press(button('Save categories'))
    expect(screen.getByText('Database is unavailable')).toBeTruthy()
    await press(button('Save categories'))
    expect(calls[1][2].entries[1]).toEqual({ class_name: 'Lift', category: 'strength' })
  })
})

describe('Scoring', () => {
  const SCORING = { zone_points: { 1: 1, 2: 2, 3: 3, 4: 4, 5: 5 }, participation_points: 50, tier_window_months: null }
  const good = { success: true, scoring: SCORING, defaults: { zone_points: SCORING.zone_points, participation_points: 50 }, location: { id: 'L1', name: 'Riverside' } }

  it('opening saves nothing; Save sends every figure as a number', async () => {
    serve((method, url, body) => json(method === 'GET' ? good : { success: true, scoring: body }))
    const { container } = render(<ScoringClient />)
    await screen.findByRole('button', { name: 'Save' })
    expect(calls).toEqual([])
    const [z1, , , , , participation] = container.querySelectorAll('input[type=number]')
    type(z1, '2')
    type(participation, '')
    type(container.querySelector('select'), '12')
    await press(button('Save'))
    expect(calls).toEqual([['PUT', '/api/settings/scoring', {
      zone_points: { 1: 2, 2: 2, 3: 3, 4: 4, 5: 5 }, participation_points: 0, tier_window_months: 12,
    }]])
  })

  it('a failed save keeps the figures typed', async () => {
    serve((method) => (method === 'GET' ? json(good) : json({ success: false, error: 'Not saved' }, 500)))
    const { container } = render(<ScoringClient />)
    await screen.findByRole('button', { name: 'Save' })
    type(container.querySelector('input[type=number]'), '9')
    await press(button('Save'))
    expect(screen.getByText('Not saved')).toBeTruthy()
    expect(container.querySelector('input[type=number]').value).toBe('9')
  })
})

describe('Status page', () => {
  const good = { success: true, overrides: { brand: 'Riverside' }, defaults: { brand: 'Studio' }, publicPath: 'riverside' }

  it('Save sends the whole copy; Reset to defaults sends it blank', async () => {
    serve((method, url, body) => json(method === 'GET' ? good : { success: true, overrides: body }))
    render(<StatusPageSettingsForm />)
    await screen.findByRole('button', { name: 'Save' })
    expect(calls).toEqual([])
    type(screen.getByPlaceholderText('Studio'), 'Riverside Gym')
    await press(button('Save'))
    await press(button('Reset to defaults'))
    expect(calls.map(([m, u]) => `${m} ${u}`)).toEqual(['PUT /api/settings/status-page', 'PUT /api/settings/status-page'])
    expect(calls[0][2].brand).toBe('Riverside Gym')
    expect(Object.keys(calls[0][2]).sort()).toEqual(['brand', 'services', 'verdict'])
    expect(calls[1][2].brand).toBe('')
    expect(calls[1][2].verdict.down).toEqual({ tag: '', headline: '', subline: '' })
  })
})

describe('API keys', () => {
  const KEYS = [
    { id: 'k1', name: 'Website', key_prefix: 'unitk_aa', created_at: '2026-09-02T10:00:00Z', last_used_at: null, revoked_at: null },
    { id: 'k2', name: 'Old one', key_prefix: 'unitk_bb', created_at: '2026-05-02T10:00:00Z', last_used_at: null, revoked_at: '2026-08-01T10:00:00Z' },
  ]
  // Built here so no key-shaped text sits in the repository.
  const SECRET = ['made', 'up', 'value'].join('-')

  it('creates once and shows the key in that answer only', async () => {
    const spies = ['log', 'info', 'warn', 'error'].map((m) => vi.spyOn(console, m))
    serve(() => json({ success: true, key: { id: 'k3', name: 'Zap', key_prefix: 'unitk_cc', created_at: '2026-12-01T10:00:00Z' }, secret: SECRET }))
    const { unmount } = render(<ApiKeysSettings initialKeys={KEYS} />)
    expect(button('Create key').disabled).toBe(true)
    type(screen.getByLabelText(/^Name/), ' Zap ')
    await press(button('Create key'))
    expect(calls).toEqual([['POST', '/api/settings/api-keys', { name: 'Zap' }]])
    expect(document.body.textContent.split(SECRET)).toHaveLength(2)
    expect(spies.some((s) => s.mock.calls.flat().some((a) => String(a).includes(SECRET)))).toBe(false)
    unmount()
    render(<ApiKeysSettings initialKeys={KEYS} />)
    expect(document.body.textContent.includes(SECRET)).toBe(false)
  })

  it('Copy takes the key itself', async () => {
    const writeText = vi.fn()
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    serve(() => json({ success: true, key: { id: 'k3', name: 'Zap', key_prefix: 'unitk_cc', created_at: null }, secret: SECRET }))
    render(<ApiKeysSettings initialKeys={KEYS} />)
    type(screen.getByLabelText(/^Name/), 'Zap')
    await press(button('Create key'))
    await press(button('Copy'))
    expect(writeText.mock.calls.map(([v]) => v === SECRET)).toEqual([true])
    vi.unstubAllGlobals()
  })

  it('revokes only on yes, only a key still in use', async () => {
    serve(() => json({ success: true }))
    render(<ApiKeysSettings initialKeys={KEYS} />)
    expect(screen.getAllByTitle('Revoke key')).toHaveLength(1)
    await pressAndAnswer(screen.getByTitle('Revoke key'), false)
    expect(calls).toEqual([])
    await pressAndAnswer(screen.getByTitle('Revoke key'), true)
    expect(calls).toEqual([['DELETE', '/api/settings/api-keys/k1', null]])
    expect(screen.queryByTitle('Revoke key')).toBeNull()
  })
})

describe('Service credentials', () => {
  const ROW = { id: 's1', display_name: 'Strava', client_id: 'cid', client_secret: 'stored', redirect_uri: 'https://app.example.test/cb', scopes: ['read', 'write'], is_enabled: false, notes: 'n' }
  const fields = () => ({
    secret: document.querySelector('input[type=password]'),
    enabled: document.querySelector('input[type=checkbox]'),
  })

  it('never shows the stored secret, and leaves it out of a save that did not change it', async () => {
    serve((m, u, body) => json({ ok: true, integration: { ...ROW, ...body } }))
    render(<IntegrationsAdmin initial={[ROW]} />)
    expect(document.body.innerHTML.includes('stored')).toBe(false)
    await press(button(/Edit/))
    expect(fields().secret.value).toBe('')
    expect(document.body.innerHTML.includes('stored')).toBe(false)
    fireEvent.click(fields().enabled)
    await press(button(/^Save/))
    expect(calls).toEqual([['PATCH', '/api/admin/integrations/s1', {
      client_id: 'cid', redirect_uri: 'https://app.example.test/cb', scopes: ['read', 'write'], is_enabled: true, notes: 'n',
    }]])
  })

  it('sends a new secret when one is typed; a refusal keeps the form open', async () => {
    serve(() => json({ ok: false, error: 'Could not update the integration.' }, 500))
    render(<IntegrationsAdmin initial={[ROW]} />)
    await press(button(/Edit/))
    type(fields().secret, ' fresh ')
    await press(button(/^Save/))
    expect(calls[0][2].client_secret).toBe('fresh')
    expect(screen.getByText('Could not update the integration.')).toBeTruthy()
    expect(fields().secret.value).toBe(' fresh ')
  })
})

describe('Offers', () => {
  it('an edit sends the same figures back', async () => {
    const offer = {
      id: 'o1', name: 'Gift card', category: 'gift_card', price_cents: 5000, slug: 'gift', active: true, bonus_headline: 'More', description: 'd', fine_print: 'f',
      starts_at: '2026-12-01T09:00:00.000Z', ends_at: '2027-01-31T23:00:00.000Z', sort: 2, stock_limit: 40, un1t_product_id: null,
    }
    serve((m) => json({ success: true, data: m === 'GET' ? { offers: [offer], products: [], platform: null, can_edit: true } : {} }))
    render(<OffersEditorCard locationId="L1" />)
    await press(await screen.findByRole('button', { name: 'Edit Gift card' }))
    expect(calls).toEqual([])
    await press(button('Save'))
    expect(calls).toEqual([['PATCH', '/api/locations/L1/offers/o1', {
      name: 'Gift card', category: 'gift_card', bonus_headline: 'More', description: 'd', fine_print: 'f', price_cents: 5000, active: true,
      starts_at: '2026-12-01T09:00:00.000Z', ends_at: '2027-01-31T23:00:00.000Z', sort: 2, stock_limit: 40, un1t_product_id: null,
    }]])
  })
})

describe('Promos', () => {
  it('deletes only on yes', async () => {
    const promo = { id: 'p2', key: 'old', name: 'Old promo', platform: 'un1t_online', credits: 2, expiresInDays: 14, live: false, tag: 'old', leadSource: 'corp_promo', glofox: null }
    serve((m) => json({ success: true, data: m === 'GET' ? { promos: [promo], can_edit: true, platform: 'un1t_online', public_path: 'x' } : {} }))
    render(<CorpPromosCard locationId="L1" />)
    await screen.findByText('Old promo')
    await pressAndAnswer(button('Delete'), false)
    expect(calls).toEqual([])
    await pressAndAnswer(button('Delete'), true)
    expect(calls).toEqual([['DELETE', '/api/locations/L1/corp-promos/p2', null]])
    expect(screen.queryByText('Old promo')).toBeNull()
  })
})

describe('Audit log', () => {
  const ROW = { id: 'e1', category: 'auth', action: 'auth.sign_in', occurred_at: '2026-12-01T10:00:00Z', actor: { full_name: 'Morgan Vale' }, details: null }
  const answer = { success: true, data: [ROW], total: 120, facets: { actions: ['auth.sign_in'] } }

  it('reads one page of 50, filters only on Apply, and pages', async () => {
    serve(() => json(answer))
    render(<AuditLogTable staff={[{ id: 'u1', full_name: 'Morgan Vale' }]} locations={[{ id: 'L1', name: 'Riverside' }]} />)
    await screen.findByText(/^120 entries/)
    expect(reads()).toEqual(['/api/admin/audit-log?page=1&page_size=50'])
    type(screen.getByLabelText('Category'), 'auth')
    type(screen.getByLabelText('Action'), 'auth.sign_in')
    type(screen.getByLabelText('Actor'), 'u1')
    type(screen.getByLabelText('Affected user'), 'u1')
    type(screen.getByLabelText('Location'), 'L1')
    type(screen.getByLabelText('From'), '2026-12-01T10:00')
    expect(reads()).toHaveLength(1)
    await press(button('Apply'))
    expect(reads()).toHaveLength(2)
    expect(Object.fromEntries(new URL(reads()[1], 'http://x').searchParams)).toEqual({
      actor_id: 'u1', target_profile_id: 'u1', location_id: 'L1', category: 'auth', action: 'auth.sign_in',
      from: new Date('2026-12-01T10:00').toISOString(), page: '1', page_size: '50',
    })
    await press(button(/Next/))
    expect(new URL(reads()[2], 'http://x').searchParams.get('page')).toBe('2')
    expect(screen.getByText('Page 2 of 3')).toBeTruthy()
  })

  it('changing the category clears the action', async () => {
    serve(() => json(answer))
    render(<AuditLogTable staff={[]} locations={[]} />)
    await screen.findByText(/^120 entries/)
    type(screen.getByLabelText('Action'), 'auth.sign_in')
    type(screen.getByLabelText('Category'), 'business')
    expect(screen.getByLabelText('Action').value).toBe('')
  })
})

describe('Shift templates', () => {
  const user = { id: 'u1', role: 'manager', activeLocation: { id: 'L1', name: 'Riverside' } }
  const T = {
    id: 't1', name: 'Morning', start_time: '06:15:00', end_time: '10:45:00', color: '#8B5CF6', active: true, max_coaches: 4, min_coaches: 2,
    days_of_week: ['mon', 'wed'], role_label: 'Floor', display_order: 0, kind: 'class',
  }
  const open = async () => {
    serve((m) => json({ success: true, data: m === 'GET' ? [T] : { id: 't9' } }))
    await act(async () => { render(<ShiftTemplateManager user={user} />) })
  }

  it('opening an existing template and saving sends its own values back', async () => {
    await open()
    await press(button('Edit the Morning template'))
    expect(calls).toEqual([])
    await press(button(/^Save changes$/i))
    expect(calls).toEqual([['PUT', '/api/schedule/templates/t1', {
      name: 'Morning', start_time: '06:15', end_time: '10:45', color: '#8B5CF6', role_label: 'Floor', days_of_week: ['mon', 'wed'],
      max_coaches: 4, min_coaches: 2, kind: 'class', location_id: 'L1',
    }]])
  })

  it('a new one sends the starting values', async () => {
    await open()
    await press(button(/^New shift$/i))
    type(screen.getByPlaceholderText(/e\.g\. Morning/), 'Late')
    await press(button('Mon–Fri'))
    await press(button('Mon'))
    await press(button('Green'))
    await press(button(/^Create shift template$/i))
    expect(calls).toEqual([['POST', '/api/schedule/templates', {
      name: 'Late', start_time: '06:00', end_time: '14:00', color: '#10B981', role_label: null, days_of_week: ['tue', 'wed', 'thu', 'fri'],
      max_coaches: 15, min_coaches: 1, kind: 'class', location_id: 'L1',
    }]])
  })

  it('a refused save keeps the form and what was typed', async () => {
    await open()
    global.fetch = vi.fn(async () => json({ success: false, error: 'Not your location' }, 403))
    await press(button(/^New shift$/i))
    type(screen.getByPlaceholderText(/e\.g\. Morning/), 'Late')
    await press(button(/^Create shift template$/i))
    expect(screen.getByText('Not your location')).toBeTruthy()
    expect(screen.getByPlaceholderText(/e\.g\. Morning/).value).toBe('Late')
  })
})

// @vitest-environment jsdom
//
// What each control on /maintenance sends, and what it says when a list, a
// setting or a save fails.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup, screen, fireEvent, waitFor, within } from '@testing-library/react'
import MaintenanceView from './MaintenanceView.jsx'
import InspectionRunner from './InspectionRunner.jsx'

const TYPE = { id: 'type-1', name: 'Rower', interval_weeks: 4, enabled: true, items: [{ id: 'i1', label: 'Chain runs freely', order: 1 }] }
const ROWER = { id: 'eq-1', name: 'Rower 4', type_id: 'type-1', equipment_types: { id: 'type-1', name: 'Rower' }, zone: 'Cardio', status: 'in_service', last_inspected_on: '2026-11-01', next_due_on: '2026-12-01' }
const DRAFT = { id: 'insp-1', items: [{ id: 'b', label: 'Seat slides', order: 2 }, { id: 'a', label: 'Chain runs freely', order: 1 }], results: {} }

const ok = (data) => ({ ok: true, status: 200, json: async () => ({ success: true, data }) })
const fail = (error, extra) => ({ ok: false, status: 500, json: async () => ({ success: false, error, ...extra }) })
let answers
const sent = (method, url) => fetch.mock.calls.filter(([u, init]) => u === url && (init?.method || 'GET') === method).map(([, init]) => init)
const body = (init) => JSON.parse(init.body)

// The yes to a question, whether the page or the browser asks it.
const yes = async (name) => { const b = await screen.findByRole('button', { name }).catch(() => null); if (b) fireEvent.click(b) }

beforeEach(() => {
  vi.stubGlobal('confirm', () => true)
  answers = {
    'GET /api/equipment': ok([ROWER]),
    'GET /api/equipment/types': ok([TYPE]),
    'GET /api/equipment/types?includeDisabled=1': ok([TYPE]),
    'GET /api/equipment/settings': ok({ inspection_day_of_week: 3, enabled: true }),
    'GET /api/equipment/due': ok({ enabled: true, today: '2026-12-10', due: [ROWER], outOfService: [] }),
    'GET /api/equipment/inspections?limit=50&offset=0': ok({ rows: [], total: 0 }),
  }
  vi.stubGlobal('fetch', vi.fn(async (url, init) => {
    const a = answers[`${init?.method || 'GET'} ${url}`]
    if (a instanceof Error) throw a
    return a || ok(null)
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const openTab = async (name) => {
  render(<MaintenanceView canAdmin timeZone="Europe/Dublin" />)
  if (name) fireEvent.click(screen.getByRole('button', { name }))
}

describe('who sees what', () => {
  it('someone who only inspects gets the Due list and no setup', async () => {
    render(<MaintenanceView canAdmin={false} timeZone="Europe/Dublin" />)
    expect(await screen.findByRole('button', { name: /Inspect/ })).toBeTruthy()
    for (const name of ['Equipment', 'Types', 'Log', 'Add equipment']) expect(screen.queryByRole('button', { name })).toBeNull()
    expect(sent('GET', '/api/equipment')).toHaveLength(0)
  })
})

describe('equipment', () => {
  it('adds a piece of equipment', async () => {
    await openTab()
    await screen.findByText('Rower 4')
    fireEvent.click(screen.getByRole('button', { name: 'Add equipment' }))
    fireEvent.change(document.getElementById('equipment-name'), { target: { value: 'Bike 2' } })
    fireEvent.change(document.getElementById('equipment-zone'), { target: { value: ' Turf ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(sent('POST', '/api/equipment')).toHaveLength(1))
    expect(body(sent('POST', '/api/equipment')[0])).toEqual({ typeId: 'type-1', name: 'Bike 2', assetTag: null, serialNumber: null, manufacturer: null, zone: 'Turf', purchaseDate: null, notes: null, firstDueOn: null })
  })

  it('saves a change, with the status and no first due date, and keeps the words when refused', async () => {
    answers['PATCH /api/equipment/eq-1'] = fail('That name is taken')
    await openTab()
    fireEvent.click(await screen.findByText('Rower 4'))
    fireEvent.change(document.getElementById('equipment-name'), { target: { value: 'Rower 5' } })
    fireEvent.change(document.getElementById('equipment-status'), { target: { value: 'out_of_service' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('That name is taken')).toBeTruthy()
    expect(document.getElementById('equipment-name').value).toBe('Rower 5')
    const b = body(sent('PATCH', '/api/equipment/eq-1')[0])
    expect(b.status).toBe('out_of_service')
    expect('firstDueOn' in b).toBe(false)
  })
})

describe('retiring', () => {
  it('removes the equipment only after a yes', async () => {
    await openTab()
    fireEvent.click(await screen.findByText('Rower 4'))
    fireEvent.click(screen.getByRole('button', { name: /^Retire/ }))
    await yes('Retire it')
    await waitFor(() => expect(sent('DELETE', '/api/equipment/eq-1')).toHaveLength(1))
  })
})

describe('when a list cannot be read', () => {
  it.each([
    ['Equipment', 'GET /api/equipment'],
    ['Types', 'GET /api/equipment/types?includeDisabled=1'],
    ['Due', 'GET /api/equipment/due'],
    ['Log', 'GET /api/equipment/inspections?limit=50&offset=0'],
  ])('%s says so and offers another try', async (tab, key) => {
    answers[key] = fail('Database away')
    await openTab(tab)
    expect(await screen.findByText(/couldn.t load.*Database away/i)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()
  })
})

describe('types and settings', () => {
  it('sends both settings when one changes, and puts it back when refused', async () => {
    answers['PUT /api/equipment/settings'] = fail('Not allowed')
    await openTab('Types')
    await screen.findByText('Rower')
    await waitFor(() => expect(document.getElementById('inspection-day').value).toBe('3'))
    fireEvent.change(document.getElementById('inspection-day'), { target: { value: '5' } })
    expect(await screen.findByText('Not allowed')).toBeTruthy()
    expect(body(sent('PUT', '/api/equipment/settings')[0])).toEqual({ inspectionDayOfWeek: 5, enabled: true })
    expect(document.getElementById('inspection-day').value).toBe('3')
    fireEvent.click(document.getElementById('enabled'))
    await waitFor(() => expect(sent('PUT', '/api/equipment/settings')).toHaveLength(2))
    expect(body(sent('PUT', '/api/equipment/settings')[1])).toEqual({ inspectionDayOfWeek: 3, enabled: false })
  })

  it('saves a type with its own item ids kept, and disables with one press', async () => {
    await openTab('Types')
    fireEvent.click(await screen.findByText('Rower'))
    fireEvent.change(screen.getByDisplayValue('Chain runs freely'), { target: { value: 'Chain is oiled' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(sent('PATCH', '/api/equipment/types/type-1')).toHaveLength(1))
    expect(body(sent('PATCH', '/api/equipment/types/type-1')[0])).toEqual({ name: 'Rower', intervalWeeks: 4, items: [{ id: 'i1', label: 'Chain is oiled', order: 1 }] })
    fireEvent.click(await screen.findByText('Rower'))
    fireEvent.click(screen.getByRole('button', { name: 'Disable' }))
    await waitFor(() => expect(sent('DELETE', '/api/equipment/types/type-1')).toHaveLength(1))
  })
})

describe('an inspection', () => {
  const start = async () => {
    const onSubmitted = vi.fn()
    answers['POST /api/equipment/eq-1/inspection'] = ok(DRAFT)
    render(<InspectionRunner equipmentId="eq-1" equipmentName="Rower 4" onClose={() => {}} onSubmitted={onSubmitted} />)
    await screen.findByText('Seat slides')
    return onSubmitted
  }
  const row = (label) => within(screen.getByText(label).closest('li'))

  it('a pass is saved with one press; a fail needs a note first', async () => {
    answers['PATCH /api/equipment/inspections/insp-1'] = ok({ results: { a: { state: 'pass' } } })
    await start()
    fireEvent.click(row('Chain runs freely').getByRole('button', { name: /^Pass/ }))
    await waitFor(() => expect(sent('PATCH', '/api/equipment/inspections/insp-1')).toHaveLength(1))
    expect(body(sent('PATCH', '/api/equipment/inspections/insp-1')[0])).toEqual({ itemId: 'a', state: 'pass' })
    fireEvent.click(row('Seat slides').getByRole('button', { name: /^Fail/ }))
    expect(sent('PATCH', '/api/equipment/inspections/insp-1')).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Save fault' }).disabled).toBe(true)
    fireEvent.change(screen.getByPlaceholderText(/What's wrong/), { target: { value: ' Seat sticks ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save fault' }))
    await waitFor(() => expect(sent('PATCH', '/api/equipment/inspections/insp-1')).toHaveLength(2))
    expect(body(sent('PATCH', '/api/equipment/inspections/insp-1')[1])).toEqual({ itemId: 'b', state: 'fail', note: 'Seat sticks' })
  })

  it('a fault that did not save keeps its words', async () => {
    answers['PATCH /api/equipment/inspections/insp-1'] = new Error('No connection')
    await start()
    fireEvent.click(row('Seat slides').getByRole('button', { name: /^Fail/ }))
    fireEvent.change(screen.getByPlaceholderText(/What's wrong/), { target: { value: 'Seat sticks' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save fault' }))
    expect(await screen.findByText('No connection')).toBeTruthy()
    expect(screen.getByPlaceholderText(/What's wrong/).value).toBe('Seat sticks')
  })

  it('submits results, note, out of service and at most three photos', async () => {
    const results = { a: { state: 'pass' }, b: { state: 'fail', note: 'Seat sticks' } }
    answers['PATCH /api/equipment/inspections/insp-1'] = ok({ results })
    const onSubmitted = await start()
    expect(document.getElementById('inspection-photos').disabled).toBe(true)
    fireEvent.click(row('Chain runs freely').getByRole('button', { name: /^Pass/ }))
    await waitFor(() => expect(document.getElementById('inspection-photos').disabled).toBe(false))
    const files = [1, 2, 3, 4].map((n) => new File(['x'], `p${n}.jpg`, { type: 'image/jpeg' }))
    fireEvent.change(document.getElementById('inspection-photos'), { target: { files } })
    fireEvent.change(document.getElementById('inspection-note'), { target: { value: ' Parts ordered ' } })
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
    await waitFor(() => expect(onSubmitted).toHaveBeenCalledTimes(1))
    const form = sent('POST', '/api/equipment/inspections/insp-1/submit')[0].body
    expect(JSON.parse(form.get('results'))).toEqual(results)
    expect(form.get('note')).toBe('Parts ordered')
    expect(form.get('takeOutOfService')).toBe('true')
    expect([0, 1, 2, 3].map((i) => form.get(`photo_${i}`)?.name)).toEqual(['p1.jpg', 'p2.jpg', 'p3.jpg', undefined])
  })

  it('a refused submit marks the checks that are missing and keeps the note', async () => {
    answers['POST /api/equipment/inspections/insp-1/submit'] = fail('Two checks are missing', { missing: ['a', 'b'] })
    await start()
    fireEvent.change(document.getElementById('inspection-note'), { target: { value: 'Half done' } })
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
    expect(await screen.findByText('Two checks are missing')).toBeTruthy()
    expect(screen.getAllByText('Mark this check before submitting.')).toHaveLength(2)
    expect(document.getElementById('inspection-note').value).toBe('Half done')
  })
})

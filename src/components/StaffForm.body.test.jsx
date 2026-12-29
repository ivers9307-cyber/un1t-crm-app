// @vitest-environment jsdom
//
// LOOK.7: what the staff form saves. This form decides who can see and do
// what, so the whole request is spelled out: for a person opened and saved
// without a change, for each edit, and for each role. Made-up people only.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, cleanup, fireEvent, waitFor, act, screen, within } from '@testing-library/react'
import { WEB_PERMISSIONS, MOBILE_PERMISSIONS, hydratePermissions, diffPermissionsBlob } from '@shared/permissions'
import StaffForm from './StaffForm.jsx'
import { positionPermissions } from '@/lib/job-positions'

const push = vi.fn()
const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh }) }))

const A = 'a0000000-0000-4000-8000-00000000000a'
const B = 'a0000000-0000-4000-8000-00000000000b'
const C = 'a0000000-0000-4000-8000-00000000000c'
const ID = 'c0000000-0000-4000-8000-000000000001'
const LOCATIONS = [
  { id: A, name: 'Alpha', slug: 'alpha', features: {}, unifi_configured: true, ac_configured: true },
  { id: B, name: 'Bravo', slug: 'bravo', features: { pipeline: false }, unifi_configured: false, ac_configured: false },
  { id: C, name: 'Charlie', slug: 'charlie', features: {}, unifi_configured: false, ac_configured: false },
]
const ROLES = ['owner', 'manager', 'head_coach', 'staff', 'reception']

const at = (location_id, role, over = {}) => ({
  location_id, role, position: null, is_default: true, unifi_door_access: false, unifi_user_id: null,
  unifi_door_ids: [], ac_device_ids: null, geofence_exempt: false, permissions: {}, ...over,
})
const person = (over = {}) => ({
  id: ID, email: 'coach@example.test', full_name: 'A Coach', active: true, employment_type: 'fte',
  annual_salary: 35000, hourly_rate: null, contracted_hours_per_week: 39, annual_leave_entitlement: 20, overtime_rate: null,
  is_master: false, assignments: [at(A, 'staff')], ...over,
})
const PAY = { annual_salary: 35000, hourly_rate: null, contracted_hours_per_week: 39, annual_leave_entitlement: 20, overtime_rate: null }
const NO_PAY = { annual_salary: null, hourly_rate: null, contracted_hours_per_week: null, annual_leave_entitlement: null, overtime_rate: null }
const DATES = { employment_start_date: null, employment_end_date: null }

function draw(props = {}, answer = { status: 200, json: { success: true } }) {
  const calls = []
  vi.stubGlobal('fetch', vi.fn(async (url, opts) => {
    const method = opts?.method || 'GET'
    calls.push({ url: String(url), method, body: opts?.body })
    if (method !== 'GET' && answer instanceof Error) throw answer
    const a = method === 'GET' ? { status: 200, json: { success: true, data: {} } } : answer
    return { ok: a.status < 400, status: a.status, json: async () => a.json }
  }))
  const view = render(<StaffForm locations={LOCATIONS} callerIsMaster callerOwnerLocationIds={[A, B, C]} {...props} />)
  const writes = () => calls.filter((c) => c.method !== 'GET')
  const save = async () => {
    fireEvent.submit(view.container.querySelector('form'))
    await waitFor(() => expect(writes()).toHaveLength(1))
    await act(async () => {})
    const [w] = writes()
    return { url: w.url, method: w.method, body: JSON.parse(w.body) }
  }
  return { ...view, save, writes }
}

/** The on/off button that belongs to these words: the nearest one around them. */
function toggleFor(words, nth = 0) {
  let el = screen.getAllByText((_, n) => [...n.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim() === words))[nth]
  while (el && !el.querySelector('button')) el = el.parentElement
  return el.querySelector('button')
}
const flip = (words, nth) => fireEvent.click(toggleFor(words, nth))
const roleOf = (n = 0) => screen.getAllByRole('combobox').filter((s) => within(s).queryByRole('option', { name: 'Head Coach' }))[n]
const button = (name, nth = 0) => screen.getAllByRole('button', { name })[nth]

afterEach(() => { cleanup(); vi.unstubAllGlobals(); push.mockReset(); refresh.mockReset() })

describe('StaffForm: opened and saved without a change', () => {
  it('one studio, full time: every field, spelled out', async () => {
    const { save } = draw({ staff: person() })
    expect(await save()).toEqual({
      url: `/api/staff/${ID}`,
      method: 'PUT',
      body: {
        full_name: 'A Coach', is_master: false, active: true, employment_type: 'fte', ...PAY, ...DATES,
        assignments: [{ ...at(A, 'staff'), permissions: hydratePermissions(null, 'staff') }],
      },
    })
    expect(push).toHaveBeenCalledWith('/settings')
  })

  it('never sends an email address, a PIN or a password for a person who already exists', async () => {
    const { save } = draw({ staff: person() })
    expect(Object.keys((await save()).body).filter((k) => /email|pin|pass/i.test(k))).toEqual([])
  })

  it.each(ROLES)('%s at a studio: the server stores nothing extra for them', async (role) => {
    const { save } = draw({ staff: person({ assignments: [at(A, role)] }) })
    const [sent] = (await save()).body.assignments
    expect(sent.role).toBe(role)
    expect(sent.permissions).toEqual(hydratePermissions(null, role))
    expect(diffPermissionsBlob(sent.permissions, hydratePermissions(null, role))).toEqual({})
  })

  it('several studios with custom, unknown and retired permission keys: all sent back as stored', async () => {
    const own = {
      pipeline: false, whatsapp: true, lead_radar: true, made_up_key: 'kept',
      mobile: {
        whatsapp: true, schedule: false, old_phone_key: true,
        layout: { bar: ['schedule'], allowed: ['schedule', 'tasks'] },
        lead_time_overrides: { tasks: { lead_times_minutes: [30, 60] } },
      },
    }
    const assignments = [
      at(A, 'manager', { is_default: false, unifi_door_access: true, unifi_user_id: 'door-user-1', unifi_door_ids: ['d1', 'd2'], ac_device_ids: ['ac-1'], geofence_exempt: true, permissions: own }),
      at(B, 'staff', { ac_device_ids: [] }),
    ]
    const { save } = draw({ staff: person({ assignments }) })
    const sent = (await save()).body.assignments
    expect(sent).toEqual([
      { ...assignments[0], permissions: hydratePermissions(own, 'manager') },
      { ...assignments[1], permissions: hydratePermissions(null, 'staff') },
    ])
    expect(sent[0].permissions).toMatchObject(own)
    expect(diffPermissionsBlob(sent[1].permissions, hydratePermissions(null, 'staff'))).toEqual({})
  })

  it('a studio that is not on the page (archived) still goes back with the person', async () => {
    const gone = 'a0000000-0000-4000-8000-0000000000ff'
    const { save } = draw({ staff: person({ assignments: [at(A, 'staff'), at(gone, 'manager', { is_default: false })] }), callerOwnerLocationIds: [A, B, C, gone] })
    expect((await save()).body.assignments.map((a) => [a.location_id, a.role])).toEqual([[A, 'staff'], [gone, 'manager']])
  })

  it('an owner sends the studios they do not run exactly as they came', async () => {
    const theirs = at(C, 'head_coach', { is_default: false, unifi_door_access: true, unifi_user_id: 'u9', permissions: { email: true } })
    const { save } = draw({ staff: person({ assignments: [at(A, 'staff'), theirs] }), callerIsMaster: false, callerOwnerLocationIds: [A] })
    const { body } = await save()
    expect(body.is_master).toBe(false)
    expect(body.assignments[1]).toEqual({ ...theirs, permissions: hydratePermissions(theirs.permissions, 'head_coach') })
  })

  it('role settings made at the studio count as the role, by employment type', async () => {
    const roleTemplates = { [A]: { staff: { all: { email: true, mobile: { orders: true } }, contractor: { email: false, races: false } } } }
    const { save } = draw({ staff: person({ employment_type: 'contractor', annual_salary: null, hourly_rate: 25 }), roleTemplates })
    const [sent] = (await save()).body.assignments
    expect(sent.permissions).toEqual(hydratePermissions(null, 'staff', { email: false, races: false, mobile: { orders: true } }))
  })

  it('contractor: the hourly rate and dates, and no salary fields', async () => {
    const { save } = draw({ staff: person({ employment_type: 'contractor', annual_salary: null, hourly_rate: 25.5, contracted_hours_per_week: null, annual_leave_entitlement: null }), employmentDates: { start: '2026-01-05', end: '', loadFailed: false } })
    const { body } = await save()
    expect(body).toMatchObject({ ...NO_PAY, employment_type: 'contractor', hourly_rate: 25.5 })
    expect(body).toMatchObject({ employment_start_date: '2026-01-05', employment_end_date: null })
  })

  it('ONBOARD.1 — an employee paid by the hour: the rate and their hours, no salary', async () => {
    const { save } = draw({ staff: person({ annual_salary: null, hourly_rate: 18.5, contracted_hours_per_week: 20 }) })
    expect(screen.getByRole('button', { name: 'Hourly' }).getAttribute('aria-pressed')).toBe('true')
    expect((await save()).body).toMatchObject({ employment_type: 'fte', annual_salary: null, hourly_rate: 18.5, contracted_hours_per_week: 20 })
  })

  it('ONBOARD.1 — moving an employee from a salary to an hourly rate clears the salary', async () => {
    const { save } = draw({ staff: person() })
    fireEvent.click(screen.getByRole('button', { name: 'Hourly' }))
    expect(screen.queryByPlaceholderText('e.g. 35000')).toBeNull()
    fireEvent.change(screen.getByLabelText('Hourly rate (€)'), { target: { value: '19' } })
    expect((await save()).body).toMatchObject({ annual_salary: null, hourly_rate: 19 })
  })

  // As it has always been: neither pay group is sent for casual staff.
  it('casual: the type is kept, and no pay figure is sent', async () => {
    const { save } = draw({ staff: person({ employment_type: 'casual', annual_salary: null, hourly_rate: 14, contracted_hours_per_week: null, annual_leave_entitlement: null }) })
    expect((await save()).body).toMatchObject({ ...NO_PAY, employment_type: 'casual' })
  })

  it('every pay figure and both dates go back as they came', async () => {
    const { save } = draw({ staff: person({ overtime_rate: 30.25, contracted_hours_per_week: 37.5, annual_leave_entitlement: 22.5 }), employmentDates: { start: '2026-03-02', end: '2026-11-30', loadFailed: false } })
    expect((await save()).body).toMatchObject({
      annual_salary: 35000, overtime_rate: 30.25, contracted_hours_per_week: 37.5, annual_leave_entitlement: 22.5, hourly_rate: null,
      employment_start_date: '2026-03-02', employment_end_date: '2026-11-30',
    })
  })

  it('dates that could not be loaded are locked and left out, never sent blank', async () => {
    const { save } = draw({ staff: person(), employmentDates: { start: '', end: '', loadFailed: true } })
    expect(screen.getByLabelText('Start date').disabled).toBe(true)
    expect(screen.getByLabelText(/Last day/).disabled).toBe(true)
    expect(screen.getByText(/could not be loaded, so they are locked/)).toBeTruthy()
    const { body } = await save()
    expect(body).not.toHaveProperty('employment_start_date')
    expect(body).not.toHaveProperty('employment_end_date')
  })

  // As it has always been: "every door" (no list stored) goes back as no doors.
  it('a studio with no door list stored sends an empty one', async () => {
    const { save } = draw({ staff: person({ assignments: [at(A, 'manager', { unifi_door_ids: null })] }) })
    expect((await save()).body.assignments[0].unifi_door_ids).toEqual([])
  })

  it('a master and a person switched off stay that way', async () => {
    const { save } = draw({ staff: person({ is_master: true, active: false }) })
    expect((await save()).body).toMatchObject({ is_master: true, active: false })
  })
})

describe('StaffForm: one change sends one change', () => {
  const base = () => person({ assignments: [at(A, 'staff'), at(B, 'manager', { is_default: false })] })
  const untouched = () => ({
    full_name: 'A Coach', is_master: false, active: true, employment_type: 'fte', ...PAY, ...DATES,
    assignments: [{ ...at(A, 'staff'), permissions: hydratePermissions(null, 'staff') }, { ...at(B, 'manager', { is_default: false }), permissions: hydratePermissions(null, 'manager') }],
  })
  const permissionsAt = (body, i, over, mobile = {}) => {
    const want = untouched()
    const p = want.assignments[i].permissions
    want.assignments[i].permissions = { ...p, ...over, mobile: { ...p.mobile, ...mobile } }
    expect(body).toEqual(want)
  }

  it('a web permission, at the studio that is picked and nowhere else', async () => {
    const { save } = draw({ staff: base() })
    flip('Orders')
    permissionsAt((await save()).body, 0, { orders: true })
  })

  it('an approvals permission', async () => {
    const { save } = draw({ staff: base() })
    flip('… Time off')
    permissionsAt((await save()).body, 0, { approvals_time_off: true })
  })

  it('a phone permission with the same name leaves the web one alone', async () => {
    const { save } = draw({ staff: base() })
    const count = screen.getAllByText('Orders').length
    expect(count).toBe(2)
    flip('Orders', 1)
    permissionsAt((await save()).body, 0, {}, { orders: true })
  })

  it('the second studio, once picked', async () => {
    const { save } = draw({ staff: base() })
    fireEvent.click(button(/^Bravo/))
    flip('Orders')
    permissionsAt((await save()).body, 1, { orders: !hydratePermissions(null, 'manager').orders })
  })

  it.each([['All on', true], ['All off', false]])('web "%s" sets every web permission and no phone one', async (name, on) => {
    const { save } = draw({ staff: base() })
    fireEvent.click(button(name, 0))
    const [sent] = (await save()).body.assignments
    expect(sent.permissions).toEqual({ ...Object.fromEntries(WEB_PERMISSIONS.map((p) => [p.key, on])), mobile: hydratePermissions(null, 'staff').mobile })
  })

  it.each([['All on', true], ['All off', false]])('phone "%s" sets every phone permission and no web one', async (name, on) => {
    const { save } = draw({ staff: base() })
    fireEvent.click(button(name, 1))
    const { mobile, ...web } = (await save()).body.assignments[0].permissions
    const { mobile: was, ...webWas } = hydratePermissions(null, 'staff')
    expect(web).toEqual(webWas)
    expect(mobile).toEqual({ ...was, ...Object.fromEntries(MOBILE_PERMISSIONS.map((p) => [p.key, on])) })
  })

  it('Reset to role defaults keeps the phone layout and reminder times', async () => {
    const layout = { bar: ['schedule'], allowed: ['schedule'] }
    const lead_time_overrides = { bookings: { lead_times_minutes: [15] } }
    const { save } = draw({ staff: person({ assignments: [at(A, 'staff', { permissions: { orders: true, made_up_key: 1, mobile: { orders: true, layout, lead_time_overrides } } })] }) })
    fireEvent.click(button('Reset to role defaults'))
    const role = hydratePermissions(null, 'staff')
    expect((await save()).body.assignments[0].permissions).toEqual({ ...role, mobile: { ...role.mobile, layout, lead_time_overrides } })
  })

  it('a new role takes that role’s permissions at that studio only', async () => {
    const { save } = draw({ staff: base() })
    await act(async () => { fireEvent.change(roleOf(0), { target: { value: 'head_coach' } }) })
    const want = untouched()
    want.assignments[0] = { ...want.assignments[0], role: 'head_coach', permissions: hydratePermissions(null, 'head_coach') }
    expect((await save()).body).toEqual(want)
  })

  it('a position: Head coach takes the role; Cleaner cuts the switches down, and Coach gives them back', async () => {
    const { save } = draw({ staff: base() })
    await act(async () => { fireEvent.click(button('Head coach', 0)) })
    await act(async () => { fireEvent.click(button('Cleaner', 0)) })
    expect(screen.getByText('Own shifts, leave and contract only')).toBeTruthy()
    const [first, second] = (await save()).body.assignments
    expect(first).toMatchObject({ position: 'cleaner', role: 'staff' })
    expect(first.permissions).toEqual(positionPermissions('cleaner', 'staff', hydratePermissions(null, 'staff')))
    expect(second).toEqual(untouched().assignments[1])
  })

  it('naming the job of someone already here keeps the switches they have', async () => {
    const { save } = draw({ staff: person({ assignments: [at(A, 'staff', { permissions: { orders: true } })] }) })
    await act(async () => { fireEvent.click(button('Coach', 0)) })
    const [sent] = (await save()).body.assignments
    expect(sent.position).toBe('coach')
    expect(sent.permissions).toEqual(hydratePermissions({ orders: true }, 'staff'))
  })

  it('a new employment type only re-reads permissions where the studio set them by type', async () => {
    const roleTemplates = { [B]: { manager: { contractor: { orders: false } } } }
    const { save } = draw({ staff: person({ assignments: [at(A, 'staff', { permissions: { orders: true } }), at(B, 'manager', { is_default: false, permissions: { email: false } })] }), roleTemplates })
    await act(async () => { fireEvent.click(button('Contractor')) })
    fireEvent.change(screen.getByPlaceholderText('e.g. 18.50'), { target: { value: '21' } })
    const { body } = await save()
    expect(body).toMatchObject({ ...NO_PAY, employment_type: 'contractor', hourly_rate: 21 })
    expect(body.assignments[0].permissions).toEqual(hydratePermissions({ orders: true }, 'staff'))
    expect(body.assignments[1].permissions).toEqual(hydratePermissions(null, 'manager', { orders: false }))
  })

  it('door access, the attendance exemption, the default studio and Active', async () => {
    const { save } = draw({ staff: base() })
    flip('Door access', 0)
    flip('Geofence exempt', 1)
    flip('Default studio', 1)
    flip('Active')
    const want = untouched()
    want.active = false
    want.assignments[0] = { ...want.assignments[0], unifi_door_access: true, is_default: false }
    want.assignments[1] = { ...want.assignments[1], geofence_exempt: true, is_default: true }
    expect((await save()).body).toEqual(want)
  })

  it('says what a job gives before saving, and why doors should wait, without locking the switch', async () => {
    draw({ staff: person({ assignments: [at(A, 'staff', { position: 'coach' }), at(B, 'staff', { is_default: false, position: 'coach' })] }), doorReasons: { [A]: ['They have no signed contract.'] } })
    expect(screen.getByText('Main and physio, once you turn them on')).toBeTruthy()
    expect(screen.getByText('No doors connected')).toBeTruthy()
    expect(screen.getByText('Not ready yet: They have no signed contract.')).toBeTruthy()
    expect(toggleFor('Door access', 0).disabled).toBe(false)
  })

  it('a studio without door hardware cannot be given door access', () => {
    draw({ staff: base() })
    expect(toggleFor('Door access', 1).disabled).toBe(true)
  })

  it('a studio added starts as Staff with that role’s permissions; a studio removed hands on the default', async () => {
    const { save } = draw({ staff: base() })
    const add = screen.getAllByRole('combobox').find((s) => within(s).queryByRole('option', { name: 'Charlie' }))
    fireEvent.change(add, { target: { value: C } })
    fireEvent.click(screen.getAllByTitle('Remove this assignment')[0])
    const { body } = await save()
    const { geofence_exempt, unifi_user_id, unifi_door_ids, ac_device_ids, ...plain } = at(C, 'staff', { is_default: false })
    expect(body.assignments).toEqual([
      { ...at(B, 'manager'), permissions: hydratePermissions(null, 'manager') },
      { ...plain, geofence_exempt, unifi_user_id, unifi_door_ids, ac_device_ids, permissions: hydratePermissions(null, 'staff') },
    ])
  })

  it('pay figures and names as typed; a cleared one is sent as nothing', async () => {
    const { save, container } = draw({ staff: person({ overtime_rate: 30 }) })
    fireEvent.change(container.querySelector('input[type=text]'), { target: { value: 'New Name' } })
    fireEvent.change(screen.getByPlaceholderText('e.g. 35000'), { target: { value: '41000.5' } })
    fireEvent.change(screen.getByPlaceholderText('e.g. 30.00'), { target: { value: '' } })
    fireEvent.change(screen.getByLabelText('Start date'), { target: { value: '2026-05-04' } })
    expect((await save()).body).toMatchObject({ full_name: 'New Name', annual_salary: 41000.5, overtime_rate: null, employment_start_date: '2026-05-04', employment_end_date: null })
  })

  it('the master flag, for a master', async () => {
    const { save } = draw({ staff: base() })
    flip('Master / Platform Admin')
    expect((await save()).body).toEqual({ ...untouched(), is_master: true })
  })
})

describe('StaffForm: adding a person', () => {
  it('sends the address the invitation goes to, and nothing about a password', async () => {
    const { save, container } = draw({ callerIsMaster: false, callerOwnerLocationIds: [A] })
    fireEvent.change(container.querySelector('input[type=text]'), { target: { value: 'New Person' } })
    fireEvent.change(container.querySelector('input[type=email]'), { target: { value: 'new@example.test' } })
    const add = screen.getAllByRole('combobox')[0]
    expect(within(add).getAllByRole('option').map((o) => o.textContent)).toEqual(['— Pick a studio —', 'Alpha'])
    fireEvent.change(add, { target: { value: A } })
    expect(await save()).toEqual({
      url: '/api/staff',
      method: 'POST',
      body: {
        full_name: 'New Person', email: 'new@example.test', is_master: false, active: true, employment_type: 'fte',
        ...PAY, annual_salary: null, contracted_hours_per_week: 40, ...DATES,
        assignments: [{ ...at(A, 'staff'), permissions: hydratePermissions(null, 'staff') }],
      },
    })
  })

  it('without a studio nothing is sent, and it says why', async () => {
    const { container, writes } = draw()
    fireEvent.submit(container.querySelector('form'))
    expect(await screen.findByText(/Assign this person to at least one studio/)).toBeTruthy()
    expect(writes()).toEqual([])
  })
})

describe('StaffForm: after the save', () => {
  it('a refusal is shown with its reasons, and everything typed stays', async () => {
    const { save, container } = draw({ staff: person() }, { status: 400, json: { success: false, error: 'Check the form', issues: [{ path: 'full_name', message: 'too long' }], warning: 'Their login is still on.' } })
    const name = container.querySelector('input[type=text]')
    fireEvent.change(name, { target: { value: 'Typed Name' } })
    flip('Orders')
    await save()
    expect(screen.getByText('Check the form: full_name: too long Their login is still on.')).toBeTruthy()
    expect(name.value).toBe('Typed Name')
    expect(push).not.toHaveBeenCalled()
    fireEvent.submit(container.querySelector('form'))
    await waitFor(() => expect(fetch.mock.calls.filter(([, o]) => o?.method === 'PUT')).toHaveLength(2))
    const again = JSON.parse(fetch.mock.calls.filter(([, o]) => o?.method === 'PUT')[1][1].body)
    expect(again.full_name).toBe('Typed Name')
    expect(again.assignments[0].permissions.orders).toBe(true)
  })

  it('a warning that came with a save is read here before leaving', async () => {
    const { save } = draw({ staff: person() }, { status: 200, json: { success: true, warning: 'Login still on.', notice: 'Doors stay off.' } })
    await save()
    expect(screen.getByText(/Saved\. Login still on\. Doors stay off\./)).toBeTruthy()
    expect(push).not.toHaveBeenCalled()
    expect(refresh).toHaveBeenCalled()
  })
})

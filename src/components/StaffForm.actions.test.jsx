// @vitest-environment jsdom
//
// LOOK.7: everything on the staff form that acts at once rather than on save,
// and who is offered it. Each action's exact request, what a "no" does, and
// what a refusal leaves on screen. Made-up people only.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, cleanup, fireEvent, act, screen, within } from '@testing-library/react'
import StaffForm from './StaffForm.jsx'

const push = vi.fn()
const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh }) }))

const A = 'a0000000-0000-4000-8000-00000000000a'
const B = 'a0000000-0000-4000-8000-00000000000b'
const ID = 'c0000000-0000-4000-8000-000000000001'
const LOCATIONS = [
  { id: A, name: 'Alpha', slug: 'alpha', features: {}, unifi_configured: true, ac_configured: true },
  { id: B, name: 'Bravo', slug: 'bravo', features: { pipeline: false }, unifi_configured: false, ac_configured: false },
]
const ORGS = [{ id: 'org-1', name: 'Example Group', slug: 'example' }, { id: 'org-2', name: 'Other Group', slug: 'other' }]
const at = (location_id, role, over = {}) => ({ location_id, role, is_default: true, unifi_door_access: false, unifi_user_id: null, unifi_door_ids: [], ac_device_ids: null, geofence_exempt: false, permissions: {}, ...over })
const person = (over = {}) => ({
  id: ID, email: 'coach@example.test', full_name: 'A Coach', active: true, employment_type: 'fte', annual_salary: 35000, hourly_rate: null,
  contracted_hours_per_week: 39, annual_leave_entitlement: 20, overtime_rate: null, is_master: false, assignments: [at(A, 'staff')], ...over,
})

/** `answers` maps "METHOD url" to { status, json }; anything else is a plain yes. */
function draw(props = {}, answers = {}) {
  const calls = []
  vi.stubGlobal('fetch', vi.fn(async (url, opts) => {
    const key = `${opts?.method || 'GET'} ${url}`
    calls.push(opts?.body ? [key, JSON.parse(opts.body)] : [key])
    const a = answers[key] || { status: 200, json: { success: true, data: {} } }
    if (a instanceof Error) throw a
    return { ok: (a.status || 200) < 400, status: a.status || 200, json: async () => a.json }
  }))
  render(<StaffForm locations={LOCATIONS} callerIsMaster callerOwnerLocationIds={[A, B]} staff={person()} {...props} />)
  return { calls, writes: () => calls.filter(([k]) => !k.startsWith('GET')) }
}
const press = (name) => act(async () => { fireEvent.click(screen.getByRole('button', { name })) })
const has = (name) => screen.queryAllByRole('button', { name }).length > 0
// The only box here that asks the browser not to fill it in.
const nameBox = () => document.querySelector('input[autocomplete=off]')
const dialogOr = () => screen.queryByRole('dialog') || document.body

afterEach(() => { cleanup(); vi.unstubAllGlobals(); push.mockReset(); refresh.mockReset() })

const DELETE = `DELETE /api/staff/${ID}`
const GONE = `DELETE /api/staff/${ID}/permanent`
const LOOK = `GET /api/staff/${ID}/permanent`
const IMPACT = { status: 200, json: { success: true, data: { removed_shifts: [{}, {}], auth: 'ban', kept: {} } } }

describe('deactivate', () => {
  it('asks first; Cancel sends nothing', async () => {
    const { writes } = draw()
    await press('Deactivate staff member')
    expect(writes()).toEqual([])
    await press('Cancel')
    expect(writes()).toEqual([])
    expect(has('Deactivate staff member')).toBe(true)
  })
  it('sends one request on yes and refreshes', async () => {
    const { writes } = draw()
    await press('Deactivate staff member')
    await press('Yes, deactivate')
    expect(writes()).toEqual([[DELETE]])
    expect(refresh).toHaveBeenCalledTimes(1)
  })
  it('a login that was not switched off is read, and can be tried again, before anything refreshes', async () => {
    const { writes } = draw({}, { [DELETE]: { json: { success: true, warning: 'Their login is still on.', data: { login: 'ban_failed' } } } })
    await press('Deactivate staff member')
    await press('Yes, deactivate')
    expect(screen.getByText(/Their login is still on/)).toBeTruthy()
    expect(refresh).not.toHaveBeenCalled()
    await press('Try again')
    expect(writes()).toEqual([[DELETE], [DELETE]])
    await press('Done')
    expect(refresh).toHaveBeenCalledTimes(1)
  })
  it('a refusal is shown and can be pressed again', async () => {
    draw({}, { [DELETE]: { status: 409, json: { success: false, error: 'This is the last master.' } } })
    await press('Deactivate staff member')
    await press('Yes, deactivate')
    expect(screen.getByText('This is the last master.')).toBeTruthy()
    expect(has('Yes, deactivate')).toBe(true)
  })
})

describe('a person who is switched off', () => {
  const off = { staff: person({ active: false }) }
  it('reactivate sends only that', async () => {
    const { writes } = draw(off)
    expect(has('Deactivate staff member')).toBe(false)
    await press('Reactivate staff member')
    expect(writes()).toEqual([[`PUT /api/staff/${ID}`, { active: true }]])
    expect(refresh).toHaveBeenCalled()
  })
  it('a note that comes back is read before anything refreshes; a refusal leaves the button', async () => {
    draw(off, { [`PUT /api/staff/${ID}`]: { json: { success: true, notice: 'Door access stays off.' } } })
    await press('Reactivate staff member')
    expect(screen.getByText(/Door access stays off/)).toBeTruthy()
    expect(refresh).not.toHaveBeenCalled()
    await press('Done')
    expect(refresh).toHaveBeenCalled()
    cleanup()
    draw(off, { [`PUT /api/staff/${ID}`]: { status: 502, json: { success: false, error: 'Login could not be restored.' } } })
    await press('Reactivate staff member')
    expect(screen.getByText('Login could not be restored.')).toBeTruthy()
    expect(has('Reactivate staff member')).toBe(true)
  })
  it('only a master is offered permanent delete', () => {
    draw({ ...off, callerIsMaster: false })
    expect(has('Reactivate staff member')).toBe(true)
    expect(has(/Permanently delete/)).toBe(false)
    cleanup()
    draw(off)
    expect(has(/Permanently delete/)).toBe(true)
  })
  it('permanent delete needs the exact name and the answer about what goes', async () => {
    const { calls, writes } = draw(off, { [LOOK]: IMPACT })
    await press('Permanently delete (GDPR)')
    expect(calls.filter(([k]) => k === LOOK)).toHaveLength(1)
    expect(screen.getByText(/2 upcoming shifts/)).toBeTruthy()
    const go = () => screen.getByRole('button', { name: 'Permanently delete' })
    expect(go().disabled).toBe(true)
    const box = nameBox()
    fireEvent.change(box, { target: { value: 'A Coac' } })
    expect(go().disabled).toBe(true)
    fireEvent.change(box, { target: { value: ' a coach ' } })
    expect(go().disabled).toBe(false)
    await press('Cancel')
    expect(writes()).toEqual([])
  })
  it('without the answer about what goes it cannot be pressed', async () => {
    draw(off, { [LOOK]: { status: 500, json: { success: false, error: 'Could not check.' } } })
    await press('Permanently delete (GDPR)')
    fireEvent.change(nameBox(), { target: { value: 'A Coach' } })
    expect(screen.getByText('Could not check.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Permanently delete' }).disabled).toBe(true)
  })
  it('once deleted it says what went, then leaves for Settings', async () => {
    const { writes } = draw(off, { [LOOK]: IMPACT, [GONE]: { json: { success: true, data: { ...IMPACT.json.data, auth_completed: true } } } })
    await press('Permanently delete (GDPR)')
    fireEvent.change(nameBox(), { target: { value: 'A Coach' } })
    await press('Permanently delete')
    expect(writes()).toEqual([[GONE]])
    expect(screen.getByRole('dialog').textContent).toMatch(/2 upcoming shifts[\s\S]*Their login has been disabled/)
    expect(push).not.toHaveBeenCalled()
    await press('Back to Settings')
    expect(push).toHaveBeenCalledWith('/settings')
  })
  it('a login that could not be switched off stays here and only that is tried again', async () => {
    const { writes } = draw(off, { [LOOK]: IMPACT, [GONE]: { json: { success: true, data: { auth: 'ban', auth_completed: false } } } })
    await press('Permanently delete (GDPR)')
    fireEvent.change(nameBox(), { target: { value: 'A Coach' } })
    await press('Permanently delete')
    expect(push).not.toHaveBeenCalled()
    await press('Retry disabling their login')
    expect(writes()).toEqual([[GONE], [GONE]])
    await press('Leave (already deleted)')
    expect(push).toHaveBeenCalledWith('/settings')
  })
})

describe('sign-in help', () => {
  const RESET = `POST /api/staff/${ID}/send-password-reset`
  it('the password email asks first, then sends once', async () => {
    const { writes } = draw()
    await press('Send password reset email')
    await press('Cancel')
    expect(writes()).toEqual([])
    await press('Send password reset email')
    await press('Send')
    expect(writes()).toEqual([[RESET]])
    expect(screen.getByText(/Password reset email sent to coach@example.test/)).toBeTruthy()
  })
  it('a refusal is shown', async () => {
    draw({}, { [RESET]: { status: 429, json: { success: false, error: 'Too many, wait an hour.' } } })
    await press('Send password reset email')
    await press('Send')
    expect(screen.getByText('Too many, wait an hour.')).toBeTruthy()
  })
  it('Override password opens its own window, for a master only', async () => {
    const { writes } = draw()
    await press('Override password')
    expect(within(dialogOr()).getByText(/Setting a new password for/)).toBeTruthy()
    expect(writes()).toEqual([])
    cleanup()
    draw({ callerIsMaster: false })
    expect(has('Override password')).toBe(false)
    expect(has('Send password reset email')).toBe(true)
  })
})

describe('organisation access', () => {
  it('saves on its own, as the whole list, and only once something changed', async () => {
    const { writes } = draw({ organizations: ORGS, orgAdminOrgIds: ['org-1'] })
    expect(has('Save organisation grants')).toBe(false)
    fireEvent.click(screen.getByRole('checkbox', { name: /Other Group/ }))
    await press('Save organisation grants')
    expect(writes()).toEqual([[`PUT /api/staff/${ID}/org-admin`, { organization_ids: ['org-1', 'org-2'] }]])
    expect(has('Save organisation grants')).toBe(false)
  })
  it('a refusal keeps the ticks', async () => {
    draw({ organizations: ORGS, orgAdminOrgIds: [] }, { [`PUT /api/staff/${ID}/org-admin`]: { status: 500, json: { success: false, error: 'Not saved.' } } })
    fireEvent.click(screen.getByRole('checkbox', { name: /Example Group/ }))
    await press('Save organisation grants')
    expect(screen.getByText('Not saved.')).toBeTruthy()
    expect(screen.getByRole('checkbox', { name: /Example Group/ }).checked).toBe(true)
    expect(has('Save organisation grants')).toBe(true)
  })
  it('is not drawn for an owner, with no organisations, or for a new person', () => {
    for (const props of [{ callerIsMaster: false, organizations: ORGS }, { organizations: [] }, { staff: undefined, organizations: ORGS }]) {
      draw(props)
      expect(screen.queryAllByText(/^Organisation Admin$/i)).toEqual([])
      cleanup()
    }
  })
})

describe('who is shown what', () => {
  const words = (re) => screen.queryAllByText(re).length
  it('the platform switch is a master’s alone', () => {
    draw()
    expect(words('Master / Platform Admin')).toBe(1)
    cleanup()
    draw({ callerIsMaster: false })
    expect(words('Master / Platform Admin')).toBe(0)
  })
  it('the devices card only for an organisation admin, and nothing is read otherwise', () => {
    const { calls } = draw()
    expect(calls.filter(([k]) => /staff-devices/.test(k))).toEqual([])
    cleanup()
    const admin = draw({ canSeeDevices: true })
    expect(admin.calls.filter(([k]) => k === 'GET /api/staff-devices')).toHaveLength(1)
  })
  it('a new person has no actions, doors, devices or test message', () => {
    draw({ staff: undefined, canSeeDevices: true })
    for (const b of ['Deactivate staff member', 'Send password reset email', 'Override password', 'Test push']) expect(has(b)).toBe(false)
    expect(words('Door access') + words('Active')).toBe(0)
    expect(has('Create team member')).toBe(true)
  })
  it('an owner reads the studios they do not run, and cannot change them', () => {
    draw({ callerIsMaster: false, callerOwnerLocationIds: [A], staff: person({ assignments: [at(A, 'staff'), at(B, 'manager', { is_default: false })] }) })
    expect(screen.getByText('Owner of that studio can edit')).toBeTruthy()
    expect(screen.getAllByTitle('Remove this assignment')).toHaveLength(1)
  })
  it('a feature switched off for the studio says so beside the permission', () => {
    draw({ staff: person({ assignments: [at(B, 'staff')] }) })
    expect(screen.getAllByText(/^Off at this location/).length).toBeGreaterThan(0)
  })
  it('two alerts that are not for this role are not offered to it', () => {
    draw()
    expect(words('… New sales')).toBe(0)
    cleanup()
    draw({ staff: person({ assignments: [at(A, 'manager')] }) })
    expect(words('… New sales')).toBe(1)
  })
})

describe('doors and AC at a studio', () => {
  it('reads each list only when opened, once', async () => {
    const { calls } = draw({}, {
      [`GET /api/locations/${A}/unifi-doors`]: { json: { success: true, doors: [{ id: 'd1', name: 'Front door' }] } },
      [`GET /api/locations/${A}/unifi-users`]: { json: { success: true, users: [{ id: 'u1', full_name: 'Card one', user_email: null, nfc_count: 1 }] } },
    })
    expect(calls.filter(([k]) => /unifi/.test(k))).toEqual([])
    await press(/Studio Management doors/)
    expect(screen.getByText('Front door')).toBeTruthy()
    await press(/Studio Management doors/)
    await press(/Studio Management doors/)
    await press(/UniFi Access user/)
    expect(screen.getByText('Card one')).toBeTruthy()
    expect(calls.filter(([k]) => /unifi/.test(k))).toHaveLength(2)
  })
  it('a list that did not load says why', async () => {
    draw({}, { [`GET /api/locations/${A}/unifi-doors`]: { status: 502, json: { success: false, error: 'Controller did not answer' } } })
    await press(/Studio Management doors/)
    expect(screen.getByText('Controller did not answer')).toBeTruthy()
  })
})

describe('saving', () => {
  const PUT = `PUT /api/staff/${ID}`
  const save = () => act(async () => { fireEvent.submit(document.querySelector('form')) })
  const name = () => screen.getByLabelText(/^Full name/)
  const saveButton = () => screen.getByRole('button', { name: 'Save changes' })

  for (const [what, props] of [['studios', { locationsLoadFailed: true }], ['role permissions', { roleTemplatesLoadFailed: true }]]) {
    it(`nothing can be saved over ${what} that did not load`, async () => {
      const { writes } = draw(props)
      expect(screen.getByRole('alert').textContent).toMatch(/Nothing can be saved until they load/)
      expect(saveButton().disabled).toBe(true)
      await save()
      expect(writes()).toEqual([])
    })
  }
  it('organisations that did not load are not offered for saving; the rest still saves', async () => {
    const { writes } = draw({ orgAdminLoadFailed: true, organizations: ORGS })
    expect(screen.getByText(/which organisations this person runs/)).toBeTruthy()
    expect(screen.queryByText('Example Group')).toBeNull()
    await save()
    expect(writes().map(([k]) => k)).toEqual([PUT])
  })
  it('a refusal and no answer at all both keep what was typed', async () => {
    const answers = { [PUT]: { status: 400, json: { success: false, error: 'Not this time' } } }
    draw({}, answers)
    fireEvent.change(name(), { target: { value: 'A New Name' } })
    await save()
    expect(screen.getByRole('alert').textContent).toBe('Not this time')
    expect(name().value).toBe('A New Name')
    answers[PUT] = new Error('offline')
    await save()
    expect(screen.getByRole('alert').textContent).toMatch(/may not be saved/)
    expect(name().value).toBe('A New Name')
    expect(saveButton().disabled).toBe(false)
    expect(push).not.toHaveBeenCalled()
  })
})

describe('the switches and the menu', () => {
  it('every switch has its own name and says On or Off in words', () => {
    draw()
    const all = screen.getAllByRole('switch')
    const names = all.map((s) => s.getAttribute('aria-label'))
    expect(all.length).toBeGreaterThan(40)
    expect(names.filter((n, i) => names.indexOf(n) !== i)).toEqual([])
    for (const s of all) expect(s.previousSibling.textContent).toBe(s.getAttribute('aria-checked') === 'true' ? 'On' : 'Off')
  })
  it('the menu lists the groups that are on the page, and only those', () => {
    const items = () => within(screen.getByRole('navigation')).getAllByRole('button').map((b) => b.textContent)
    draw()
    expect(items()).toEqual(['Contact details', 'Platform access', 'Studios', 'Job and pay', 'Permissions', 'Phone app', 'Deactivate or delete'])
    cleanup()
    draw({ staff: undefined, callerIsMaster: false })
    expect(items()).toEqual(['Contact details', 'Studios', 'Job and pay'])
  })
})

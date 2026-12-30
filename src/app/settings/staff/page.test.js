// STAFF-LIST-SCOPE.1 — the roster shows the people you work with, and
// nothing on it may carry pay.
//
// Two defects, one page. It read `select('*')` on profiles and handed the
// rows to a CLIENT component: `profiles` still carries annual_salary,
// hourly_rate, contracted_hours_per_week, annual_leave_entitlement and
// overtime_rate, which mig 153 revoked from authenticated+anon precisely so
// a browser cannot read them ("only service_role can read"). This page reads
// with the service role, and `settings` is held by manager, owner AND
// master — so every manager received the whole estate's pay data. And the
// roster itself was every profile in the estate, another organisation's
// staff included.
//
// These tests assert the QUERY, because that is where both bugs live: the
// column list must not name a comp column, and the row set must be scoped.

import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('next/navigation', () => ({
  redirect: vi.fn((url) => {
    const err = new Error(`NEXT_REDIRECT:${url}`)
    err.digest = `NEXT_REDIRECT;${url}`
    throw err
  }),
}))

vi.mock('@/lib/auth', async (importOriginal) => ({
  ...(await importOriginal()),
  getCurrentUser: vi.fn(),
}))

vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/staff-setup', async (importOriginal) => ({ ...(await importOriginal()), loadStaffSetups: vi.fn(async () => []), loadAskable: vi.fn(async () => []) }))
vi.mock('@/lib/staff-overview', () => ({ loadStaffOverview: vi.fn(async () => []) }))

import StaffIndexPage from './page.js'
import StaffSearchableList from '@/components/settings/StaffSearchableList'
import ArchivedStaffList from '@/components/settings/ArchivedStaffList'
import StaffSetupList from '@/components/settings/StaffSetupList'
import StaffOverview from '@/components/settings/StaffOverview'
import { loadStaffOverview } from '@/lib/staff-overview'
import { Tabs } from '@/components/ui'
import { loadStaffSetups } from '@/lib/staff-setup'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'

const LOC_MINE = 'a0000000-0000-0000-0000-000000000001'
const LOC_THEIRS = 'b0000000-0000-0000-0000-000000000002'
const ME = 'u-me'
const PEER = 'u-peer'
const STRANGER = 'u-stranger'

const COMP_COLUMNS = [
  'annual_salary', 'hourly_rate', 'contracted_hours_per_week',
  'annual_leave_entitlement', 'overtime_rate',
]

function makeDb({ peersError = null, failing = null } = {}) {
  const calls = []
  const from = (table) => {
    const q = { table, cols: null, inCol: null, inVals: null, is: [], eq: [] }
    calls.push(q)
    const chain = {
      select: (cols) => { q.cols = cols; return chain },
      in: (col, vals) => { q.inCol = col; q.inVals = vals; return chain },
      is: (col, val) => { q.is.push([col, val]); return chain }, // STAFFDELETE.1 — excludeNonPeople()
      eq: (col, val) => { q.eq.push([col, val]); return chain }, // MCPAGENT.1 — excludeNonPeople()
      order: () => chain,
      then: (res) => {
        if (table === failing) return Promise.resolve({ data: null, error: { message: 'timeout' } }).then(res)
        let data = []
        if (table === 'profile_locations') {
          if (peersError) return Promise.resolve({ data: null, error: peersError }).then(res)
          data = [{ profile_id: ME }, { profile_id: PEER }]
        } else if (table === 'profiles') {
          const rows = [
            { id: ME, full_name: 'Me', email: 'me@x.com', role: 'manager', active: true, profile_locations: [] },
            { id: PEER, full_name: 'Peer', email: 'peer@x.com', role: 'staff', active: true, profile_locations: [] },
            { id: STRANGER, full_name: 'Stranger', email: 's@x.com', role: 'staff', active: true, profile_locations: [] },
          ]
          data = q.inVals ? rows.filter(r => q.inVals.includes(r.id)) : rows
        }
        return Promise.resolve({ data, error: null }).then(res)
      },
    }
    return chain
  }
  return { calls, from }
}

const ORG = 'org-a'
const user = ({ isMaster = false, locations = [{ id: LOC_MINE }], orgAdmin = false }) => ({
  id: ME, role: isMaster ? 'master' : 'manager', isMaster,
  profileRole: isMaster ? 'master' : 'manager',
  locations, rolesByLocation: Object.fromEntries(locations.map(l => [l.id, 'manager'])),
  activeLocation: { id: LOC_MINE, organization_id: ORG },
  activeOrganization: { id: ORG },
  orgAdminOrgIds: orgAdmin ? [ORG] : [],
})

// The page returns a server-rendered tree; pull the list's props out of it.
function listProps(tree, type = StaffSearchableList) {
  const stack = [tree]
  while (stack.length) {
    const node = stack.pop()
    if (!node || typeof node !== 'object') continue
    if (Array.isArray(node)) { stack.push(...node); continue }
    if (node.type === type) return node.props
    if (node.props?.children) stack.push(node.props.children)
  }
  return null
}

const rosterQuery = (db) => db.calls.find(c => c.table === 'profiles' && c.cols && c.cols.includes('full_name'))

describe('/settings/staff — roster scope and columns', () => {
  let db
  beforeEach(() => {
    vi.clearAllMocks()
    db = makeDb()
    createServerClient.mockReturnValue(db)
  })

  it('never selects a compensation column — mig 153 revoked them from the browser', async () => {
    getCurrentUser.mockResolvedValue(user({}))
    await StaffIndexPage()
    for (const q of db.calls.filter(c => c.table === 'profiles')) {
      expect(q.cols).toBeTruthy()
      expect(q.cols).not.toBe('*')
      for (const col of COMP_COLUMNS) expect(q.cols).not.toContain(col)
    }
  })

  it('scopes the roster to profiles at the caller’s own locations', async () => {
    getCurrentUser.mockResolvedValue(user({}))
    await StaffIndexPage()
    const peers = db.calls.find(c => c.table === 'profile_locations')
    expect(peers.inCol).toBe('location_id')
    expect(peers.inVals).toEqual([LOC_MINE])
    const roster = rosterQuery(db)
    expect(roster.inCol).toBe('id')
    // The stranger at another org is not in the id set.
    expect(roster.inVals).toEqual([ME, PEER])
    expect(roster.inVals).not.toContain(STRANGER)
  })

  it('leaves a master unrestricted', async () => {
    getCurrentUser.mockResolvedValue(user({ isMaster: true }))
    await StaffIndexPage()
    expect(db.calls.find(c => c.table === 'profile_locations')).toBeUndefined()
    expect(rosterQuery(db).inVals).toBeNull()
  })

  // STAFFDELETE.1 — a permanently deleted staff member keeps a profiles row.
  it('a master\'s unrestricted roster excludes tombstones', async () => {
    getCurrentUser.mockResolvedValue(user({ isMaster: true }))
    await StaffIndexPage()
    expect(rosterQuery(db).is).toEqual([['deleted_at', null]])
    // MCPAGENT.1 — and studio agents' identity rows.
    expect(rosterQuery(db).eq).toEqual([['is_service_account', false]])
  })

  it('the estate-wide baseline excludes tombstones too; the id-scoped roster needs no filter', async () => {
    getCurrentUser.mockResolvedValue(user({ orgAdmin: true }))
    await StaffIndexPage()
    expect(db.calls.find(c => c.table === 'profiles' && c.cols === 'id, active').is).toEqual([['deleted_at', null]])
    expect(db.calls.find(c => c.table === 'profiles' && c.cols === 'id, active').eq).toEqual([['is_service_account', false]])
    // Its ids come from profile_locations, which the delete empties (mig 622).
    expect(rosterQuery(db).is).toEqual([])
  })

  it('still derives the app-version baseline estate-wide, from id/active only', async () => {
    getCurrentUser.mockResolvedValue(user({ orgAdmin: true }))
    await StaffIndexPage()
    const baseline = db.calls.find(c => c.table === 'profiles' && c.cols === 'id, active')
    expect(baseline).toBeTruthy()
    // Unscoped on purpose: "is this phone behind?" is about releases.
    expect(baseline.inVals).toBeNull()
  })

  it('treats an unreadable peer list as refusal, never as "show everyone"', async () => {
    // Fail closed: a blip costs a manager a retry; failing open hands them
    // the estate.
    db = makeDb({ peersError: { message: 'boom' } })
    createServerClient.mockReturnValue(db)
    getCurrentUser.mockResolvedValue(user({}))

    await expect(StaffIndexPage()).rejects.toThrow(/^NEXT_REDIRECT:\/$/)
    expect(db.calls.filter(c => c.table === 'profiles')).toEqual([])
  })

  it('bounces a caller assigned to no location, before reading any profile', async () => {
    getCurrentUser.mockResolvedValue(user({ locations: [] }))
    await expect(StaffIndexPage()).rejects.toThrow(/^NEXT_REDIRECT:\/$/)
    expect(db.calls.filter(c => c.table === 'profiles')).toEqual([])
  })
})

// C141 ORGROLE.2 — the Device column is the staff device fleet, which since
// C18 (WEB-4) is organisation-admin only (GET /api/staff-devices, the
// StaffForm devices card). The list showed it to every `settings` holder.
describe('/settings/staff — Device column is organisation-admin only (C141)', () => {
  let db
  beforeEach(() => {
    vi.clearAllMocks()
    db = makeDb()
    createServerClient.mockReturnValue(db)
  })

  it('a settings holder without an org_admin grant: no device read, no Device column', async () => {
    getCurrentUser.mockResolvedValue(user({}))
    const props = listProps(await StaffIndexPage())
    expect(db.calls.find(c => c.table === 'device_tokens')).toBeUndefined()
    expect(props.showDevices).toBe(false)
    expect(props.verdictsById).toEqual({})
    expect(props.permissionsById).toEqual({})
    expect(props.targetVersion).toBeNull()
  })

  it('an org admin of the active organisation keeps the Device column', async () => {
    getCurrentUser.mockResolvedValue(user({ orgAdmin: true }))
    const props = listProps(await StaffIndexPage())
    expect(db.calls.find(c => c.table === 'device_tokens')).toBeTruthy()
    expect(props.showDevices).toBe(true)
    expect(Object.keys(props.verdictsById).sort()).toEqual([ME, PEER].sort())
  })

  it('a master keeps the Device column', async () => {
    getCurrentUser.mockResolvedValue(user({ isMaster: true }))
    const props = listProps(await StaffIndexPage())
    expect(props.showDevices).toBe(true)
  })
})

// STAFFARCH.1 — leavers are on their own tab, for owners and managers only.
describe('/settings/staff — Archived tab', () => {
  const archivedPage = () => StaffIndexPage({ searchParams: Promise.resolve({ tab: 'archived' }) })
  const has = (tree) => listProps(tree, ArchivedStaffList) !== null
  let db
  beforeEach(() => { vi.clearAllMocks(); db = makeDb(); createServerClient.mockReturnValue(db) })

  it('reads the archive at the studios the caller runs, and no roster', async () => {
    getCurrentUser.mockResolvedValue(user({}))
    expect(has(await archivedPage())).toBe(true)
    const q = db.calls.find(c => c.table === 'staff_studio_archive')
    expect([q.inCol, q.inVals]).toEqual(['location_id', [LOC_MINE]])
    expect(db.calls.find(c => c.table === 'profile_locations')).toBeUndefined()
  })

  it('a settings holder who runs no studio gets the active list and no archive read', async () => {
    getCurrentUser.mockResolvedValue({ ...user({}), role: 'head_coach', rolesByLocation: { [LOC_MINE]: 'head_coach' }, permissions: { settings: true } })
    const tree = await archivedPage().catch(() => null)
    expect(db.calls.find(c => c.table === 'staff_studio_archive')).toBeUndefined()
    if (tree) expect(has(tree)).toBe(false)
  })

  it('an archive that cannot be read is never drawn as empty', async () => {
    createServerClient.mockReturnValue(makeDb({ failing: 'staff_studio_archive' }))
    getCurrentUser.mockResolvedValue(user({}))
    expect(has(await archivedPage())).toBe(false)
  })
})

// LOOK.7.3: a failed read is never drawn as "nobody" or as "No app" for all.
describe('/settings/staff — a read that failed', () => {
  it('the roster: no list at all', async () => {
    createServerClient.mockReturnValue(makeDb({ failing: 'profiles' }))
    getCurrentUser.mockResolvedValue(user({ isMaster: true }))
    expect(listProps(await StaffIndexPage())).toBeNull()
  })
  it('the devices: the list without its Device column', async () => {
    createServerClient.mockReturnValue(makeDb({ failing: 'device_tokens' }))
    getCurrentUser.mockResolvedValue(user({ isMaster: true }))
    const props = listProps(await StaffIndexPage())
    expect(props.staff.length).toBeGreaterThan(0)
    expect(props.showDevices).toBe(false)
  })
})

// ONBOARD.3
describe('/settings/staff — Setup tab', () => {
  const setupPage = () => StaffIndexPage({ searchParams: Promise.resolve({ tab: 'setup' }) })
  const owner = () => ({ ...user({}), role: 'owner', rolesByLocation: { [LOC_MINE]: 'owner' } })
  beforeEach(() => { vi.clearAllMocks(); createServerClient.mockReturnValue(makeDb()) })

  it('an owner gets the list, and the tab counts only what waits on them', async () => {
    getCurrentUser.mockResolvedValue(owner())
    loadStaffSetups.mockResolvedValueOnce(['failed', 'you', 'them', 'done'].map((state) => ({ state })))
    const tree = await setupPage()
    expect(listProps(tree, StaffSetupList).rows).toHaveLength(4)
    const { tabs, activeId } = listProps(tree, Tabs)
    expect([activeId, tabs.map((t) => [t.id, t.badge])]).toEqual(['setup', [['active', undefined], ['setup', 2], ['archived', undefined]]])
  })
  it('a manager who owns no studio gets the active list, and nothing is read for them', async () => {
    getCurrentUser.mockResolvedValue(user({}))
    const tree = await setupPage()
    expect(listProps(tree, StaffSetupList)).toBeNull()
    expect(listProps(tree)).not.toBeNull()
    expect(loadStaffSetups).not.toHaveBeenCalled()
    expect(loadStaffOverview).not.toHaveBeenCalled()
  })
  it('the team table is drawn under it, and one that cannot be read leaves the list alone', async () => {
    getCurrentUser.mockResolvedValue(owner())
    loadStaffOverview.mockResolvedValueOnce([{ profile_id: 'a' }])
    expect(listProps(await setupPage(), StaffOverview).rows).toHaveLength(1)
    loadStaffOverview.mockRejectedValueOnce(new Error('timeout'))
    const tree = await setupPage()
    expect(listProps(tree, StaffOverview)).toBeNull()
    expect(listProps(tree, StaffSetupList)).not.toBeNull()
  })
  it('a list that cannot be read is never drawn as empty', async () => {
    getCurrentUser.mockResolvedValue(owner())
    loadStaffSetups.mockRejectedValueOnce(new Error('timeout'))
    expect(listProps(await setupPage(), StaffSetupList)).toBeNull()
  })
})

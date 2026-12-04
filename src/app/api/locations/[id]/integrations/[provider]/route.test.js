// Route-level tests for PUT/DELETE /api/locations/[id]/integrations/[provider]
// (INTEG hub inline #4 Phase 2).
//
// These pin the two things the orchestrator reviews:
//   1. The GLOFOX NULL-COLLAPSE GUARD end-to-end — a blank PUT on
//      Stillorgan's LIVE Glofox connection persists the slice UNCHANGED and
//      leaves the registry row ACTIVE (status 'connected'), never wiping it.
//   2. Per-provider role gates + assertLocationAccess, secret masking
//      (has_* only, no token in the response), sibling-slice non-clobber,
//      and disconnect = deactivate (is_active=false, not hard-delete).

import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/auth', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, getCurrentUser: vi.fn() }
})
vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
// Real registry sync by default; a test can make one call fail.
vi.mock('@/lib/connection-registry', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, syncConnectionFromLegacy: vi.fn(actual.syncConnectionFromLegacy) }
})
vi.mock('@/lib/log', () => ({ logInfo: vi.fn(), logWarn: vi.fn(), logError: vi.fn() }))
// W1.M2 — the membership_source flip on connect/disconnect writes an audit row.
vi.mock('@/lib/audit', () => ({ logAuditEvent: vi.fn(async () => ({ logged: true })) }))
// W1.M3a — a write that can move the studio's membership state drops the
// 60 s membershipStateForPage cache entry for that location.
vi.mock('@/lib/membership/state-for-page', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, resetMembershipStateCache: vi.fn() }
})

import { PUT, DELETE } from './route.js'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import { syncConnectionFromLegacy } from '@/lib/connection-registry'
import { logError } from '@/lib/log'
import { logAuditEvent } from '@/lib/audit'
import { resetMembershipStateCache } from '@/lib/membership/state-for-page'

const LOC = 'loc-still'

function liveGlofoxLocation() {
  return {
    id: LOC,
    name: 'Stillorgan',
    features: { bca_submit: true },
    membership_source: 'glofox',
    settings: {
      // A sibling slice that must survive a Glofox write untouched.
      customer_agent: { enabled: true, agent_name: 'Mia' },
      glofox: {
        branch_id: 'branch-abc',
        api_key: 'LIVE_KEY',
        api_token: 'LIVE_TOKEN',
        webhook_secret: 'LIVE_SECRET',
        namespace: 'untstillorgan',
        trial_membership_id: 'mem-1',
      },
    },
    sensibo_api_key: null,
    thinq_pat: null,
    thinq_client_id: null,
    thinq_country_code: null,
    bca_config: null,
  }
}

// Minimal Supabase mock: an in-memory `locations` row + `channel_connections`
// array. Records every write so tests can assert on the persisted payloads.
function makeDb({ location, channelConnections = [], locationUpdateError = null }) {
  const locRow = { ...location }
  const cc = channelConnections.map((r) => ({ ...r }))
  const log = { locationUpdates: [], ccUpdates: [], ccInserts: [] }

  function from(table) {
    const state = { table, op: 'select', payload: null, filters: [], excludes: [], contains: [] }
    const rowsFor = () => {
      if (table === 'locations') return [locRow]
      return cc
    }
    // .neq() and .contains() serve the one-studio-per-branch-id check the PUT
    // makes when a save changes the branch id (only settings.glofox.branch_id
    // containment is modelled).
    const matches = (row) =>
      state.filters.every(([col, val]) => (col === '__in__' ? true : row[col] === val)) &&
      state.excludes.every(([col, val]) => row[col] !== val) &&
      state.contains.every(([col, val]) => row[col]?.glofox?.branch_id === val?.glofox?.branch_id)

    function finalize({ single = false } = {}) {
      if (state.op === 'select') {
        const found = rowsFor().filter(matches)
        if (single) return { data: found[0] || null, error: found[0] ? null : (table === 'locations' ? { message: 'not found' } : null) }
        return { data: found, error: null }
      }
      if (state.op === 'update') {
        if (table === 'locations') {
          log.locationUpdates.push(state.payload)
          if (locationUpdateError) return { data: null, error: locationUpdateError }
          Object.assign(locRow, state.payload)
        } else {
          for (const row of cc.filter(matches)) Object.assign(row, state.payload)
          log.ccUpdates.push(state.payload)
        }
        return { data: null, error: null }
      }
      if (state.op === 'insert') {
        const row = { id: `cc-${cc.length + 1}`, ...state.payload }
        cc.push(row)
        log.ccInserts.push(state.payload)
        return { data: null, error: null }
      }
      return { data: null, error: null }
    }

    const builder = {
      select() { return builder },
      update(p) { state.op = 'update'; state.payload = p; return builder },
      insert(p) { state.op = 'insert'; state.payload = p; return builder },
      eq(col, val) { state.filters.push([col, val]); return builder },
      neq(col, val) { state.excludes.push([col, val]); return builder },
      contains(col, val) { state.contains.push([col, val]); return builder },
      limit() { return builder },
      in() { return builder },
      maybeSingle() { return Promise.resolve(finalize({ single: true })) },
      single() { return Promise.resolve(finalize({ single: true })) },
      then(res, rej) { return Promise.resolve(finalize()).then(res, rej) },
    }
    return builder
  }

  return { db: { from }, log, locRow, cc }
}

function req(body) {
  return { json: async () => body }
}
const props = (id, provider) => ({ params: Promise.resolve({ id, provider }) })

// profileRole rides on every fixture: the real getCurrentUser sets it, and
// guardMasterOrOwner (the W1.M2 flip gate) reads it for the master bypass.
const MASTER = { id: 'm', isMaster: true, role: 'master', profileRole: 'master', rolesByLocation: {}, locations: [{ id: LOC }] }
const OWNER = { id: 'o', isMaster: false, role: 'owner', profileRole: 'owner', rolesByLocation: { [LOC]: 'owner' }, locations: [{ id: LOC }] }
const MANAGER = { id: 'mg', isMaster: false, role: 'manager', profileRole: 'manager', rolesByLocation: { [LOC]: 'manager' }, locations: [{ id: LOC }] }
const HEAD_COACH = { id: 'hc', isMaster: false, role: 'head_coach', rolesByLocation: { [LOC]: 'head_coach' }, locations: [{ id: LOC }] }
const OUTSIDER = { id: 'x', isMaster: false, role: 'owner', rolesByLocation: { 'other': 'owner' }, locations: [{ id: 'other' }] }

beforeEach(() => vi.clearAllMocks())

describe('Glofox null-collapse guard (the core regression)', () => {
  it('a BLANK save on the live connection persists the slice UNCHANGED and keeps the registry ACTIVE', async () => {
    getCurrentUser.mockResolvedValue(OWNER)
    const { db, log, locRow, cc } = makeDb({
      location: liveGlofoxLocation(),
      channelConnections: [{ id: 'cc-g', location_id: LOC, platform: 'glofox', is_active: true, access_token: 'LIVE_KEY' }],
    })
    createServerClient.mockReturnValue(db)

    // The drawer's no-op save: secrets blank/masked, non-secrets echoed back.
    const res = await PUT(req({ branch_id: 'branch-abc', namespace: 'untstillorgan', api_key: '', api_token: '••••••', webhook_secret: '' }), props(LOC, 'glofox'))
    const body = await res.json()

    expect(res.status).toBe(200)
    // Persisted slice still carries every live secret.
    expect(locRow.settings.glofox.api_key).toBe('LIVE_KEY')
    expect(locRow.settings.glofox.api_token).toBe('LIVE_TOKEN')
    expect(locRow.settings.glofox.webhook_secret).toBe('LIVE_SECRET')
    expect(locRow.settings.glofox).not.toBeNull()
    // Sibling slice untouched.
    expect(locRow.settings.customer_agent).toEqual({ enabled: true, agent_name: 'Mia' })
    // Registry row stays ACTIVE (updated to status connected, never deactivated).
    expect(cc[0].is_active).toBe(true)
    expect(log.ccUpdates.some((u) => u.status === 'connected')).toBe(true)
    expect(log.ccUpdates.some((u) => u.is_active === false)).toBe(false)
    // Masked echo — presence booleans only, no secret value in the response.
    expect(body.data.has_api_key).toBe(true)
    expect(JSON.stringify(body.data)).not.toContain('LIVE_KEY')
  })

  it('a FRESH api_key overwrites only that field; the others are preserved', async () => {
    getCurrentUser.mockResolvedValue(OWNER)
    const { db, locRow } = makeDb({ location: liveGlofoxLocation() })
    createServerClient.mockReturnValue(db)

    await PUT(req({ branch_id: 'branch-abc', api_key: 'ROTATED', api_token: '', webhook_secret: '••••••' }), props(LOC, 'glofox'))

    expect(locRow.settings.glofox.api_key).toBe('ROTATED')
    expect(locRow.settings.glofox.api_token).toBe('LIVE_TOKEN')
    expect(locRow.settings.glofox.webhook_secret).toBe('LIVE_SECRET')
    expect(locRow.settings.glofox.trial_membership_id).toBe('mem-1') // non-exposed field survives
  })

  it('SECFIX.3b: the settings tab\'s trial, hidden-class and trainer fields are saved, secrets untouched', async () => {
    getCurrentUser.mockResolvedValue(OWNER)
    const { db, locRow } = makeDb({ location: liveGlofoxLocation() })
    createServerClient.mockReturnValue(db)

    const res = await PUT(req({
      branch_id: 'branch-abc', namespace: 'untstillorgan',
      trial_membership_id: 'mem-2', trial_plan_code: 'plan-9',
      hidden_class_keywords: ['EL1TES', 'OPEN GYM'],
      trainer_names: { '0123456789abcdef01234567': 'Coach A' },
    }), props(LOC, 'glofox'))

    expect(res.status).toBe(200)
    expect(locRow.settings.glofox).toMatchObject({
      trial_membership_id: 'mem-2', trial_plan_code: 'plan-9',
      hidden_class_keywords: ['EL1TES', 'OPEN GYM'],
      trainer_names: { '0123456789abcdef01234567': 'Coach A' },
      api_key: 'LIVE_KEY', api_token: 'LIVE_TOKEN', webhook_secret: 'LIVE_SECRET',
    })
  })

  it('SECFIX.3b: a drawer save that omits the tab fields leaves them alone', async () => {
    getCurrentUser.mockResolvedValue(OWNER)
    const { db, locRow } = makeDb({ location: liveGlofoxLocation() })
    createServerClient.mockReturnValue(db)

    await PUT(req({ branch_id: 'branch-abc', namespace: 'untstillorgan' }), props(LOC, 'glofox'))

    expect(locRow.settings.glofox.trial_membership_id).toBe('mem-1')
  })

  it('DELETE disconnect clears the slice AND deactivates the registry row', async () => {
    getCurrentUser.mockResolvedValue(OWNER)
    const { db, log, locRow, cc } = makeDb({
      location: liveGlofoxLocation(),
      channelConnections: [{ id: 'cc-g', location_id: LOC, platform: 'glofox', is_active: true, access_token: 'LIVE_KEY' }],
    })
    createServerClient.mockReturnValue(db)

    const res = await DELETE(req(), props(LOC, 'glofox'))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.data.disconnected).toBe(true)
    expect(locRow.settings.glofox).toBeNull()
    expect(locRow.settings.customer_agent).toEqual({ enabled: true, agent_name: 'Mia' }) // sibling survives
    expect(cc[0].is_active).toBe(false) // deactivated, NOT hard-deleted
    expect(log.ccUpdates.some((u) => u.is_active === false)).toBe(true)
  })
})

describe('role gates + access', () => {
  it('401 without a user', async () => {
    getCurrentUser.mockResolvedValue(null)
    const res = await PUT(req({}), props(LOC, 'glofox'))
    expect(res.status).toBe(401)
  })

  it('404 for an unknown provider (before auth work)', async () => {
    getCurrentUser.mockResolvedValue(OWNER)
    const res = await PUT(req({}), props(LOC, 'nope'))
    expect(res.status).toBe(404)
  })

  it('403 when the location is not in the caller assignments (assertLocationAccess)', async () => {
    getCurrentUser.mockResolvedValue(OUTSIDER)
    const res = await PUT(req({ branch_id: 'x' }), props(LOC, 'glofox'))
    expect(res.status).toBe(403)
  })

  it('Glofox (admin tier): manager is allowed, head_coach is 403', async () => {
    getCurrentUser.mockResolvedValue(MANAGER)
    let { db } = makeDb({ location: liveGlofoxLocation() })
    createServerClient.mockReturnValue(db)
    expect((await PUT(req({ branch_id: 'branch-abc' }), props(LOC, 'glofox'))).status).toBe(200)

    getCurrentUser.mockResolvedValue(HEAD_COACH)
    ;({ db } = makeDb({ location: liveGlofoxLocation() }))
    createServerClient.mockReturnValue(db)
    expect((await PUT(req({ branch_id: 'x' }), props(LOC, 'glofox'))).status).toBe(403)
  })

  it('UniFi (master tier): owner is 403, master is allowed', async () => {
    getCurrentUser.mockResolvedValue(OWNER)
    const { db } = makeDb({ location: liveGlofoxLocation() })
    createServerClient.mockReturnValue(db)
    expect((await PUT(req({ host: 'https://x:12445' }), props(LOC, 'unifi'))).status).toBe(403)

    getCurrentUser.mockResolvedValue(MASTER)
    const m = makeDb({ location: liveGlofoxLocation() })
    createServerClient.mockReturnValue(m.db)
    const res = await PUT(req({ host: 'https://x:12445', api_token: 'UNIFI_TOK' }), props(LOC, 'unifi'))
    expect(res.status).toBe(200)
    expect(m.locRow.settings.unifi.api_token).toBe('UNIFI_TOK')
    expect(m.locRow.settings.glofox).toBeTruthy() // sibling glofox slice survived
  })

  it('AC (master tier): master save keeps blank sensibo secret, updates country', async () => {
    getCurrentUser.mockResolvedValue(MASTER)
    const loc = liveGlofoxLocation()
    loc.sensibo_api_key = 'SENSIBO_LIVE'
    const m = makeDb({ location: loc })
    createServerClient.mockReturnValue(m.db)
    const res = await PUT(req({ sensibo_api_key: '', thinq_pat: '', thinq_client_id: 'cid', thinq_country_code: 'GB' }), props(LOC, 'ac'))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(m.locRow.sensibo_api_key).toBe('SENSIBO_LIVE') // blank kept
    expect(m.locRow.thinq_country_code).toBe('GB')
    expect(body.data.has_sensibo_key).toBe(true)
    expect(JSON.stringify(body.data)).not.toContain('SENSIBO_LIVE')
  })

  it('AC: a fresh ThinQ PAT with no client_id auto-generates a uuid client_id', async () => {
    getCurrentUser.mockResolvedValue(MASTER)
    const m = makeDb({ location: liveGlofoxLocation() })
    createServerClient.mockReturnValue(m.db)
    const res = await PUT(req({ thinq_pat: 'FRESH_PAT', thinq_client_id: '', thinq_country_code: 'IE' }), props(LOC, 'ac'))
    expect(res.status).toBe(200)
    expect(m.locRow.thinq_pat).toBe('FRESH_PAT')
    expect(m.locRow.thinq_client_id).toMatch(/^[0-9a-f-]{36}$/)
  })

  // TWILIO-RETIRE.1 — the Twilio sender provider left with the SMS channel.
  it('twilio is an unknown provider now (404, nothing written)', async () => {
    getCurrentUser.mockResolvedValue(OWNER)
    const m = makeDb({ location: liveGlofoxLocation() })
    createServerClient.mockReturnValue(m.db)
    const res = await PUT(req({ sender_id: 'UN1T STILL' }), props(LOC, 'twilio'))
    expect(res.status).toBe(404)
    expect(m.locRow.twilio_alpha_sender_id).toBeUndefined()
  })
})

// REGISTRYREAD.1a — a failed registry sync used to surface only as an error
// string in the response; on a disconnect that can leave the registry row
// ACTIVE after the legacy slice was cleared. It is now logged; the response
// is unchanged.
describe('a failed registry sync is logged, the response unchanged', () => {
  it('DELETE: logError fires with location + platform; still 200 disconnected with the error string', async () => {
    getCurrentUser.mockResolvedValue(OWNER)
    const { db } = makeDb({ location: liveGlofoxLocation() })
    createServerClient.mockReturnValue(db)
    const boom = new Error('registry write failed')
    syncConnectionFromLegacy.mockRejectedValueOnce(boom)

    const res = await DELETE(req(), props(LOC, 'glofox'))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.data.disconnected).toBe(true)
    expect(body.data.registry).toEqual({ glofox: 'error: registry write failed' })
    expect(logError).toHaveBeenCalledWith('integrations', 'registry sync failed', { locationId: LOC, platform: 'glofox', err: boom })
  })

  it('a clean sync logs nothing', async () => {
    getCurrentUser.mockResolvedValue(OWNER)
    const { db } = makeDb({ location: liveGlofoxLocation() })
    createServerClient.mockReturnValue(db)

    await DELETE(req(), props(LOC, 'glofox'))

    expect(logError).not.toHaveBeenCalled()
  })
})

// W1.M2 — connecting Glofox selects it as the membership source (so the
// existing connect flow keeps working with no second step); disconnecting
// puts the location back on 'none'. The column is written ONLY through the
// locations update this route already makes; a save that leaves the slice
// empty, or a location already on another source, never flips it.
describe('W1.M2 — membership_source follows the Glofox connection', () => {
  it("a Glofox save on a location at 'none' sets membership_source='glofox' in the same update, with an audit row", async () => {
    getCurrentUser.mockResolvedValue(OWNER)
    const loc = liveGlofoxLocation()
    loc.membership_source = 'none'
    const { db, log, locRow } = makeDb({ location: loc })
    createServerClient.mockReturnValue(db)

    const res = await PUT(req({ branch_id: 'branch-abc', api_key: 'FRESH', api_token: 'FRESH_T' }), props(LOC, 'glofox'))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(locRow.membership_source).toBe('glofox')
    expect(log.locationUpdates).toHaveLength(1)
    expect(log.locationUpdates[0]).toMatchObject({ membership_source: 'glofox' })
    expect(body.data.membership_source).toBe('glofox')
    expect(logAuditEvent).toHaveBeenCalledTimes(1)
    expect(logAuditEvent.mock.calls[0][0]).toMatchObject({
      action: 'location.membership_source_changed',
      locationId: LOC,
      details: { from: 'none', to: 'glofox', via: 'integrations/glofox' },
    })
  })

  it("a Glofox save on a location already at 'glofox' does not touch membership_source", async () => {
    getCurrentUser.mockResolvedValue(OWNER)
    const { db, log } = makeDb({ location: liveGlofoxLocation() })
    createServerClient.mockReturnValue(db)
    await PUT(req({ branch_id: 'branch-abc' }), props(LOC, 'glofox'))
    expect(log.locationUpdates[0]).not.toHaveProperty('membership_source')
    expect(logAuditEvent).not.toHaveBeenCalled()
  })

  it("a save that leaves the slice EMPTY never selects glofox", async () => {
    getCurrentUser.mockResolvedValue(OWNER)
    const loc = liveGlofoxLocation()
    loc.membership_source = 'none'
    loc.settings.glofox = null
    const { db, log, locRow } = makeDb({ location: loc })
    createServerClient.mockReturnValue(db)
    await PUT(req({ branch_id: '', api_key: '' }), props(LOC, 'glofox'))
    expect(locRow.membership_source).toBe('none')
    expect(log.locationUpdates[0]).not.toHaveProperty('membership_source')
  })

  it("DELETE on a 'glofox' location puts it back on 'none' in the same update, with an audit row", async () => {
    getCurrentUser.mockResolvedValue(OWNER)
    const { db, log, locRow } = makeDb({
      location: liveGlofoxLocation(),
      channelConnections: [{ id: 'cc-g', location_id: LOC, platform: 'glofox', is_active: true, access_token: 'LIVE_KEY' }],
    })
    createServerClient.mockReturnValue(db)

    const res = await DELETE(req(), props(LOC, 'glofox'))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(locRow.membership_source).toBe('none')
    expect(log.locationUpdates).toHaveLength(1)
    expect(log.locationUpdates[0]).toMatchObject({ membership_source: 'none', settings: expect.any(Object) })
    expect(body.data.membership_source).toBe('none')
    expect(logAuditEvent.mock.calls[0][0]).toMatchObject({
      action: 'location.membership_source_changed',
      details: { from: 'glofox', to: 'none', via: 'integrations/glofox' },
    })
  })

  it("DELETE on a location whose source is not glofox leaves membership_source alone", async () => {
    getCurrentUser.mockResolvedValue(OWNER)
    const loc = liveGlofoxLocation()
    loc.membership_source = 'none'
    const { db, log, locRow } = makeDb({ location: loc })
    createServerClient.mockReturnValue(db)
    await DELETE(req(), props(LOC, 'glofox'))
    expect(locRow.membership_source).toBe('none')
    expect(log.locationUpdates[0]).not.toHaveProperty('membership_source')
    expect(logAuditEvent).not.toHaveBeenCalled()
  })

  // The credential save/delete stays at ADMIN_ROLES (a manager may rotate a
  // key), but the SETTING is owner/master only (the dedicated route's gate):
  // a manager's save or disconnect never moves membership_source.
  it("a MANAGER saving complete Glofox credentials on a 'none' studio writes the slice but never selects glofox", async () => {
    getCurrentUser.mockResolvedValue(MANAGER)
    const loc = liveGlofoxLocation()
    loc.membership_source = 'none'
    const { db, log, locRow } = makeDb({ location: loc })
    createServerClient.mockReturnValue(db)

    const res = await PUT(req({ branch_id: 'branch-abc', api_key: 'FRESH', api_token: 'FRESH_T' }), props(LOC, 'glofox'))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(locRow.settings.glofox.api_key).toBe('FRESH')
    expect(locRow.membership_source).toBe('none')
    expect(log.locationUpdates).toHaveLength(1)
    expect(log.locationUpdates[0]).not.toHaveProperty('membership_source')
    expect(body.data.membership_source).toBe('none')
    expect(logAuditEvent).not.toHaveBeenCalled()
  })

  it("a MANAGER's DELETE on a 'glofox' studio clears the slice but leaves membership_source alone", async () => {
    getCurrentUser.mockResolvedValue(MANAGER)
    const { db, log, locRow, cc } = makeDb({
      location: liveGlofoxLocation(),
      channelConnections: [{ id: 'cc-g', location_id: LOC, platform: 'glofox', is_active: true, access_token: 'LIVE_KEY' }],
    })
    createServerClient.mockReturnValue(db)

    const res = await DELETE(req(), props(LOC, 'glofox'))
    expect(res.status).toBe(200)
    expect(locRow.settings.glofox).toBeNull()
    expect(cc[0].is_active).toBe(false)
    expect(locRow.membership_source).toBe('glofox')
    expect(log.locationUpdates).toHaveLength(1)
    expect(log.locationUpdates[0]).not.toHaveProperty('membership_source')
    expect(logAuditEvent).not.toHaveBeenCalled()
  })

  // "Connected" for the flip means COMPLETE credentials (branch id, API key,
  // API token), not "the slice holds any value": Hatch Street's first
  // trainer-names save must not put it on glofox/unconfigured.
  it("saving only trainer_names on a 'none' studio with no credentials does not select glofox", async () => {
    getCurrentUser.mockResolvedValue(OWNER)
    const loc = liveGlofoxLocation()
    loc.membership_source = 'none'
    loc.settings.glofox = null
    const { db, log, locRow } = makeDb({ location: loc })
    createServerClient.mockReturnValue(db)

    const res = await PUT(req({ trainer_names: { '0123456789abcdef01234567': 'Coach A' } }), props(LOC, 'glofox'))
    expect(res.status).toBe(200)
    expect(locRow.settings.glofox.trainer_names).toEqual({ '0123456789abcdef01234567': 'Coach A' })
    expect(locRow.membership_source).toBe('none')
    expect(log.locationUpdates[0]).not.toHaveProperty('membership_source')
    expect(logAuditEvent).not.toHaveBeenCalled()
  })

  it("a save with a branch id and API key but NO api_token does not select glofox either", async () => {
    getCurrentUser.mockResolvedValue(OWNER)
    const loc = liveGlofoxLocation()
    loc.membership_source = 'none'
    loc.settings.glofox = null
    const { db, locRow } = makeDb({ location: loc })
    createServerClient.mockReturnValue(db)
    await PUT(req({ branch_id: 'b', api_key: 'k' }), props(LOC, 'glofox'))
    expect(locRow.membership_source).toBe('none')
  })

  it('a non-membership provider (unifi) never touches membership_source', async () => {
    getCurrentUser.mockResolvedValue(MASTER)
    const loc = liveGlofoxLocation()
    loc.membership_source = 'none'
    const m = makeDb({ location: loc })
    createServerClient.mockReturnValue(m.db)
    await PUT(req({ host: 'https://x:12445', api_token: 'UNIFI_TOK' }), props(LOC, 'unifi'))
    expect(m.locRow.membership_source).toBe('none')
    expect(m.log.locationUpdates[0]).not.toHaveProperty('membership_source')
  })
})

// W1.M3a — membershipStateForPage caches each studio's answer 60 s per
// lambda instance. A successful write here that can MOVE that answer drops
// this instance's entry for the location: the flip (connect on 'none',
// disconnect on 'glofox'), or a credential write on a studio whose source
// IS glofox (configured <-> unconfigured, a manager's included). A failed
// write, a non-membership provider, or a Glofox write on a studio that is
// not on glofox and does not flip (state stays 'none') leaves it alone.
describe('W1.M3a cache — a write that moves the membership state resets it', () => {
  function noneStudio() {
    const loc = liveGlofoxLocation()
    loc.membership_source = 'none'
    return loc
  }

  it('the connect flip (owner, complete credentials, none → glofox) resets the location, after the write', async () => {
    getCurrentUser.mockResolvedValue(OWNER)
    const { db, log } = makeDb({ location: noneStudio() })
    createServerClient.mockReturnValue(db)
    let writesAtReset = null
    resetMembershipStateCache.mockImplementationOnce(() => { writesAtReset = log.locationUpdates.length })
    const res = await PUT(req({ branch_id: 'branch-abc', api_key: 'FRESH', api_token: 'FRESH_T' }), props(LOC, 'glofox'))
    expect(res.status).toBe(200)
    expect(resetMembershipStateCache).toHaveBeenCalledTimes(1)
    expect(resetMembershipStateCache).toHaveBeenCalledWith(LOC)
    expect(writesAtReset).toBe(1)
  })

  it('the disconnect flip (owner, glofox → none) resets the location', async () => {
    getCurrentUser.mockResolvedValue(OWNER)
    const { db } = makeDb({ location: liveGlofoxLocation() })
    createServerClient.mockReturnValue(db)
    const res = await DELETE(req(), props(LOC, 'glofox'))
    expect(res.status).toBe(200)
    expect(resetMembershipStateCache).toHaveBeenCalledTimes(1)
    expect(resetMembershipStateCache).toHaveBeenCalledWith(LOC)
  })

  it('a failed connect-flip write → 400, no reset and no audit row', async () => {
    getCurrentUser.mockResolvedValue(OWNER)
    const { db, log, locRow } = makeDb({ location: noneStudio(), locationUpdateError: { message: 'update refused' } })
    createServerClient.mockReturnValue(db)
    const res = await PUT(req({ branch_id: 'branch-abc', api_key: 'FRESH', api_token: 'FRESH_T' }), props(LOC, 'glofox'))
    expect(res.status).toBe(400)
    expect(log.locationUpdates[0]).toMatchObject({ membership_source: 'glofox' })
    expect(locRow.membership_source).toBe('none')
    expect(resetMembershipStateCache).not.toHaveBeenCalled()
    expect(logAuditEvent).not.toHaveBeenCalled()
  })

  it('a failed disconnect-flip write → 400, no reset', async () => {
    getCurrentUser.mockResolvedValue(OWNER)
    const { db } = makeDb({ location: liveGlofoxLocation(), locationUpdateError: { message: 'update refused' } })
    createServerClient.mockReturnValue(db)
    const res = await DELETE(req(), props(LOC, 'glofox'))
    expect(res.status).toBe(400)
    expect(resetMembershipStateCache).not.toHaveBeenCalled()
  })

  it("a credential save on a studio already on glofox resets (configured/unconfigured can move), with no flip", async () => {
    getCurrentUser.mockResolvedValue(MANAGER)
    const { db, log } = makeDb({ location: liveGlofoxLocation() })
    createServerClient.mockReturnValue(db)
    await PUT(req({ api_key: 'ROTATED' }), props(LOC, 'glofox'))
    expect(log.locationUpdates[0]).not.toHaveProperty('membership_source')
    expect(resetMembershipStateCache).toHaveBeenCalledWith(LOC)
  })

  it("a manager's DELETE on a glofox studio (no flip, credentials cleared) resets", async () => {
    getCurrentUser.mockResolvedValue(MANAGER)
    const { db } = makeDb({ location: liveGlofoxLocation() })
    createServerClient.mockReturnValue(db)
    await DELETE(req(), props(LOC, 'glofox'))
    expect(resetMembershipStateCache).toHaveBeenCalledWith(LOC)
  })

  it("no-ops for the state: a manager's Glofox save on a 'none' studio, and an incomplete owner save, never reset", async () => {
    getCurrentUser.mockResolvedValue(MANAGER)
    const m1 = makeDb({ location: noneStudio() })
    createServerClient.mockReturnValue(m1.db)
    await PUT(req({ branch_id: 'branch-abc', api_key: 'FRESH', api_token: 'FRESH_T' }), props(LOC, 'glofox'))

    getCurrentUser.mockResolvedValue(OWNER)
    const loc = noneStudio()
    loc.settings.glofox = null
    const m2 = makeDb({ location: loc })
    createServerClient.mockReturnValue(m2.db)
    await PUT(req({ branch_id: 'b', api_key: 'k' }), props(LOC, 'glofox'))

    expect(m1.locRow.membership_source).toBe('none')
    expect(m2.locRow.membership_source).toBe('none')
    expect(resetMembershipStateCache).not.toHaveBeenCalled()
  })

  it('a non-membership provider (unifi) never resets, even on a glofox studio', async () => {
    getCurrentUser.mockResolvedValue(MASTER)
    const m = makeDb({ location: liveGlofoxLocation() })
    createServerClient.mockReturnValue(m.db)
    const res = await PUT(req({ host: 'https://x:12445', api_token: 'UNIFI_TOK' }), props(LOC, 'unifi'))
    expect(res.status).toBe(200)
    expect(resetMembershipStateCache).not.toHaveBeenCalled()
  })
})

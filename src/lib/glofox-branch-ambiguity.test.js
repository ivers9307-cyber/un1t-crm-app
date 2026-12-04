// The Glofox webhook finds its studio (and the secret it verifies with) by the
// payload's branch id. When more than one studio holds that id the lookup is
// an ERROR, never either studio: the webhook then answers 503 and checks the
// signature against nobody's secret.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'

vi.mock('@/lib/log', async (importOriginal) => ({ ...(await importOriginal()), logError: vi.fn(), logWarn: vi.fn() }))

import { logError } from '@/lib/log'
import { readGlofoxCredentialsByBranchId } from './glofox.js'
import { findGlofoxConfigByBranchId, glofoxBranchHeldElsewhere } from './connection-registry.js'

const L_OWNER = 'a0000000-0000-0000-0000-000000000001'
const L_CLAIMER = 'b0000000-0000-0000-0000-000000000002'

const row = (id, locationId, secret, over = {}) => ({
  id, location_id: locationId, platform: 'glofox', status: 'connected', is_active: true,
  external_account_id: 'BR1', access_token: `key-${secret}`, app_secret: secret, config: {}, ...over,
})
const OWNER_ROW = row('c0000000-0000-0000-0000-0000000000a1', L_OWNER, 'owner-secret')
const CLAIMER_ROW = row('c0000000-0000-0000-0000-0000000000b1', L_CLAIMER, 'claimer-secret')

// A locations double for the legacy containment query, awaited after .limit().
function legacyOnlyDb(locations) {
  return {
    from(table) {
      const answer = table === 'locations' ? { data: locations, error: null } : { data: [], error: null }
      let take = null
      const b = {
        select: () => b, eq: () => b, neq: () => b, filter: () => b, contains: () => b,
        limit: (n) => { take = n; return b },
        then: (resolve, reject) => Promise.resolve({ ...answer, data: take ? answer.data.slice(0, take) : answer.data }).then(resolve, reject),
      }
      return b
    },
  }
}

beforeEach(() => vi.clearAllMocks())

describe('readGlofoxCredentialsByBranchId: a branch id two studios hold', () => {
  for (const [label, rows] of [['owner row first', [OWNER_ROW, CLAIMER_ROW]], ['claimer row first', [CLAIMER_ROW, OWNER_ROW]]]) {
    it(`answers an error and nobody's secret (${label})`, async () => {
      const db = createFakeDb({ tables: { channel_connections: rows } })
      const out = await readGlofoxCredentialsByBranchId(db, 'BR1')
      expect(out.creds).toBeNull()
      expect(out.error).toBeTruthy()
      expect(logError).toHaveBeenCalled()
      // The legacy lookup is not a way round the refusal.
      expect(db.calls.some((c) => c.table === 'locations')).toBe(false)
    })
  }

  it('one active holder answers as before (an inactive second row does not count)', async () => {
    const db = createFakeDb({ tables: { channel_connections: [OWNER_ROW, { ...CLAIMER_ROW, is_active: false }] } })
    const out = await readGlofoxCredentialsByBranchId(db, 'BR1')
    expect(out.error).toBeNull()
    expect(out.creds).toMatchObject({ locationId: L_OWNER, webhookSecret: 'owner-secret' })
  })

  it('two studios holding it in their legacy settings is an error too', async () => {
    const db = legacyOnlyDb([
      { id: L_OWNER, settings: { glofox: { branch_id: 'BR1', webhook_secret: 'owner-secret' } } },
      { id: L_CLAIMER, settings: { glofox: { branch_id: 'BR1', webhook_secret: 'claimer-secret' } } },
    ])
    const out = await readGlofoxCredentialsByBranchId(db, 'BR1')
    expect(out.creds).toBeNull()
    expect(out.error).toBeTruthy()
  })

  it('one legacy holder answers as before', async () => {
    const db = legacyOnlyDb([{ id: L_OWNER, settings: { glofox: { branch_id: 'BR1', webhook_secret: 'owner-secret' } } }])
    const out = await readGlofoxCredentialsByBranchId(db, 'BR1')
    expect(out).toMatchObject({ creds: { locationId: L_OWNER, webhookSecret: 'owner-secret' }, error: null })
  })
})

describe('findGlofoxConfigByBranchId', () => {
  it('answers { ambiguous: true } for two active holders', async () => {
    const db = createFakeDb({ tables: { channel_connections: [OWNER_ROW, CLAIMER_ROW] } })
    expect(await findGlofoxConfigByBranchId(db, 'BR1')).toEqual({ ambiguous: true })
  })
})

describe('glofoxBranchHeldElsewhere', () => {
  it('true when another studio holds the branch id in an active registry row', async () => {
    const db = createFakeDb({ tables: { channel_connections: [OWNER_ROW], locations: [] } })
    expect(await glofoxBranchHeldElsewhere(db, 'BR1', L_CLAIMER)).toEqual({ held: true, error: null })
  })
  it('true when another studio holds it only in its legacy settings', async () => {
    const db = createFakeDb({ tables: {
      channel_connections: [],
      locations: [{ id: L_OWNER, settings: { glofox: { branch_id: 'BR1' } } }],
    } })
    expect(await glofoxBranchHeldElsewhere(db, 'BR1', L_CLAIMER)).toEqual({ held: true, error: null })
  })
  it('false for the studio that already holds it, and for an id nobody holds', async () => {
    const db = createFakeDb({ tables: {
      channel_connections: [OWNER_ROW],
      locations: [{ id: L_OWNER, settings: { glofox: { branch_id: 'BR1' } } }],
    } })
    expect(await glofoxBranchHeldElsewhere(db, 'BR1', L_OWNER)).toEqual({ held: false, error: null })
    expect(await glofoxBranchHeldElsewhere(db, 'BR2', L_CLAIMER)).toEqual({ held: false, error: null })
  })
  it('a failed read is an error, never "not held"', async () => {
    const db = createFakeDb({
      tables: { channel_connections: [OWNER_ROW] },
      errors: { channel_connections: { select: { message: 'boom' } } },
    })
    const out = await glofoxBranchHeldElsewhere(db, 'BR1', L_CLAIMER)
    expect(out.held).toBe(false)
    expect(out.error).toBeTruthy()
  })
})

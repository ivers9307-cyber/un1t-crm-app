// RADAR-AGENT.0b — unit tests for channel connection pure helpers.
import { describe, it, expect, vi } from 'vitest'
import { createFakeDb } from '../../../tests/helpers/fake-db.js'
import {
  maskSecret,
  resolveLocationByExternalAccount,
  isFreshSecret,
  maskConnectionRow,
  buildConnectionPatch,
  SUPPORTED_PLATFORMS,
  isAgentEnabledForConnection,
  buildTokenRefreshPatch, isWrongInstagramToken } from './channels'

describe('maskSecret', () => {
  // SECFIX.3a (review S1) — it used to keep the last 6 characters as a hint;
  // a mask now carries presence only, never a character of the value.
  it('masks a long secret fully: no tail hint', () => {
    expect(maskSecret('EAAB1234567890abcdef')).toBe('••••••')
  })
  it('fully masks short secrets', () => {
    expect(maskSecret('abc')).toBe('••••••')
  })
  it('returns null for empty', () => {
    expect(maskSecret('')).toBeNull()
    expect(maskSecret(null)).toBeNull()
  })
})

describe('isFreshSecret', () => {
  it('rejects blank and masked echoes', () => {
    expect(isFreshSecret('')).toBe(false)
    expect(isFreshSecret('   ')).toBe(false)
    expect(isFreshSecret('••••••abcdef')).toBe(false)
    expect(isFreshSecret(null)).toBe(false)
  })
  it('accepts a real new value', () => {
    expect(isFreshSecret('EAAB-real-token')).toBe(true)
  })
})

describe('maskConnectionRow', () => {
  it('masks every secret field and adds has_ flags', () => {
    const row = {
      id: '1', platform: 'instagram', access_token: 'tok-1234567890', app_secret: null, page_id: 'P1',
    }
    const out = maskConnectionRow(row)
    expect(out.access_token).toBe('••••••')
    expect(out.has_access_token).toBe(true)
    expect(out.app_secret).toBeNull()
    expect(out.has_app_secret).toBe(false)
    expect(out.page_id).toBe('P1') // non-secret untouched
  })

  // SECFIX.3a (review S1) — the registry keeps a Glofox connection's
  // api_token (and anything else not mapped to a column) in `config`, and the
  // mask used to look only at the two top-level columns, so GET …/channels
  // returned it in clear.
  it('masks every secret-named key inside config, at any depth (the mig 647 rule)', () => {
    const row = {
      id: 'g1', platform: 'glofox', external_account_id: 'branch-1',
      access_token: 'SYNTH-GLOFOX-KEY-123456', app_secret: 'SYNTH-GLOFOX-WEBHOOK-654321',
      config: {
        api_token: 'SYNTH-GLOFOX-TOKEN-abcdef', namespace: 'ns-1', trial_plan_code: 'T1',
        nested: { client_secret: 'SYNTH-NESTED', label: 'kept' },
        list: [{ api_key: 'SYNTH-LIST' }],
        blank: '',
      },
    }
    const out = maskConnectionRow(row)
    expect(JSON.stringify(out)).not.toMatch(/SYNTH|123456|654321|abcdef/)
    expect(out.access_token).toBe('••••••')
    expect(out.app_secret).toBe('••••••')
    expect(out.has_access_token).toBe(true)
    expect(out.has_app_secret).toBe(true)
    expect(out.config).toEqual({
      api_token: '••••••', namespace: 'ns-1', trial_plan_code: 'T1',
      nested: { client_secret: '••••••', label: 'kept' },
      list: [{ api_key: '••••••' }],
      blank: '',
    })
    expect(row.config.api_token).toBe('SYNTH-GLOFOX-TOKEN-abcdef') // input untouched
  })

  it('leaves a config with no secret alone, and passes null through', () => {
    const row = { id: 'b1', platform: 'bca', access_token: null, config: { send_from: 'a@example.com' } }
    expect(maskConnectionRow(row).config).toBe(row.config)
    expect(maskConnectionRow(null)).toBeNull()
  })
})

describe('buildConnectionPatch', () => {
  it('copies non-secret fields when present', () => {
    const p = buildConnectionPatch({ platform: 'instagram', page_id: 'P1', label: 'Stillorgan IG' })
    expect(p).toEqual({ platform: 'instagram', page_id: 'P1', label: 'Stillorgan IG' })
  })
  it('omits secrets that are blank or masked echoes', () => {
    const p = buildConnectionPatch({ access_token: '••••••567890', app_secret: '' })
    expect(p.access_token).toBeUndefined()
    expect(p.app_secret).toBeUndefined()
  })
  it('includes secrets only when fresh, trimmed', () => {
    const p = buildConnectionPatch({ access_token: '  EAAB-new  ' })
    expect(p.access_token).toBe('EAAB-new')
  })
  it('ignores unknown fields', () => {
    const p = buildConnectionPatch({ hacker: 'x', is_active: false })
    expect(p.hacker).toBeUndefined()
    expect(p.is_active).toBe(false)
  })
  it('passes agent_enabled through the default fields', () => {
    const p = buildConnectionPatch({ agent_enabled: true })
    expect(p.agent_enabled).toBe(true)
  })
  it('fresh access token nulls the mig-408 lifecycle stamps', () => {
    const p = buildConnectionPatch({ access_token: 'IGAA-fresh' })
    expect(p.access_token).toBe('IGAA-fresh')
    expect(p.token_expires_at).toBe(null)
    expect(p.token_refreshed_at).toBe(null)
  })
  it('fresh access token clears a stale auth error (the old error described the old token)', () => {
    const p = buildConnectionPatch({ access_token: 'IGAA-fresh' })
    expect(p.status).toBe('connected')
    expect(p.last_error).toBe(null)
  })
  it('a save without a fresh token leaves status/last_error alone', () => {
    const p = buildConnectionPatch({ label: 'x', access_token: '••••••567890' })
    expect('status' in p).toBe(false)
    expect('last_error' in p).toBe(false)
  })
  it('no fresh token → lifecycle stamps untouched', () => {
    const p = buildConnectionPatch({ label: 'x', access_token: '••••••567890' })
    expect('token_expires_at' in p).toBe(false)
    expect('token_refreshed_at' in p).toBe(false)
  })
})

describe('SUPPORTED_PLATFORMS', () => {
  it('covers instagram + messenger', () => {
    expect(SUPPORTED_PLATFORMS).toContain('instagram')
    expect(SUPPORTED_PLATFORMS).toContain('messenger')
  })
})

describe('isAgentEnabledForConnection', () => {
  it('null/undefined connection → false (default closed)', () => {
    expect(isAgentEnabledForConnection(null)).toBe(false)
    expect(isAgentEnabledForConnection(undefined)).toBe(false)
  })
  it('agent_enabled false or missing → false', () => {
    expect(isAgentEnabledForConnection({})).toBe(false)
    expect(isAgentEnabledForConnection({ agent_enabled: false })).toBe(false)
  })
  it('agent_enabled true → true', () => {
    expect(isAgentEnabledForConnection({ agent_enabled: true })).toBe(true)
  })
})

describe('buildTokenRefreshPatch', () => {
  const NOW = new Date('2026-07-18T12:00:00Z')
  it('valid refresh response → token + refreshed_at + expires_at', () => {
    const p = buildTokenRefreshPatch({ access_token: 'IGAAX-new', token_type: 'bearer', expires_in: 5184000 }, NOW)
    expect(p.access_token).toBe('IGAAX-new')
    expect(p.token_refreshed_at).toBe('2026-07-18T12:00:00.000Z')
    expect(p.token_expires_at).toBe(new Date(NOW.getTime() + 5184000 * 1000).toISOString())
  })
  it('missing/empty token → null (never clobber a stored token)', () => {
    expect(buildTokenRefreshPatch(null, NOW)).toBe(null)
    expect(buildTokenRefreshPatch({}, NOW)).toBe(null)
    expect(buildTokenRefreshPatch({ access_token: '' }, NOW)).toBe(null)
    expect(buildTokenRefreshPatch({ error: { message: 'expired' } }, NOW)).toBe(null)
  })
  it('unparseable expires_in → token saved, expires_at null', () => {
    const p = buildTokenRefreshPatch({ access_token: 'IGAAX-new', expires_in: 'soon' }, NOW)
    expect(p.access_token).toBe('IGAAX-new')
    expect(p.token_expires_at).toBe(null)
  })
})

// W0.14 — a failed channel_connections read must THROW, not read as
// "unmatched account". The Instagram webhook has already claimed the
// per-message dedup row by the time this runs, so a swallowed error
// turned a DB blip into permanent message loss (Meta's retry was a no-op).
describe('resolveLocationByExternalAccount', () => {
  // The lookup is .select().eq()x3.limit(2), awaited: a list of at most two rows.
  function fakeDb(result) {
    const b = {}
    for (const m of ['select', 'eq', 'limit']) b[m] = vi.fn(() => b)
    b.then = (resolve, reject) => Promise.resolve(result).then(resolve, reject)
    return { from: vi.fn(() => b), builder: b }
  }

  it('throws on a query error (never "unmatched")', async () => {
    const db = fakeDb({ data: null, error: { message: 'boom' } })
    await expect(resolveLocationByExternalAccount('instagram', 'acct-1', db))
      .rejects.toThrow(/lookup failed/)
  })

  it('resolves null when no active row matches', async () => {
    const db = fakeDb({ data: [], error: null })
    await expect(resolveLocationByExternalAccount('instagram', 'acct-1', db)).resolves.toBeNull()
    expect(db.from).toHaveBeenCalledWith('channel_connections')
    expect(db.builder.eq).toHaveBeenCalledWith('platform', 'instagram')
    expect(db.builder.eq).toHaveBeenCalledWith('external_account_id', 'acct-1')
    expect(db.builder.eq).toHaveBeenCalledWith('is_active', true)
  })

  it('resolves { locationId, connection } for a matching row', async () => {
    const row = { id: 'conn-1', location_id: 'loc-1', platform: 'instagram', external_account_id: 'acct-1' }
    const db = fakeDb({ data: [row], error: null })
    await expect(resolveLocationByExternalAccount('instagram', 'acct-1', db))
      .resolves.toEqual({ locationId: 'loc-1', connection: row })
  })

  it('short-circuits to null on missing inputs without touching the DB', async () => {
    const db = fakeDb({ data: [], error: null })
    await expect(resolveLocationByExternalAccount('instagram', '', db)).resolves.toBeNull()
    await expect(resolveLocationByExternalAccount('', 'acct-1', db)).resolves.toBeNull()
    expect(db.from).not.toHaveBeenCalled()
  })

  // Two active rows hold the id: neither is the answer, whatever order the
  // database returns them in.
  it('answers { ambiguous: true }, never either studio, when two active connections hold the id', async () => {
    const rowA = { id: 'conn-a', location_id: 'loc-a', platform: 'instagram', external_account_id: 'acct-1', is_active: true }
    const rowB = { id: 'conn-b', location_id: 'loc-b', platform: 'instagram', external_account_id: 'acct-1', is_active: true }
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      for (const tables of [[rowA, rowB], [rowB, rowA]]) {
        const db = createFakeDb({ tables: { channel_connections: tables } })
        const out = await resolveLocationByExternalAccount('instagram', 'acct-1', db)
        expect(out).toEqual({ ambiguous: true })
      }
      expect(errSpy).toHaveBeenCalled()
    } finally {
      errSpy.mockRestore()
    }
  })

  it('an inactive second holder does not make the id ambiguous', async () => {
    const db = createFakeDb({ tables: { channel_connections: [
      { id: 'conn-a', location_id: 'loc-a', platform: 'instagram', external_account_id: 'acct-1', is_active: true },
      { id: 'conn-b', location_id: 'loc-b', platform: 'instagram', external_account_id: 'acct-1', is_active: false },
    ] } })
    const out = await resolveLocationByExternalAccount('instagram', 'acct-1', db)
    expect(out.locationId).toBe('loc-a')
  })
})

describe('isWrongInstagramToken (IGQUIET.1)', () => {
  it('refuses only a fresh Facebook token on Instagram', () => {
    expect(isWrongInstagramToken('instagram', ' EAAsynthetic ')).toBe(true)
    expect(isWrongInstagramToken('instagram', 'IGAAsynthetic')).toBe(false)
    expect(isWrongInstagramToken('instagram', 'IGAFsynthetic')).toBe(false)
    expect(isWrongInstagramToken('instagram', '••••••')).toBe(false)
    expect(isWrongInstagramToken('instagram', undefined)).toBe(false)
    expect(isWrongInstagramToken('messenger', 'EAAsynthetic')).toBe(false)
  })
})

// MCP.1 — jwtClientId reads the OAuth `client_id` claim off a JWT payload
// without verifying it (edge-safe). The proxy uses it only to REFUSE such a
// token on every /api route but /api/mcp; the route verifies it properly.

import { describe, it, expect, vi } from 'vitest'
import { jwtClientId, cookieSessionUser } from './oauth-token-edge.js'

const mk = (payload) => `h.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.s`

describe('jwtClientId', () => {
  it('reads client_id off a JWT payload', () => {
    expect(jwtClientId(mk({ sub: 'u1', client_id: 'abc' }))).toBe('abc')
  })

  it('answers null for a session JWT, a unitk_ key, garbage and empty', () => {
    expect(jwtClientId(mk({ sub: 'u1' }))).toBeNull()
    expect(jwtClientId('unitk_' + '1'.repeat(40))).toBeNull()
    expect(jwtClientId('not.a.jwt.at.all')).toBeNull()
    expect(jwtClientId('')).toBeNull()
  })

  it('answers null for a non-string or empty client_id and non-string input', () => {
    expect(jwtClientId(mk({ client_id: '' }))).toBeNull()
    expect(jwtClientId(mk({ client_id: 5 }))).toBeNull()
    expect(jwtClientId(mk({ client_id: null }))).toBeNull()
    expect(jwtClientId(undefined)).toBeNull()
    expect(jwtClientId(null)).toBeNull()
  })

  it('never throws on a malformed payload', () => {
    expect(jwtClientId('h.@@@.s')).toBeNull()
    expect(jwtClientId(`h.${Buffer.from('not json').toString('base64url')}.s`)).toBeNull()
    expect(jwtClientId(`h.${Buffer.from('[1]').toString('base64url')}.s`)).toBeNull()
    expect(jwtClientId(`h.${Buffer.from('null').toString('base64url')}.s`)).toBeNull()
  })
})

// MCPBEARER.1, the cookie path: the session is read once, and the token whose
// claims were read is the token Supabase Auth is asked about.
describe('cookieSessionUser', () => {
  const client = (session, user = { id: 'u1' }) => ({
    auth: {
      getSession: vi.fn(async () => ({ data: { session } })),
      getUser: vi.fn(async () => ({ data: { user } })),
    },
  })

  it('verifies the session\'s own token and answers its user', async () => {
    const token = mk({ sub: 'u1' })
    const sb = client({ access_token: token })
    expect(await cookieSessionUser(sb)).toEqual({ id: 'u1' })
    expect(sb.auth.getSession).toHaveBeenCalledTimes(1)
    expect(sb.auth.getUser.mock.calls).toEqual([[token]])
  })

  it('answers null for an OAuth-issued token and never asks about it', async () => {
    const sb = client({ access_token: mk({ sub: 'u1', client_id: 'abc' }) })
    expect(await cookieSessionUser(sb)).toBeNull()
    expect(sb.auth.getUser).not.toHaveBeenCalled()
  })

  it('answers null with no session, no token, or a token Supabase Auth refuses', async () => {
    for (const session of [null, undefined, {}, { access_token: '' }]) {
      const sb = client(session)
      expect(await cookieSessionUser(sb)).toBeNull()
      expect(sb.auth.getUser).not.toHaveBeenCalled()
    }
    expect(await cookieSessionUser(client({ access_token: mk({ sub: 'u1' }) }, null))).toBeNull()
  })
})

// Which address a public budget is charged to. The forwarding header can
// carry entries a caller wrote, so where the hosting platform reports the
// address it saw in a header of its own, that one is used: a caller must not
// be able to choose whose budget their requests spend.
import { describe, it, expect } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'
import { getClientIp } from './rate-limit.js'
import { penaliseInvalidToken } from './consent-token-guard.js'

const request = (headers) => new Request('http://localhost/x', { method: 'POST', headers })

describe('getClientIp', () => {
  it('uses the address the platform saw, not the first forwarded entry', () => {
    expect(getClientIp(request({
      'x-vercel-forwarded-for': '203.0.113.9',
      'x-forwarded-for': '198.51.100.7, 203.0.113.9',
    }))).toBe('203.0.113.9')
  })

  it('reads the first entry of the platform header and trims it', () => {
    expect(getClientIp(request({ 'x-vercel-forwarded-for': ' 203.0.113.9 , 192.0.2.1' }))).toBe('203.0.113.9')
  })

  it('falls back to the forwarding header, then x-real-ip, where the platform header is absent (local development)', () => {
    expect(getClientIp(request({ 'x-forwarded-for': '198.51.100.7, 203.0.113.9' }))).toBe('198.51.100.7')
    expect(getClientIp(request({ 'x-vercel-forwarded-for': '  ', 'x-forwarded-for': '198.51.100.7' }))).toBe('198.51.100.7')
    expect(getClientIp(request({ 'x-real-ip': '192.0.2.1' }))).toBe('192.0.2.1')
    expect(getClientIp(request({}))).toBe('unknown')
  })
})

describe('the invalid-token budget of the consent pages', () => {
  // The limiter's own rule: one counter per key and window.
  function limiterDb() {
    const buckets = new Map()
    return createFakeDb({
      rpc: {
        rate_limit_hit: ({ p_key, p_window_start }) => {
          const k = `${p_key}|${p_window_start}`
          buckets.set(k, (buckets.get(k) || 0) + 1)
          return buckets.get(k)
        },
      },
    })
  }

  it('is charged to the caller the platform saw, whatever address the caller wrote first', async () => {
    const db = limiterDb()
    const caller = { 'x-vercel-forwarded-for': '203.0.113.9', 'x-forwarded-for': '198.51.100.7, 203.0.113.9' }
    for (let i = 0; i < 20; i++) await penaliseInvalidToken(db, 'unsubscribe', getClientIp(request(caller)))

    // The address the caller wrote still has its whole budget; the caller has none.
    const other = { 'x-vercel-forwarded-for': '198.51.100.7', 'x-forwarded-for': '198.51.100.7' }
    expect(await penaliseInvalidToken(db, 'unsubscribe', getClientIp(request(other)))).toMatchObject({ allowed: true, remaining: 19 })
    expect((await penaliseInvalidToken(db, 'unsubscribe', getClientIp(request(caller)))).allowed).toBe(false)
  })
})

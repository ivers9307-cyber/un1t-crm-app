import { describe, it, expect, vi, beforeEach } from 'vitest'

// Schema-only regression tests — the modal sends `reason: null` for a
// blank Reason field, and .optional() rejected that (live 400 on every
// empty-reason override, 2026-07-31). validateBody uses safeParse on
// this schema, so pinning the schema pins the route's validation gate.
vi.mock('@/lib/auth', () => ({ getCurrentUser: vi.fn(), assertLocationAccess: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ createServerClient: vi.fn() }))
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: vi.fn(async () => ({ allowed: true })), rateLimitResponse: vi.fn() }))
vi.mock('@supabase/supabase-js', () => ({ createClient: vi.fn() }))

import { createClient } from '@supabase/supabase-js'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import { validatePasswordComplexity } from '@/lib/schemas'
import { fakeDb } from '@/lib/time-off.test-helpers'
import { PasswordOverrideSchema, POST } from './route'

const base = { targetType: 'staff', targetId: 'prof-1', generateRandom: true }

describe('PasswordOverrideSchema — reason field', () => {
  it('accepts a null reason (blank field in the modal)', () => {
    expect(PasswordOverrideSchema.safeParse({ ...base, reason: null }).success).toBe(true)
  })

  it('accepts an omitted reason', () => {
    expect(PasswordOverrideSchema.safeParse(base).success).toBe(true)
  })

  it('accepts a string reason and rejects a non-string one', () => {
    expect(PasswordOverrideSchema.safeParse({ ...base, reason: 'locked out' }).success).toBe(true)
    expect(PasswordOverrideSchema.safeParse({ ...base, reason: 123 }).success).toBe(false)
  })

  it('accepts undefined newPassword alongside generateRandom (the modal shape)', () => {
    expect(PasswordOverrideSchema.safeParse({ ...base, newPassword: undefined, reason: null }).success).toBe(true)
  })
})

// A password drawn freely from a mixed alphabet has no digit or no symbol about
// one time in four, and Supabase then refuses the change.
describe('POST — the generated password always meets the Supabase policy', () => {
  const updateUserById = vi.fn(async () => ({ error: null }))

  beforeEach(() => {
    updateUserById.mockClear()
    getCurrentUser.mockResolvedValue({ id: 'master-1', role: 'master', isMaster: true })
    createServerClient.mockReturnValue(fakeDb((q) => {
      if (q.table === 'profiles') return { data: { id: 'prof-1', full_name: 'Test Coach', role: 'staff' }, error: null }
      if (q.table === 'profile_locations') return { data: [], error: null }
      return { data: null, error: null }
    }))
    createClient.mockReturnValue({ auth: { admin: { updateUserById, signOut: vi.fn(async () => ({})) } } })
  })

  it('has all four character classes on every one of 200 resets, and returns the one it set', async () => {
    for (let i = 0; i < 200; i++) {
      const res = await POST(new Request('http://localhost/api/admin/password-override', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(base),
      }))
      expect(res.status).toBe(200)
      const { password } = await res.json()
      expect(updateUserById.mock.calls[i]).toEqual(['prof-1', { password }])
      expect(validatePasswordComplexity(password)).toBeNull()
      expect(password).toHaveLength(16)
    }
  })
})

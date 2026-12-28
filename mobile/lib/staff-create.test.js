import { describe, it, expect } from 'vitest'
import { NEW_STAFF_ROLES, NewStaffSchema } from './staff-create.js'
import { locationRoleSchema } from '../../src/lib/schemas.js'

const person = { full_name: 'Coach Example', email: 'coach@example.test', employment_type: 'fte' }

describe('the New staff form', () => {
  it.each(NEW_STAFF_ROLES.map((r) => r.key))('accepts the %s role it offers', (role) => {
    expect(NewStaffSchema.safeParse({ ...person, role }).success).toBe(true)
  })

  it('offers exactly the roles the create route takes', () => {
    expect(NEW_STAFF_ROLES.map((r) => r.key).sort()).toEqual([...locationRoleSchema.options].sort())
  })

  it('refuses a role it does not offer', () => {
    expect(NewStaffSchema.safeParse({ ...person, role: 'master' }).success).toBe(false)
  })
})

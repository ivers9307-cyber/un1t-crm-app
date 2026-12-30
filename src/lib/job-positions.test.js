// ONBOARD.2 — a position fills in access; it never widens what the studio gives.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { hydratePermissions, WEB_PERMISSIONS, MOBILE_PERMISSIONS } from '@shared/permissions'
import { JOB_POSITIONS, JOB_POSITION_KEYS, jobTitleOf, positionPermissions } from './job-positions.js'
import { MASTER_ASSIGNABLE_ROLES } from './schemas.js'
import { withJobTitle, profileVariables } from './contracts.js'
import { buildAssignmentRow } from './staff-write.js'

const base = (role) => hydratePermissions(null, role, null)
const onKeys = (o) => Object.entries(o).filter(([, v]) => v === true).map(([k]) => k).sort()

describe('job positions', () => {
  it('match the database list, and each has a role that can be given', () => {
    const sql = readFileSync('supabase/migrations/935_staff_job_position.sql', 'utf8').match(/CHECK \(position IN \(([^)]*)\)/)[1]
    expect(sql.split(',').map((s) => s.trim().replace(/'/g, '')).sort()).toEqual([...JOB_POSITION_KEYS].sort())
    for (const p of JOB_POSITIONS) expect(MASTER_ASSIGNABLE_ROLES).toContain(p.role)
    expect(jobTitleOf('studio_manager')).toBe('Studio manager')
    expect(jobTitleOf('nope')).toBe(null)
  })

  it('only a cleaner gets less than the role, with no customers, and every key it names is real', () => {
    expect(positionPermissions('coach', 'staff', base('staff'))).toEqual(base('staff'))
    const c = positionPermissions('cleaner', 'staff', base('staff'))
    expect(onKeys(c)).toEqual(['dashboard_personal', 'schedule'])
    expect(c.mobile).toMatchObject({ schedule: true, time_off: true, contracts: true, contacts: false })
    for (const k of onKeys(c)) expect(WEB_PERMISSIONS.map((p) => p.key)).toContain(k)
    for (const k of onKeys(c.mobile)) expect(MOBILE_PERMISSIONS.map((p) => p.key)).toContain(k)
    // Given a bigger role by hand: that role, whole.
    expect(positionPermissions('cleaner', 'manager', base('manager'))).toEqual(base('manager'))
  })

  it('never turns on what the studio has off for the role', () => {
    const tpl = hydratePermissions(null, 'staff', { schedule: false, mobile: { time_off: false } })
    const c = positionPermissions('cleaner', 'staff', tpl)
    expect([c.schedule, c.mobile.time_off]).toEqual([false, false])
  })
})

describe('saving a position', () => {
  const row = (assignment, priorPosition) => buildAssignmentRow({ id: 'p', assignment: { location_id: 'a', ...assignment }, wantsDoor: false, unifiUserId: null, syncedAt: null, priorPosition })
  it('sent is written, not sent is left, and a role moved from the phone clears a job that no longer fits', () => {
    expect(row({ role: 'staff', position: 'cleaner' }).position).toBe('cleaner')
    expect(row({ role: 'staff', position: null }).position).toBe(null)
    expect('position' in row({ role: 'staff' }, { role: 'staff', position: 'cleaner' })).toBe(false)
    // A coach the form gave manager access keeps the job on a later phone save.
    expect('position' in row({ role: 'manager' }, { role: 'manager', position: 'coach' })).toBe(false)
    expect(row({ role: 'manager' }, { role: 'staff', position: 'coach' }).position).toBe(null)
  })
})

describe('the contract job title', () => {
  const person = { full_name: 'Sol Sample', profile_locations: [
    { location_id: 'a', is_default: true, position: 'head_coach', location: { organization_id: 'o1' } },
    { location_id: 'b', position: 'cleaner', location: { organization_id: 'o2' } }] }
  it('is the job at the studio the contract is issued at', () => {
    expect(profileVariables(withJobTitle(person, { organization_id: 'o2' })).job_title).toBe('Cleaner')
    expect(profileVariables(withJobTitle(person, { organization_id: 'o1' })).job_title).toBe('Head coach')
    expect(profileVariables(withJobTitle(person, null, { locationId: 'b' })).job_title).toBe('Cleaner')
  })
  it('is left out when no job is said, so the template still asks', () => {
    expect('job_title' in profileVariables(withJobTitle({ profile_locations: [{ location_id: 'a' }] }, null))).toBe(false)
  })
})

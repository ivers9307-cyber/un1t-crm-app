// INCPLAN.1 — the dashboard's tab strip: "My plan" shows only when the caller has a plan to see.
import { describe, it, expect } from 'vitest'
import { visibleSegments } from './dashboard-segments'

const user = { role: 'staff', permissions: {} }

describe('visibleSegments', () => {
  it('has no My plan tab for a user with no visible plan', () => {
    const ids = visibleSegments(user, { hasVisiblePlan: false, canSee: () => true }).map((s) => s.id)
    expect(ids).not.toContain('plan')
  })

  it('has the My plan tab for a user with a visible plan', () => {
    const ids = visibleSegments(user, { hasVisiblePlan: true, canSee: () => false }).map((s) => s.id)
    expect(ids).toEqual(['plan'])
  })

  it('still filters the permission tabs', () => {
    const ids = visibleSegments(user, { hasVisiblePlan: false, canSee: (u, perm) => perm === 'dashboard_studio' }).map((s) => s.id)
    expect(ids).toEqual(['studio'])
  })
})

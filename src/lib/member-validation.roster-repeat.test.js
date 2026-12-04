// One member, one head. The member rate and a members-only place belong to a
// person, so a member's email earns them for the first roster entry that uses
// it and for no other entry on the same roster.
import { describe, it, expect, vi } from 'vitest'
import { createFakeDb } from '../../tests/helpers/fake-db.js'

vi.mock('./log', () => ({ logWarn: vi.fn(), logError: vi.fn() }))

import { validateTeamRoster, computeTeamPricing } from './member-validation'

const ORG = 'b0000000-0000-4000-8000-000000000001'
const LOC = 'a0000000-0000-4000-8000-000000000001'
const M1 = 'c0000000-0000-4000-8000-000000000001'
const M2 = 'c0000000-0000-4000-8000-000000000002'
const RACE = { member_pricing_enabled: true, member_fee_cents: 1000, non_member_fee_cents: 3000 }

const makeDb = () => createFakeDb({
  tables: {
    locations: [{ id: LOC, organization_id: ORG, is_host_anchor: false }],
    contacts: [
      { id: M1, email: 'm@example.test', first_name: 'Testfirst', pipeline_stage_slug: 'member', location_id: LOC },
      { id: M2, email: 'n@example.test', first_name: 'Other', pipeline_stage_slug: 'member', location_id: LOC },
      { id: 'c0000000-0000-4000-8000-000000000003', email: 'lead@example.test', first_name: 'Lead', pipeline_stage_slug: 'new_lead', location_id: LOC },
    ],
    contact_studios: [],
  },
})
const roster = (...emails) => emails.map((email, i) => ({ name: `Person ${i + 1}`, email }))

describe('validateTeamRoster: a member\'s email counts for one head', () => {
  it('one member email repeated across the roster verifies once', async () => {
    const validated = await validateTeamRoster({ db: makeDb(), members: roster('m@example.test', 'm@example.test', 'm@example.test'), locationId: LOC })

    expect(validated.map((m) => m.is_member)).toEqual([true, false, false])
    expect(validated.map((m) => m.member_contact_id)).toEqual([M1, null, null])
    expect(validated.map((m) => m.status)).toEqual(['verified', 'failed', 'failed'])
    // Each entry keeps the name and email it was given.
    expect(validated.map((m) => m.email)).toEqual(['m@example.test', 'm@example.test', 'm@example.test'])

    expect(computeTeamPricing({ validatedRoster: validated, race: RACE })).toMatchObject({
      member_count: 1, non_member_count: 2, total_cents: 7000, team_composition: 'mixed',
    })
  })

  it('a different spelling of the same member\'s email is still the same member', async () => {
    const validated = await validateTeamRoster({ db: makeDb(), members: roster('m@example.test', 'M@Example.test', ' m@example.test '), locationId: LOC })
    expect(validated.map((m) => m.is_member)).toEqual([true, false, false])
  })

  it('different members each keep the member rate, wherever the repeat sits', async () => {
    const validated = await validateTeamRoster({ db: makeDb(), members: roster('lead@example.test', 'm@example.test', 'n@example.test', 'm@example.test'), locationId: LOC })
    expect(validated.map((m) => m.is_member)).toEqual([false, true, true, false])
    expect(computeTeamPricing({ validatedRoster: validated, race: RACE })).toMatchObject({ member_count: 2, non_member_count: 2, total_cents: 8000 })
  })

  it('a repeated non-member email and blank emails are unchanged', async () => {
    const validated = await validateTeamRoster({ db: makeDb(), members: [...roster('lead@example.test', 'lead@example.test'), { name: 'No email', email: null }], locationId: LOC })
    expect(validated.map((m) => m.status)).toEqual(['failed', 'failed', 'not_applicable'])
    expect(validated.every((m) => m.is_member === false)).toBe(true)
  })
})

// Shared fixtures for the incentive plan route tests (made-up ids and figures).
export const ORG_A = '00000000-0000-4000-8000-0000000000a1'
export const ORG_B = '00000000-0000-4000-8000-0000000000b1'
export const LOC_1 = '00000000-0000-4000-8000-000000000011'
export const LOC_2 = '00000000-0000-4000-8000-000000000012'
export const LOC_X = '00000000-0000-4000-8000-0000000000b2'
export const ME = '00000000-0000-4000-8000-000000000101'
export const OTHER = '00000000-0000-4000-8000-000000000102'
export const ADMIN = '00000000-0000-4000-8000-000000000103'
export const PLAN_1 = '00000000-0000-4000-8000-000000000201'
export const PLAN_2 = '00000000-0000-4000-8000-000000000202'
export const PLAN_B = '00000000-0000-4000-8000-000000000203'

export const LOCATIONS = [
  { id: LOC_1, organization_id: ORG_A },
  { id: LOC_2, organization_id: ORG_A },
]

export function person(over = {}) {
  return {
    id: ME,
    isMaster: false,
    profileRole: 'staff',
    role: 'staff',
    employment_type: 'fte',
    orgAdminOrgIds: [],
    locations: LOCATIONS,
    rolesByLocation: { [LOC_1]: 'staff', [LOC_2]: 'staff' },
    activeLocation: LOCATIONS[0],
    ...over,
  }
}
export const admin = (over = {}) => person({ id: ADMIN, orgAdminOrgIds: [ORG_A], ...over })

export const TERMS = {
  base: 4000,
  tiers: [
    { tier: 1, supplement: 200, thresholds: { [LOC_1]: 100, [LOC_2]: 80 } },
    { tier: 2, supplement: 400, thresholds: { [LOC_1]: 150, [LOC_2]: 120 } },
  ],
  kpi_max: 1000,
  kpis: [
    { key: 'churn', weight: 0.5, scope: 'per_studio_half', direction: 'lower_better', threshold: 6, target: 4, stretch: 2 },
    { key: 'attendance', weight: 0.5, scope: 'combined', direction: 'higher_better', threshold: 50, target: 60, stretch: 70 },
  ],
}

export const planRow = (over = {}) => ({
  id: PLAN_1, organization_id: ORG_A, profile_id: ME, location_ids: [LOC_1, LOC_2], role_label: 'Head coach',
  starts_on: '2026-01-01', ends_on: null, status: 'active', created_by: ADMIN, ...over,
})
export const versionRow = (over = {}) => ({ id: '00000000-0000-4000-8000-000000000301', plan_id: PLAN_1, effective_from: '2026-01-01', terms: TERMS, ...over })

export const jsonReq = (url, body, method = 'POST') => new Request(`http://x${url}`, {
  method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
})
export const ctx = (id) => ({ params: Promise.resolve({ id }) })

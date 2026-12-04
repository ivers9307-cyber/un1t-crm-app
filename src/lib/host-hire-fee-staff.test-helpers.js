// HIREFEE.1 — fixtures for the staff venue hire fee routes
// (/api/hosts/[id]/hire-fees*, /api/hosts/[id]/hire-card): a signed-in staff
// member of the billing fixtures' organisation, or of another one.
// Fictional ids only.

import { ORG, HOST } from '@/lib/host-billing.test-helpers'

export const STAFF_USER_ID = '00000000-0000-4000-8000-0000000000a1'
export const OTHER_ORG = '00000000-0000-4000-8000-0000000000ab'

/** A staff member whose active studio role is `role`, in the fixtures' organisation unless `orgId` says otherwise. */
export const staffUser = (role = 'manager', orgId = ORG) => ({
  id: STAFF_USER_ID,
  role,
  isMaster: role === 'master',
  activeOrganization: { id: orgId },
  activeLocation: { id: '00000000-0000-4000-8000-0000000000b9', organization_id: orgId },
})

/** The route's second argument for /api/hosts/[id]/hire-fees/[feeId]/… */
export const feeParams = (feeId, hostId = HOST) => ({ params: Promise.resolve({ id: hostId, feeId }) })
export const hostParams = (hostId = HOST) => ({ params: Promise.resolve({ id: hostId }) })

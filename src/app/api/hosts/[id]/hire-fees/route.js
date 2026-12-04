// GET /api/hosts/[id]/hire-fees — HIREFEE.1
//
// A host's venue hire fees for the staff host settings screen, newest first,
// each with its state, decline reason, waive and refund record. Manager+
// (ADMIN_ROLES on the active role); the host is read in the caller's active
// organisation, so another organisation's host is 404.
//
// The card on file and the consent come with the host row (HOST_COLS); no
// Stripe customer or payment method id is returned here or there.
//
// 200 { success, data: { fees } }; 401; 403 below manager; 404 not this
// organisation's host.
import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { loadHostForOrg } from '@/lib/hosts'
import { HIRE_FEE_STAFF_ROLES, activeOrgId, listStaffHireFees } from '@/lib/host-hire-fee-staff'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const GATE = { permission: null, location: false, roles: [...HIRE_FEE_STAFF_ROLES], forbiddenMessage: 'Manager+ required' }

export const GET = withAuth(GATE, async ({ user, db, params }) => {
  const orgId = activeOrgId(user)
  if (!orgId) return NextResponse.json({ success: false, error: 'no_active_organization' }, { status: 400 })
  const host = await loadHostForOrg(db, params?.id, orgId)
  if (!host) return NextResponse.json({ success: false, error: 'Host not found' }, { status: 404 })

  const fees = await listStaffHireFees(db, host.id)
  return NextResponse.json({ success: true, data: { fees } })
})

// POST /api/staff/[id]/paper-contract { location_id } — an organisation admin says this person's
// contract was signed on paper, before the CRM had contracts (ONBOARD.8): theirs
// with the organisation of that studio, and no other. The
// Setup list and the contracts page then stop asking for one.
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { withAuth } from '@/lib/with-auth'
import { uuidLike } from '@/lib/validate'
import { isOrgAdmin } from '@/lib/org-admin'
import { isViewingAs } from '@/lib/my-setup'
import { loadActiveLinks } from '@/lib/staff-start-leave'
import { checkedWrite } from '@/lib/checked-write'
import { logAuditEvent } from '@/lib/audit'

export const runtime = 'nodejs'

const Body = z.object({ location_id: uuidLike })
const fail = (status, error) => NextResponse.json({ success: false, error }, { status })

export const POST = withAuth({ permission: null, location: false, schema: Body }, async ({ user, db, params, input, request }) => {
  const { id } = await params
  if (isViewingAs(user)) return fail(403, 'You cannot do this while viewing as somebody.')
  if (!uuidLike.safeParse(id).success) return fail(404, 'Not found')
  const links = await loadActiveLinks(db, 'profile_id', [id], ', location:locations!location_id(organization_id)')
  const link = links.find((l) => l.location_id === input.location_id)
  const orgId = link?.location?.organization_id
  if (!orgId || !isOrgAdmin(user, orgId) || user.id === id) return fail(404, 'Not found')
  const { data: setup, error } = await db.from('staff_setups').select('paper_contract_org_ids').eq('profile_id', id).eq('here_before', true).maybeSingle()
  if (error) return fail(502, 'Could not read their setup. Try again.')
  if (!setup) return fail(404, 'Not found')
  const saved = await checkedWrite('staff-setup', () => db.from('staff_setups').update({ paper_contract_org_ids: [...new Set([...(setup.paper_contract_org_ids || []), orgId])] })
    .eq('profile_id', id).eq('here_before', true).select('profile_id'), { message: 'paper contract not noted', expectRows: 1, meta: { profileId: id } })
  if (saved.error) return fail(500, 'That was not saved. Try again.')
  if (!saved.ok) return fail(404, 'Not found')
  await logAuditEvent({
    category: 'business', action: 'profile.contract_on_paper',
    actor: { id: user.id, full_name: user.full_name, email: user.email },
    target: { id, label: link.profiles.full_name, resource: `profiles/${id}` }, locationId: link.location_id, request,
  })
  return NextResponse.json({ success: true })
})

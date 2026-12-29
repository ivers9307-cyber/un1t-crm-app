// POST /api/staff/[id]/paper-contract — an organisation admin says this person's
// contract was signed on paper, before the CRM had contracts (ONBOARD.8). The
// Setup list and the contracts page then stop asking for one.
import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/with-auth'
import { uuidLike } from '@/lib/validate'
import { isOrgAdmin } from '@/lib/org-admin'
import { isViewingAs } from '@/lib/my-setup'
import { loadActiveLinks } from '@/lib/staff-start-leave'
import { checkedWrite } from '@/lib/checked-write'
import { logAuditEvent } from '@/lib/audit'

export const runtime = 'nodejs'

const fail = (status, error) => NextResponse.json({ success: false, error }, { status })

export const POST = withAuth({ permission: null, location: false }, async ({ user, db, params, request }) => {
  const { id } = await params
  if (isViewingAs(user)) return fail(403, 'You cannot do this while viewing as somebody.')
  if (!uuidLike.safeParse(id).success) return fail(404, 'Not found')
  const links = await loadActiveLinks(db, 'profile_id', [id], ', location:locations!location_id(organization_id)')
  const link = links.find((l) => isOrgAdmin(user, l.location?.organization_id))
  if (!link || user.id === id) return fail(404, 'Not found')
  const saved = await checkedWrite('staff-setup', () => db.from('staff_setups').update({ contract_on_paper: true })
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

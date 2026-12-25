// CHECKLIST.1 — admin page for managing checklist templates.
// Master + owner at the active location can land here. Below the
// header the page renders a 7 (day) × 4 (role) grid showing
// "X items" for each cell that has a template, or an "Add" CTA
// for empty cells. Click into a cell to edit the items inline.
//
// PR 2 will use these templates to generate per-(profile, date)
// instances when a coach has a shift assignment matching the
// triple (location, role, day_of_week).

import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { PageHeader } from '@/components/ui'
import ChecklistTemplatesEditor from '@/components/admin/ChecklistTemplatesEditor'

export const dynamic = 'force-dynamic'

function canEnter(user) {
  if (!user) return false
  // Master always lands. Owners + anyone with studio_management get
  // access; the API enforces write-permission (master + owner).
  if (user.role === 'master' || user.isMaster) return true
  if (user.role === 'owner') return true
  return hasPermission(user, 'studio_management')
}

export default async function ChecklistsAdminPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  // HUBS.2e — was redirect('/admin'); this page moved out of /admin
  // into the Operations hub (/checklists), so bouncing a denied user
  // back to the grid it just left makes no sense post-move.
  if (!canEnter(user)) redirect('/')

  return (
    <div className="max-w-6xl px-4 py-5 md:px-8">
      <PageHeader
        title="Checklists"
        context="Define what each role needs to tick off on each day of the week. Coaches see their matching checklist on their phone when they have a shift; head coaches and owners get notified when items are left undone."
      />
      <ChecklistTemplatesEditor canEdit={user.role === 'master' || user.isMaster || user.role === 'owner'} />
    </div>
  )
}

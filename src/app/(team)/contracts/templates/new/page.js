// /contracts/templates/new — create a new contract template (moved
// from /admin/contracts/templates/new, HUBS.2d).

import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { canManageContractsInOrg } from '@/lib/contract-gates'
import ContractTemplateForm from '@/components/ContractTemplateForm'
import { templatePreviewZoneOf } from '@/lib/display-zone'
import { PageHeader } from '@/components/ui'
import BackLink from '@/components/BackLink'

export const dynamic = 'force-dynamic'

export default async function NewTemplatePage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  // GATES-2 — POST /api/contract-templates creates in the ACTIVE org and asks
  // exactly this.
  if (!canManageContractsInOrg(user, user.activeOrganization?.id || null)) redirect('/')

  return (
    <div className="max-w-5xl px-4 py-5 md:px-8">
      <BackLink href="/contracts/templates">Templates</BackLink>
      <PageHeader title="New template" />
      {/* TZ follow-up — the new template is created in the active org, so its
          preview's {{today}} is a studio of that org's day. */}
      <ContractTemplateForm previewZone={templatePreviewZoneOf(user, user.activeOrganization?.id || null)} />
    </div>
  )
}

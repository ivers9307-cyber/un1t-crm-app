// /contracts/templates — list of contract templates the
// caller can administer. Master/owner only. (Moved from
// /admin/contracts/templates, HUBS.2d.)

import Link from 'next/link'
import { redirect } from 'next/navigation'
import { Plus, FileText, ChevronRight } from 'lucide-react'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import { canManageContractsInOrg } from '@/lib/contract-gates'
import { logError } from '@/lib/log'
import { EmptyState, PageHeader, Tag, buttonClasses } from '@/components/ui'
import BackLink from '@/components/BackLink'
import { AUTO_FOR } from '@/lib/contract-rules'
import LoadProblem from '@/components/LoadProblem'
import { LIST } from '@/components/requests/row-styles'
import { TOUCH } from '@/components/contracts/look'

export const dynamic = 'force-dynamic'

const TYPE_LABEL = {
  fte: 'FTE',
  contractor: 'Contractor',
  both: 'FTE + Contractor',
}

export default async function TemplatesPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  // GATES-2 — this lists the ACTIVE org's templates, so the question is
  // whether the caller manages contracts in that org (the templates routes'
  // org rule). The active studio's role refused an org admin whose own
  // assignment there is not owner.
  if (!canManageContractsInOrg(user, user.activeOrganization?.id || null)) redirect('/')

  // CONTRACTS-SCOPE.1 — service role bypasses RLS; scope templates to the
  // viewer's org so one tenant's owner never sees another tenant's
  // templates. Master sees all. (The /api/contract-templates route already
  // scopes the same way.)
  const orgId = user.activeOrganization?.id
  const db = createServerClient()
  let rows = []
  let failed = false
  if (user.isMaster || orgId) {
    let query = db
      .from('contract_templates')
      .select('id, name, description, employment_type, auto_for, version, active, updated_at')
      .order('updated_at', { ascending: false })
    if (!user.isMaster) query = query.eq('organization_id', orgId)
    const { data: templates, error } = await query
    if (error) logError('contracts', 'template list read failed', { err: error.message })
    failed = !!error
    rows = templates || []
  }

  return (
    <div className="max-w-5xl px-4 py-5 md:px-8">
      <BackLink href="/contracts">Contracts</BackLink>
      <PageHeader
        title="Templates"
        context={<>
          Reusable contract texts with <code>{'{{variable}}'}</code> placeholders. Issuing fills them in from the
          person&apos;s profile and the details you add, and keeps the finished text on the contract.
        </>}
        action={(
          <Link href="/contracts/templates/new" className={buttonClasses({ className: TOUCH })}>
            <Plus size={16} aria-hidden="true" /> New template
          </Link>
        )}
      />

      {failed ? (
        <LoadProblem title="The templates did not load" />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<FileText size={24} />}
          title="No templates yet."
          action={(
            <Link href="/contracts/templates/new" className={buttonClasses({ variant: 'secondary', className: TOUCH })}>
              <Plus size={16} aria-hidden="true" /> Create your first template
            </Link>
          )}
        />
      ) : (
        <ul className={LIST}>
          {rows.map(t => (
            <li key={t.id}>
              <Link href={`/contracts/templates/${t.id}`} className="flex items-center gap-3 px-2 py-3 hover:bg-un1t-control">
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="break-words text-base font-semibold text-un1t-text">{t.name}</span>
                    <span className="text-sm text-un1t-subtle">v{t.version}</span>
                    {!t.active && <Tag>Archived</Tag>}
                  </span>
                  {t.description && <span className="block break-words text-sm text-un1t-text">{t.description}</span>}
                  <span className="block text-sm text-un1t-subtle">{TYPE_LABEL[t.employment_type]}{t.active && AUTO_FOR[t.auto_for] ? `. Used for new ${AUTO_FOR[t.auto_for]}` : ''}</span>
                </span>
                <ChevronRight size={16} className="shrink-0 text-un1t-muted" aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

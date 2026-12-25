// /contracts/templates/[id] — edit an existing template (moved from
// /admin/contracts/templates/[id], HUBS.2d).
// Same form as /new with an extra "Active" toggle (soft-delete), plus
// a read-only History section (CONTRACTS-TPLVER.1, mig 446) showing
// every body_markdown snapshot archived by a previous PATCH.
//
// CONTRACTS-SCOPE.1 — the template fetch is org-scoped in app code
// (service role bypasses RLS); previously this page had no org check
// at all, unlike its sibling list page and /admin/contracts/[id].

import { redirect, notFound } from 'next/navigation'
import { ChevronRight } from 'lucide-react'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import { canManageContractsInOrg, canManageContractsSomewhere } from '@/lib/contract-gates'
import ContractTemplateForm from '@/components/ContractTemplateForm'
import { contractStamp } from '@/lib/contract-display-time'
import { viewerZoneOf, templatePreviewZoneOf } from '@/lib/display-zone'
import { logError } from '@/lib/log'
import { PageHeader } from '@/components/ui'
import BackLink from '@/components/BackLink'
import LoadProblem from '@/components/LoadProblem'
import { LIST } from '@/components/requests/row-styles'
import { PAPER } from '@/components/contracts/look'

export const dynamic = 'force-dynamic'

export default async function EditTemplatePage(props) {
  const params = await props.params;
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  // GATES-2 — coarse here (manages contracts in SOME org); the decision is at
  // the TEMPLATE's org below, the rule GET/PATCH /api/contract-templates/[id]
  // apply. It asked the active studio's role, refusing an org admin whose own
  // assignment there is not owner.
  if (!canManageContractsSomewhere(user)) redirect('/')

  // CONTRACTS-SCOPE.1 — service role bypasses RLS, so scope by org in app
  // code (mirrors /admin/contracts/[id] and the templates list page): a
  // non-master must not be able to open another tenant's template by
  // guessing its id. 404 (notFound) keeps ids non-enumerable.
  const orgId = user.activeOrganization?.id
  if (!user.isMaster && !orgId) notFound()
  const db = createServerClient()
  let templateQuery = db
    .from('contract_templates')
    .select('*')
    .eq('id', params.id)
  if (!user.isMaster) templateQuery = templateQuery.eq('organization_id', orgId)
  const { data: template, error } = await templateQuery.maybeSingle()
  // A malformed id (22P02) can match nothing, so it stays "not found"; any
  // other failed read says so.
  if (error && error.code !== '22P02') {
    logError('contracts', 'template read failed', { id: params.id, err: error.message })
    return (
      <div className="max-w-3xl px-4 py-5 md:px-8">
        <BackLink href="/contracts/templates">Templates</BackLink>
        <LoadProblem title="This template did not load" />
      </div>
    )
  }
  if (!template) notFound()
  if (!canManageContractsInOrg(user, template.organization_id)) notFound()
  // TZ.16 (D3 = A) — a template belongs to the organisation, not a studio, so
  // its version dates read in the viewer's own active studio zone (VIEW-fmt).
  const viewerZone = viewerZoneOf(user)

  // CONTRACTS-TPLVER.1 — server-side fetch, same createServerClient
  // pattern as the template fetch above. This is a service-role page
  // (profiles embeds are safe here — see CLAUDE.md's "never embed
  // profiles from a mobile-direct select" invariant, which is about
  // the browser-anon client, not this server client). No separate org
  // check needed here: versions are keyed by template_id and this query
  // only runs after the org-scoped template read above already
  // succeeded, so a foreign template's versions are unreachable.
  const { data: versions, error: versionsError } = await db
    .from('contract_template_versions')
    .select('id, version, body_markdown, variables_schema, created_at, changed_by_profile:profiles!changed_by (full_name)')
    .eq('template_id', params.id)
    .order('version', { ascending: false })
  if (versionsError) logError('contracts', 'template history read failed', { id: params.id, err: versionsError.message })

  return (
    <div className="max-w-5xl px-4 py-5 md:px-8">
      <BackLink href="/contracts/templates">Templates</BackLink>
      <PageHeader title={template.name} context={<>Version {template.version}{template.active ? '' : ' · archived'}</>} />
      {/* TZ follow-up — the preview's {{today}} is a studio of the template's org's day. */}
      <ContractTemplateForm initial={template} isEdit previewZone={templatePreviewZoneOf(user, template.organization_id)} />

      <section className="mt-10">
        <h2 className="mb-2 text-base font-semibold text-un1t-text green:text-lg green:font-bold">History</h2>
        {versionsError ? (
          <LoadProblem title="The history did not load" />
        ) : (!versions || versions.length === 0) ? (
          <p className="text-sm text-un1t-subtle">
            No previous versions. A snapshot is kept each time the text changes.
          </p>
        ) : (
          <div className={LIST}>
            {versions.map((v) => (
              <details key={v.id} className="group">
                <summary className="flex min-h-[44px] cursor-pointer flex-wrap items-center gap-x-4 gap-y-1 px-2 py-2 text-sm hover:bg-un1t-control">
                  <ChevronRight size={16} className="shrink-0 text-un1t-muted transition-transform group-open:rotate-90" aria-hidden="true" />
                  <span className="font-semibold text-un1t-text">v{v.version}</span>
                  <span className="flex-1 text-un1t-text">{contractStamp(v.created_at, viewerZone, viewerZone)}</span>
                  <span className="text-un1t-subtle">{v.changed_by_profile?.full_name || 'Unknown'}</span>
                </summary>
                <div className="px-2 pb-4 pt-1">
                  <pre className={`whitespace-pre-wrap break-words font-mono text-sm ${PAPER}`}>
                    {v.body_markdown}
                  </pre>
                  {Array.isArray(v.variables_schema) && v.variables_schema.length > 0 && (
                    <div className="mt-3 text-sm text-un1t-subtle">
                      <p className="font-medium text-un1t-text">Details asked for</p>
                      <ul className="space-y-0.5">
                        {v.variables_schema.map((variable) => (
                          <li key={variable.key}>
                            <code>{'{{' + variable.key + '}}'}</code>
                            {variable.label ? ` ${variable.label}` : ''}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              </details>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}

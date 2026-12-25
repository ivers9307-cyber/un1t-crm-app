// /policies/manage — master-only (C141 ORGROLE.2) admin for the policies hub; the caller's active organisation's policies (W0.5, mig 713).
// ADMIN.2h Task 1 — moved out of /admin (was /admin/policies) to sit
// alongside the staff-facing read surface at /policies (that page and
// its [slug] detail predate this move and are untouched — this CRUD
// tree lives at /policies/manage so the two don't collide). Gate is
// standalone below (master only), unaffected by the move.
// Lists policies with current version + view counts (POLICIES-VIEWS.1
// replaced the previous acknowledgement model). Click a row to drill
// into version history, viewer report, and the publish-new-version form.

import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { ChevronRight, FileText } from 'lucide-react'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import { currentVersionOpenCounts, policyOrgIdFor } from '@/lib/policies'
import { canManagePolicies } from '@/lib/policies-access'
import { logError } from '@/lib/log'
import { EmptyState, PageHeader, Tag } from '@/components/ui'
import LoadProblem from '@/components/LoadProblem'
import { LIST } from '@/components/requests/row-styles'

export const dynamic = 'force-dynamic'

// C141 ORGROLE.2 — managing policies is MASTER ONLY (Richard, 2 Oct);
// canManagePolicies lives in src/lib/policies-access.js. W0.5 (mig 713) —
// policies belong to an organisation: this page reads the caller's ACTIVE
// organisation's rows only (a master switches studio to switch organisation).

function fmtDate(iso) {
  if (!iso) return ''
  return new Date(iso).toLocaleDateString('en-IE', { day: 'numeric', month: 'short', year: 'numeric' })
}

export default async function AdminPoliciesPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  if (!canManagePolicies(user)) redirect('/')
  const orgId = policyOrgIdFor(user)
  if (!orgId) notFound()

  const db = createServerClient()
  const { data: policies, error } = await db
    .from('policies')
    .select(`
      id, slug, title, description, active, display_order, created_at,
      policy_versions ( id, version_number, effective_date, published_at, is_current )
    `)
    .eq('organization_id', orgId)
    .order('active', { ascending: false })
    .order('display_order')
  if (error) logError('policies', 'list read failed', { err: error.message })

  const currentVersionIds = (policies || [])
    .map((p) => (p.policy_versions || []).find((v) => v.is_current)?.id)
    .filter(Boolean)

  // Count UNIQUE viewers (distinct profile_id with at least one
  // completed view of the current version) against the active people.
  // C115 POLICYVIEWERS.1 — both numbers count the caller's organisation's
  // people only (a master: the estate), the same people the version page
  // lists; a failed read throws to the error page.
  const { viewerCount, activeStaffCount } = await currentVersionOpenCounts(currentVersionIds, user)

  return (
    <div className="max-w-4xl px-4 py-5 md:px-8">
      <PageHeader
        title="Policies"
        context={'Manage the policies staff can read. Publishing a new version resets the view tracking: every active employee shows as "not opened" until they next open the new version.'}
      />

      {error ? (
        <LoadProblem title="The policies did not load" />
      ) : (policies || []).length === 0 ? (
        <EmptyState icon={<FileText size={24} />} title="No policies yet." />
      ) : (
        <ul className={LIST}>
          {policies.map((p) => {
            const ver = (p.policy_versions || []).find((v) => v.is_current)
            const viewers = ver ? viewerCount.get(ver.id) || 0 : 0
            return (
              <li key={p.id}>
                <Link href={`/policies/manage/${p.slug}`} className="flex items-center gap-3 px-2 py-3 hover:bg-un1t-control">
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="break-words text-base font-semibold text-un1t-text">{p.title}</span>
                      {ver && <span className="text-sm text-un1t-subtle">v{ver.version_number}</span>}
                      {!p.active && <Tag>Archived</Tag>}
                    </span>
                    <span className="block text-sm text-un1t-subtle">
                      {ver
                        ? `Effective ${fmtDate(ver.effective_date)} · published ${fmtDate(ver.published_at)}`
                        : 'No version published'}
                    </span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="block text-base font-semibold tabular-nums text-un1t-text">
                      {viewers}
                      {activeStaffCount != null && <span className="font-normal text-un1t-subtle"> / {activeStaffCount}</span>}
                    </span>
                    <span className="block text-sm text-un1t-subtle">opened</span>
                  </span>
                  <ChevronRight size={16} className="shrink-0 text-un1t-muted" aria-hidden="true" />
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

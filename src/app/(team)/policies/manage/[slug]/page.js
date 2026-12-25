// /policies/manage/[slug] — admin detail page for a single policy.
// ADMIN.2h Task 1 — moved out of /admin (was /admin/policies/[slug]).
// Shows version history (newest first), ack count per version, and a
// "Publish new version" form. Click into a version to see who's
// acknowledged it.

import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import { listVersions, policyOrgIdFor } from '@/lib/policies'
import PublishPolicyVersionForm from '@/components/PublishPolicyVersionForm'
import { canManagePolicies } from '@/lib/policies-access'
import { logError } from '@/lib/log'
import { PageHeader, Tag } from '@/components/ui'
import BackLink from '@/components/BackLink'
import LoadProblem from '@/components/LoadProblem'
import { LIST } from '@/components/requests/row-styles'

export const dynamic = 'force-dynamic'

// C141 ORGROLE.2 — managing policies is MASTER ONLY (Richard, 2 Oct);
// canManagePolicies lives in src/lib/policies-access.js. W0.5 (mig 713) —
// policies belong to an organisation: this page reads the caller's ACTIVE
// organisation's rows only (a master switches studio to switch organisation).

function fmtDateTime(iso) {
  if (!iso) return ''
  return new Date(iso).toLocaleString('en-IE', {
    day: 'numeric', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  })
}

export default async function AdminPolicyDetailPage({ params }) {
  const { slug } = await params
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  if (!canManagePolicies(user)) redirect('/')
  const orgId = policyOrgIdFor(user)
  if (!orgId) notFound()

  const db = createServerClient()
  const { data: policy, error } = await db
    .from('policies')
    .select('id, slug, title, description, active')
    .eq('organization_id', orgId)
    .eq('slug', slug)
    .maybeSingle()
  if (error) {
    logError('policies', 'policy read failed', { slug, err: error.message })
    return (
      <div className="max-w-4xl px-4 py-5 md:px-8">
        <BackLink href="/policies/manage">All policies</BackLink>
        <LoadProblem title="This policy did not load" />
      </div>
    )
  }
  if (!policy) notFound()

  const versions = await listVersions(policy.id)
  const currentVersion = versions.find((v) => v.is_current)

  return (
    <div className="max-w-4xl px-4 py-5 md:px-8">
      <BackLink href="/policies/manage">All policies</BackLink>
      <PageHeader title={policy.title} context={policy.description || undefined} />

      <section className="mb-8">
        <h2 className="mb-2 text-base font-semibold text-un1t-text green:text-lg green:font-bold">Version history</h2>
        {versions.length === 0 ? (
          <p className="text-sm text-un1t-subtle">No versions yet.</p>
        ) : (
          <ul className={LIST}>
            {versions.map((v) => (
              <li key={v.id}>
                <Link href={`/policies/manage/${policy.slug}/versions/${v.version_number}`} className="flex items-center gap-4 px-2 py-3 hover:bg-un1t-control">
                  <span className="w-8 shrink-0 text-base font-semibold text-un1t-text">v{v.version_number}</span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-un1t-text">
                      Effective {v.effective_date}
                      {v.is_current && <Tag tone="mint">Current</Tag>}
                    </span>
                    <span className="block break-words text-sm text-un1t-subtle">
                      Published {fmtDateTime(v.published_at)}
                      {v.change_summary && ` · ${v.change_summary}`}
                    </span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="block text-base font-semibold tabular-nums text-un1t-text">{v.completed_view_count}</span>
                    <span className="block text-sm text-un1t-subtle">views</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <PublishPolicyVersionForm slug={policy.slug} nextVersionNumber={(currentVersion?.version_number || 0) + 1} />
    </div>
  )
}

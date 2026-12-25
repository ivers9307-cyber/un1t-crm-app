// /policies/manage/[slug]/versions/[versionNumber] — admin per-version
// view showing the body, the list of staff who've opened (and how
// many sessions / how long), the staff who haven't, and the "hot
// sections" aggregate (which sections people spent the longest on
// collectively).
//
// ADMIN.2h Task 1 — moved out of /admin (was
// /admin/policies/[slug]/versions/[versionNumber]).
//
// POLICIES-VIEWS.1 — replaces the previous acknowledgement-based
// report.

import { notFound, redirect } from 'next/navigation'
import { ChevronRight } from 'lucide-react'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import { listVersionViewers, sectionDwellAggregate, policyOrgIdFor } from '@/lib/policies'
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

function fmtDuration(secs) {
  if (!secs || secs <= 0) return '0s'
  const m = Math.floor(secs / 60)
  const s = secs % 60
  if (m === 0) return `${s}s`
  if (s === 0) return `${m}m`
  return `${m}m ${s}s`
}

export default async function AdminPolicyVersionPage({ params }) {
  const { slug, versionNumber } = await params
  const versionNum = parseInt(versionNumber, 10)
  if (!Number.isFinite(versionNum) || versionNum < 1) notFound()

  const user = await getCurrentUser()
  if (!user) redirect('/login')
  if (!canManagePolicies(user)) redirect('/')
  const orgId = policyOrgIdFor(user)
  if (!orgId) notFound()

  const db = createServerClient()
  const { data: policy, error } = await db
    .from('policies')
    .select('id, slug, title')
    .eq('organization_id', orgId)
    .eq('slug', slug)
    .maybeSingle()
  if (error) return <DidNotLoad slug={slug} error={error} />
  if (!policy) notFound()

  const { data: version, error: versionError } = await db
    .from('policy_versions')
    .select('id, version_number, body_markdown, change_summary, effective_date, published_at, is_current')
    .eq('policy_id', policy.id)
    .eq('version_number', versionNum)
    .maybeSingle()
  if (versionError) return <DidNotLoad slug={slug} error={versionError} />
  if (!version) notFound()

  const [{ viewers, outstanding }, hotSections] = await Promise.all([
    listVersionViewers(version.id, user),
    sectionDwellAggregate(version.id),
  ])

  return (
    <div className="max-w-5xl px-4 py-5 md:px-8">
      <BackLink href={`/policies/manage/${slug}`}>{policy.title}, version history</BackLink>
      <PageHeader
        title={<>{policy.title} · v{version.version_number}</>}
        context={<>
          Effective {version.effective_date} · published {fmtDateTime(version.published_at)}
          {version.change_summary && <> · {version.change_summary}</>}
        </>}
        action={version.is_current && <Tag tone="mint">Current</Tag>}
      />

      <details className="group mb-6 border-y border-un1t-border">
        <summary className="flex min-h-[44px] cursor-pointer items-center gap-2 px-2 text-sm font-medium text-un1t-text hover:bg-un1t-control">
          <ChevronRight size={16} className="shrink-0 text-un1t-muted transition-transform group-open:rotate-90" aria-hidden="true" />
          View text ({version.body_markdown.length.toLocaleString()} characters)
        </summary>
        <article className="max-w-[68ch] whitespace-pre-wrap break-words px-2 pb-6 pt-2 text-base leading-7 text-un1t-text">
          {version.body_markdown}
        </article>
      </details>

      {/* Which sections drew the most reading time across all viewers. Not
          drawn until there is data. */}
      {hotSections.length > 0 && (
        <section className="mb-8">
          <SectionTitle>Most read sections</SectionTitle>
          <ul className={LIST}>
            {hotSections.slice(0, 10).map((s) => (
              <li key={s.section} className="flex flex-wrap items-baseline justify-between gap-x-4 px-2 py-2 text-sm">
                <span className="min-w-0 break-words text-un1t-text">{s.section}</span>
                <span className="tabular-nums text-un1t-subtle">
                  {fmtDuration(s.total_seconds)} total · avg {fmtDuration(s.avg_seconds)} across {s.sessions} sessions
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
        <section className="min-w-0">
          <SectionTitle>Opened ({viewers.length})</SectionTitle>
          {viewers.length === 0 ? (
            <p className="text-sm text-un1t-subtle">No one has opened this version yet.</p>
          ) : (
            <ul className={LIST}>
              {viewers.map((v) => (
                <li key={v.profile_id} className="px-2 py-2.5 text-sm text-un1t-subtle">
                  <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <span className="break-words font-medium text-un1t-text">{v.full_name || '—'}</span>
                    <span className="tabular-nums">
                      {v.session_count} {v.session_count === 1 ? 'session' : 'sessions'} · {fmtDuration(v.total_seconds)}
                    </span>
                  </span>
                  <span className="block break-words">{v.email} · last {fmtDateTime(v.latest_at)} · {v.latest_via}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="min-w-0">
          <SectionTitle>Haven't opened ({outstanding.length})</SectionTitle>
          {outstanding.length === 0 ? (
            <p className="text-sm text-un1t-subtle">Everyone has opened this version.</p>
          ) : (
            <ul className={LIST}>
              {outstanding.map((s) => (
                <li key={s.id} className="px-2 py-2.5 text-sm">
                  <span className="block break-words font-medium text-un1t-text">{s.full_name || '—'}</span>
                  <span className="block break-words text-un1t-subtle">{s.email}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  )
}

function SectionTitle({ children }) {
  return <h2 className="mb-2 text-base font-semibold text-un1t-text green:text-lg green:font-bold">{children}</h2>
}

function DidNotLoad({ slug, error }) {
  logError('policies', 'version read failed', { slug, err: error.message })
  return (
    <div className="max-w-5xl px-4 py-5 md:px-8">
      <BackLink href={`/policies/manage/${slug}`}>Version history</BackLink>
      <LoadProblem title="This version did not load" />
    </div>
  )
}

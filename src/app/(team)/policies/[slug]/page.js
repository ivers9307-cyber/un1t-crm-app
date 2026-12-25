// /policies/[slug] — viewer for a single policy.
//
// Server-renders the title block and hands the body off to the
// client-side PolicyViewTracker, which is responsible for:
//   - opening a view session (POST /views)
//   - tracking per-section dwell
//   - flushing total + dwell back to the server on unload
//
// No "Acknowledge" CTA — POLICIES-VIEWS.1 replaced explicit
// acknowledgement with passive view tracking. The page just shows
// "first opened on X" / "last opened on X" if the user has any
// completed views of the current version.

import { notFound, redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { getPolicyBySlug } from '@/lib/policies'
import PolicyViewTracker from '@/components/PolicyViewTracker'
import { PageHeader } from '@/components/ui'
import BackLink from '@/components/BackLink'
import { CARD_NOTE } from '@/components/approvals/card-styles'

export const dynamic = 'force-dynamic'

function fmtDate(iso) {
  if (!iso) return ''
  return new Date(iso).toLocaleDateString('en-IE', {
    day: 'numeric', month: 'short', year: 'numeric',
  })
}
function fmtDateTime(iso) {
  if (!iso) return ''
  return new Date(iso).toLocaleString('en-IE', {
    day: 'numeric', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  })
}

export default async function PolicyViewerPage({ params }) {
  const { slug } = await params
  const user = await getCurrentUser()
  if (!user) redirect('/login')

  const policy = await getPolicyBySlug(slug, user)
  if (!policy) notFound()
  const ver = policy.current_version

  return (
    <div className="max-w-3xl px-4 py-5 md:px-8">
      <BackLink href="/policies">All policies</BackLink>
      <PageHeader
        title={policy.title}
        context={<>
          {policy.description && <span className="block max-w-prose text-un1t-text">{policy.description}</span>}
          {ver && <span className="block">v{ver.version_number} · effective {fmtDate(ver.effective_date)}</span>}
          {policy.viewed_at && (
            <span className="block">
              You last opened this version on {fmtDateTime(policy.viewed_at)}
              {policy.view_count > 1 && ` · ${policy.view_count} sessions`}
            </span>
          )}
        </>}
      />
      {ver?.change_summary && ver.version_number > 1 && (
        <p className={`break-words ${CARD_NOTE.neutral}`}>
          <strong className="font-semibold">What changed in v{ver.version_number}:</strong>{' '}
          {ver.change_summary}
        </p>
      )}

      {!ver && <p className={CARD_NOTE.warn}>This policy has no published version yet.</p>}

      {ver && (
        <PolicyViewTracker slug={policy.slug} body={ver.body_markdown} />
      )}
    </div>
  )
}

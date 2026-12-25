// /policies — staff-facing list of HR policies.
//
// No permission gate — every authenticated employee can read.
// Status reflects whether the user has opened (viewed) the current
// version at least once. POLICIES-VIEWS.1 replaced the previous
// "acknowledged / not acknowledged" model with passive view tracking.

import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ChevronRight, FileText, Settings } from 'lucide-react'
import { getCurrentUser } from '@/lib/auth'
import { listPoliciesWithStatus } from '@/lib/policies'
import { canManagePolicies } from '@/lib/policies-access'
import { EmptyState, PageHeader, Tag, buttonClasses } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import { LIST } from '@/components/requests/row-styles'

export const dynamic = 'force-dynamic'

// Same formula as /policies/manage's own gate (server-checked here too
// — this only controls whether the CTA is offered, the destination
// page enforces the real gate independently either way).
// C141 ORGROLE.2 — managing policies is MASTER ONLY (Richard, 2 Oct);
// canManagePolicies lives in src/lib/policies-access.js. W0.5 (mig 713) —
// policies belong to an organisation: the list is the caller's active
// organisation's policies only (listPoliciesWithStatus).

function fmtDate(iso) {
  if (!iso) return ''
  return new Date(iso).toLocaleDateString('en-IE', {
    day: 'numeric', month: 'short', year: 'numeric',
  })
}

export default async function PoliciesPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')

  const policies = await listPoliciesWithStatus(user)
  const outstanding = policies.filter((p) => p.current_version && !p.viewed_at).length

  return (
    <div className="max-w-3xl px-4 py-5 md:px-8">
      <PageHeader
        title="Policies"
        context="The policies that apply to you. We track when each one is opened so we know what's been read; you don't need to actively acknowledge anything, just have a look."
        action={canManagePolicies(user) && (
          <Link href="/policies/manage" className={buttonClasses({ variant: 'secondary', className: 'max-md:min-h-[44px]' })}>
            <Settings size={16} aria-hidden="true" /> Manage policies
          </Link>
        )}
      />

      {outstanding > 0 && (
        <NoteStrip tone="apricot" className="mb-5">
          You have {outstanding} {outstanding === 1 ? 'policy' : 'policies'} you haven't opened yet.
        </NoteStrip>
      )}

      {policies.length === 0 ? (
        <EmptyState icon={<FileText size={24} />} title="No policies published yet." />
      ) : (
        <ul className={LIST}>
          {policies.map((p) => {
            const ver = p.current_version
            return (
              <li key={p.id}>
                <Link href={`/policies/${p.slug}`} className="flex items-center gap-3 px-2 py-3 hover:bg-un1t-control">
                  <span className="flex min-w-0 flex-1 flex-col items-start gap-1.5 md:flex-row md:items-center md:justify-between md:gap-4">
                    <span className="block min-w-0">
                      <span className="block break-words text-base font-semibold text-un1t-text">{p.title}</span>
                      {p.description && <span className="block break-words text-sm text-un1t-text">{p.description}</span>}
                      {ver && (
                        <span className="block text-sm text-un1t-subtle">v{ver.version_number} · Effective {fmtDate(ver.effective_date)}</span>
                      )}
                    </span>
                    {p.viewed_at ? <Tag tone="mint">Opened</Tag> : <Tag tone="apricot">Not opened</Tag>}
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

// /account/contracts — recipient's view of their own contracts.
// Lists everything regardless of status so they can re-open
// signed contracts later (employer copy lives elsewhere; this is
// the employee's persistent record of their signed agreements).
//
// CONTRACTS-DRAFT.1 — EXCEPT 'draft': a draft is an issuer-side
// work-in-progress that was never sent to this recipient. Without
// the .neq('status', 'draft') filter below it would still show up
// here (it fell through to the "archive" bucket since it's neither
// issued nor viewed) even though the recipient has no idea it
// exists yet.

import { redirect } from 'next/navigation'
import Link from 'next/link'
import { FileText, ChevronRight } from 'lucide-react'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import { getContractingEntity } from '@/lib/contracting-entity'
import { contractZone, contractDay } from '@/lib/contract-display-time'
import { viewerZoneOf } from '@/lib/display-zone'
import { logError } from '@/lib/log'
import { EmptyState, PageHeader, Tag } from '@/components/ui'
import BackLink from '@/components/BackLink'
import LoadProblem from '@/components/LoadProblem'
import { LIST } from '@/components/requests/row-styles'
import { RECIPIENT_STATUS } from '@/components/contracts/look'

export const dynamic = 'force-dynamic'

export default async function MyContractsPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')

  const db = createServerClient()
  const { data: contracts, error } = await db
    .from('contracts')
    .select(`
      id, status, issued_at, signed_at,
      template:contract_templates!template_id (name),
      location:locations!location_id ( id, timezone )
    `)
    .eq('profile_id', user.id)
    .neq('status', 'draft')
    .order('issued_at', { ascending: false })
  if (error) logError('account/contracts', 'list read failed', { err: error.message })

  // W1.S2 — the issuing company is the active organisation's contracting
  // entity (org_settings legal entity → brand → organisation name).
  const { label: issuer } = await getContractingEntity(db, { locationId: user.activeLocation?.id })

  const rows = contracts || []
  // TZ.16 (D3 = A) — each contract's dates in its studio's zone.
  const viewerZone = viewerZoneOf(user)
  const fmtDate = (r, iso) => contractDay(iso, contractZone(r, user), viewerZone)
  const pending = rows.filter(r => r.status === 'issued' || r.status === 'viewed')
  const archive = rows.filter(r => r.status !== 'issued' && r.status !== 'viewed')

  return (
    <div className="max-w-3xl px-4 py-5 md:px-8">
      <BackLink href="/account">Account</BackLink>
      <PageHeader
        title="Your contracts"
        context={`Documents ${issuer} has issued to you. Sign pending contracts to confirm receipt; signed copies stay here for your records.`}
      />

      {error ? (
        <LoadProblem title="Your contracts did not load" />
      ) : rows.length === 0 ? (
        <EmptyState icon={<FileText size={24} />} title="No contracts on file yet." />
      ) : (
        <div className="space-y-8">
          {pending.length > 0 && <ContractList title={`Action required (${pending.length})`} rows={pending} fmtDate={fmtDate} />}
          {archive.length > 0 && <ContractList title="Archive" rows={archive} fmtDate={fmtDate} />}
        </div>
      )}
    </div>
  )
}

function ContractList({ title, rows, fmtDate }) {
  return (
    <section>
      <h2 className="mb-2 text-base font-semibold text-un1t-text green:text-lg green:font-bold">{title}</h2>
      <ul className={LIST}>
        {rows.map(r => {
          const status = RECIPIENT_STATUS[r.status] || { label: r.status, tone: 'neutral' }
          return (
            <li key={r.id}>
              <Link href={`/account/contracts/${r.id}`} className="flex items-center gap-3 px-2 py-3 hover:bg-un1t-control">
                <span className="flex min-w-0 flex-1 flex-col items-start gap-1.5 md:flex-row md:items-center md:justify-between md:gap-4">
                  <span className="block min-w-0">
                    <span className="block break-words text-base font-semibold text-un1t-text">{r.template?.name || 'Contract'}</span>
                    <span className="block text-sm text-un1t-subtle">
                      Issued {fmtDate(r, r.issued_at)}
                      {r.signed_at && ` · Signed ${fmtDate(r, r.signed_at)}`}
                    </span>
                  </span>
                  <Tag tone={status.tone}>{status.label}</Tag>
                </span>
                <ChevronRight size={16} className="shrink-0 text-un1t-muted" aria-hidden="true" />
              </Link>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

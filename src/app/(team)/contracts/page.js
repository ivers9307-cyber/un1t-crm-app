// /contracts — issuer-side hub (moved from /admin/contracts, HUBS.2d).
// Lists issued contracts for the
// viewer's ORGANIZATION plus a button to issue a new one and a link to
// the templates manager.
//
// CONTRACTS-SCOPE.1 — the list is scoped in app code, NOT by RLS. This
// page renders via createServerClient() (service role), which BYPASSES
// RLS, so the mig 106 policies do nothing here. Without an app-layer
// filter the query returned EVERY org's contracts (recipient names,
// emails, templates, statuses) to anyone who could reach the page —
// mirrors the app-layer model already documented on /api/contracts.
//   master → every contract; else → their active organization only.
//
// STUDIO-GROUP.1 — was master/owner role-gated; now uses the
// `contracts` permission. Default still owner/master via the role
// defaults in shared/permissions.js, but operators can now grant
// access per user from StaffForm.

import Link from 'next/link'
import { redirect } from 'next/navigation'
import { Plus, FileText, Settings as SettingsIcon } from 'lucide-react'
import { getCurrentUser } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { createServerClient } from '@/lib/supabase'
import { canManageContractsInOrg } from '@/lib/contract-gates'
import { contractZone, contractStamp } from '@/lib/contract-display-time'
import { viewerZoneOf } from '@/lib/display-zone'
import { logError } from '@/lib/log'
import { loadContractsToCheck } from '@/lib/contract-queue'
import ContractsToCheck from '@/components/contracts/ContractsToCheck'
import { EmptyState, PageHeader, Tag, buttonClasses } from '@/components/ui'
import RecordTable from '@/components/requests/RecordTable'
import LoadProblem from '@/components/LoadProblem'
import { TEXT_LINK } from '@/components/field-classes'
import { ISSUER_STATUS, TOUCH } from '@/components/contracts/look'

export const dynamic = 'force-dynamic'

const MS_PER_DAY = 1000 * 60 * 60 * 24

// CONTRACTS-REMIND.1 — "awaiting Nd" annotation for issued/viewed rows.
// Diffs two Date instants directly via getTime() (never a
// new Date(`${d}T${t}Z`) template-string parse, never a
// new Date().toISOString().slice/split "today" — both lint-enforced).
function daysAwaiting(issuedAtIso) {
  if (!issuedAtIso) return null
  const ms = Date.now() - new Date(issuedAtIso).getTime()
  if (!Number.isFinite(ms) || ms < 0) return null
  return Math.floor(ms / MS_PER_DAY)
}

function AwaitingAnnotation({ status, issuedAt }) {
  if (status !== 'issued' && status !== 'viewed') return null
  const days = daysAwaiting(issuedAt)
  if (days == null) return null
  return (
    <span className="text-un1t-subtle">
      awaiting {days} {days === 1 ? 'day' : 'days'}
    </span>
  )
}

export default async function ContractsAdminPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  if (!hasPermission(user, 'contracts')) redirect('/')
  // CONTRACTS-GATES.1 — issuing/templates stay owner/master-only; a
  // permission-granted non-owner sees the list and can open rows
  // read-only but gets no write affordances.
  // GATES-3 (c) — judged at the ACTIVE org (this list's, and the one the
  // Templates page manages), not the active studio's role: an org admin
  // whose own role there is not owner was offered nothing.
  const canWrite = canManageContractsInOrg(user, user.activeOrganization?.id || null)

  // CONTRACTS-SCOPE.1 — replicate mig 106's tenant boundary in app code
  // (service role bypasses RLS). Master sees every contract; everyone else
  // is limited to their active organization. A non-master with no active
  // org context has nothing to administer, so we skip the query entirely.
  const db = createServerClient()
  const orgId = user.activeOrganization?.id
  let rows = []
  let failed = false
  if (user.isMaster || orgId) {
    let query = db
      .from('contracts')
      .select(`
        id, status, issued_at, signed_at, declined_at, revoked_at,
        profile:profiles!profile_id (id, full_name, email, employment_type),
        template:contract_templates!template_id (name),
        location:locations!location_id ( id, timezone )
      `)
      .order('issued_at', { ascending: false })
    if (!user.isMaster) query = query.eq('organization_id', orgId)
    const { data: contracts, error } = await query
    if (error) logError('contracts', 'list read failed', { err: error.message })
    failed = !!error
    rows = contracts || []
  }
  // ONBOARD.4 — new people whose contract is still to be sent. null = not read.
  let toCheck = []
  if (canWrite && orgId) {
    toCheck = await loadContractsToCheck({ db, organizationId: orgId }).catch((err) => {
      logError('contracts', 'contracts to check could not be read', { organizationId: orgId, err: err?.message })
      return null
    })
  }
  // TZ.16 (D3 = A) — each row in ITS studio's zone (a master's list spans
  // studios), the abbreviation only where it differs from the viewer's.
  const viewerZone = viewerZoneOf(user)
  const fmtDate = (r) => contractStamp(r.issued_at, contractZone(r, user), viewerZone)

  return (
    <div className="max-w-5xl px-4 py-5 md:px-8">
      <PageHeader
        title="Contracts"
        context="Send digital contracts to staff and contractors. Each one is countersigned at issue and signed by the recipient in their portal."
        action={canWrite && (
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/contracts/templates" className={buttonClasses({ variant: 'secondary', className: TOUCH })}>
              <SettingsIcon size={16} aria-hidden="true" /> Templates
            </Link>
            <Link href="/contracts/issue" className={buttonClasses({ className: TOUCH })}>
              <Plus size={16} aria-hidden="true" /> Issue contract
            </Link>
          </div>
        )}
      />

      <ContractsToCheck rows={toCheck} />

      {failed ? (
        <LoadProblem title="The contracts did not load" />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<FileText size={24} />}
          title="No contracts issued yet."
          action={canWrite && (
            <Link href="/contracts/issue" className={buttonClasses({ variant: 'secondary', className: TOUCH })}>
              <Plus size={16} aria-hidden="true" /> Issue your first contract
            </Link>
          )}
        />
      ) : (
        <RecordTable
          rows={rows}
          rowKey={(r) => r.id}
          rowClassName="relative"
          columns={[
            {
              key: 'recipient',
              header: 'Recipient',
              lead: true,
              render: (r) => (
                <>
                  <span className="block break-words font-medium">{r.profile?.full_name || '—'}</span>
                  <span className="block break-all text-sm font-normal text-un1t-subtle">{r.profile?.email}</span>
                </>
              ),
            },
            { key: 'template', header: 'Template', render: (r) => r.template?.name || '—' },
            { key: 'issued', header: 'Issued', render: (r) => fmtDate(r) || null },
            {
              key: 'status',
              header: 'Status',
              render: (r) => {
                const status = ISSUER_STATUS[r.status] || { label: r.status, tone: 'neutral' }
                return (
                  <span className="inline-flex flex-wrap items-center gap-2 max-md:justify-end">
                    <Tag tone={status.tone}>{status.label}</Tag>
                    <AwaitingAnnotation status={r.status} issuedAt={r.issued_at} />
                  </span>
                )
              },
            },
            {
              key: 'open',
              header: <span className="sr-only">Open</span>,
              bare: true,
              align: 'right',
              // On a phone the whole block opens the contract, as before.
              render: (r) => (
                <Link href={`/contracts/${r.id}`} className={`inline-flex min-h-[36px] items-center text-sm max-md:after:absolute max-md:after:inset-0 ${TEXT_LINK}`}>
                  Open<span className="sr-only"> the contract for {r.profile?.full_name || 'this person'}</span>
                </Link>
              ),
            },
          ]}
        />
      )}
    </div>
  )
}

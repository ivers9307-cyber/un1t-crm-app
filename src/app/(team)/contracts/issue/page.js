// /contracts/issue — issue-a-contract wizard host page (moved from
// /admin/contracts/issue, HUBS.2d).
//
// CONTRACTS-DRAFT.1 — accepts ?from=<contractId> (re-issue prefill,
// linked from a revoked/declined contract's detail page, or from
// "Revoke & re-issue" on an issued/viewed one). Read here via
// searchParams (server component) and passed down as a plain prop —
// the wizard itself is a client component and can't call
// useSearchParams without also being wrapped in its own Suspense
// boundary, so threading it through the host page is simpler.

import { notFound, redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { canManageContractsSomewhere } from '@/lib/contract-gates'
import ContractIssueWizard from '@/components/ContractIssueWizard'
import { zoneOfLocation } from '@/lib/location-time'
import { createServerClient } from '@/lib/supabase'
import { loadContractStart } from '@/lib/contract-queue'
import { uuidLike } from '@/lib/schemas'
import { logError } from '@/lib/log'
import LoadProblem from '@/components/LoadProblem'
import { PageHeader } from '@/components/ui'
import BackLink from '@/components/BackLink'

export const dynamic = 'force-dynamic'

export default async function IssueContractPage(props) {
  const searchParams = await props.searchParams
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  // GATES-3 (c) — POST /api/contracts' coarse rule (master, or an owner/admin
  // of SOME org; the submit is judged at the template's org), not the ACTIVE
  // studio's role, which refused an owner of another org working from a studio
  // where they are a manager, and an org admin whose own role there is not owner.
  if (!canManageContractsSomewhere(user)) redirect('/')

  const fromContractId = searchParams?.from || null
  // ONBOARD.4 — ?for=<profileId>: one new person, with the template the rules
  // give them and the details the CRM knows. Judged at that person's own
  // organisation inside; anyone else's person is "not found".
  let start = null
  if (searchParams?.for) {
    if (!uuidLike.safeParse(searchParams.for).success) notFound()
    try {
      start = await loadContractStart({ db: createServerClient(), user, profileId: searchParams.for })
    } catch (err) {
      logError('contracts', 'contract could not be prepared', { profileId: searchParams.for, err: err?.message })
      return (
        <div className="max-w-3xl px-4 py-5 md:px-8">
          <BackLink href="/contracts">Contracts</BackLink>
          <LoadProblem title="This contract did not load" />
        </div>
      )
    }
    if (!start) notFound()
    // Already sent or in draft: never a second one from the same link.
    if (start.contractId) redirect(`/contracts/${start.contractId}`)
  }
  // C140 — the issuer's own studios → their org, so the wizard lists only the
  // chosen template's org's people (POST /api/contracts refuses anyone else).
  const locationOrgs = Object.fromEntries(
    (user.locations || []).filter((l) => l?.id && l.organization_id).map((l) => [l.id, l.organization_id]),
  )
  // TZ follow-up — the same studios' zones (session data, no query), so the
  // wizard previews {{today}} in the issuing studio's zone, never the browser's.
  const locationZones = Object.fromEntries(
    (user.locations || []).filter((l) => l?.id).map((l) => [l.id, zoneOfLocation(l)]),
  )

  return (
    <div className="max-w-3xl px-4 py-5 md:px-8">
      <BackLink href="/contracts">Contracts</BackLink>
      <PageHeader title="Issue a contract" context="Pick the people and a template, fill in the details, then check it, countersign and send." />
      <ContractIssueWizard issuerName={user.full_name} fromContractId={fromContractId} start={start} locationOrgs={locationOrgs} locationZones={locationZones} />
    </div>
  )
}

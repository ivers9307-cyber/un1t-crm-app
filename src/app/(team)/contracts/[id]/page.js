// /contracts/[id] — issuer's view of one contract (moved from
// /admin/contracts/[id], HUBS.2d).
// Shows status, both signatures (when present), the rendered body,
// and offers Revoke (only for issued/viewed) and a Print/Save-PDF
// affordance.

import { redirect, notFound } from 'next/navigation'
import Link from 'next/link'
import { getCurrentUser } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { createServerClient } from '@/lib/supabase'
import { contractDetailActions } from '@/lib/contract-gates'
import { contractCountersignatureLabel } from '@/lib/contracting-entity'
import ContractRevokeButton from '@/components/ContractRevokeButton'
import ContractResendButton from '@/components/ContractResendButton'
import ContractPrintButton from '@/components/ContractPrintButton'
import ContractBody from '@/components/ContractBody'
import ContractIssueWarningBanner from '@/components/ContractIssueWarningBanner'
import ContractDraftActions from '@/components/ContractDraftActions'
import ContractPdfGenerateButton from '@/components/ContractPdfGenerateButton'
import { contractZone, contractStamp, contractSignedStamp } from '@/lib/contract-display-time'
import { viewerZoneOf } from '@/lib/display-zone'
import { logError } from '@/lib/log'
import { PageHeader, Tag, buttonClasses } from '@/components/ui'
import BackLink from '@/components/BackLink'
import LoadProblem from '@/components/LoadProblem'
import { CARD_NOTE } from '@/components/approvals/card-styles'
import { ISSUER_STATUS, TOUCH } from '@/components/contracts/look'

export const dynamic = 'force-dynamic'

export default async function ContractDetailAdmin(props) {
  const params = await props.params;
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  // CONTRACTS-GATES.1 — read surface follows the grantable `contracts`
  // permission (mirrors the list page); the actions below are judged at the
  // contract's org (GATES-2, contractDetailActions).
  if (!hasPermission(user, 'contracts')) redirect('/')

  // CONTRACTS-SCOPE.1 — service role bypasses RLS, so scope by org in app
  // code: a non-master (e.g. an owner of one studio) must not be able to
  // open another tenant's contract by guessing its id. 404 (notFound)
  // keeps ids non-enumerable.
  const orgId = user.activeOrganization?.id
  if (!user.isMaster && !orgId) notFound()
  const db = createServerClient()
  let q = db
    .from('contracts')
    .select(`
      *,
      profile:profiles!profile_id (id, full_name, email, role, employment_type),
      issuer:profiles!issued_by (id, full_name, email),
      template:contract_templates!template_id (name, version),
      location:locations!location_id ( id, timezone )
    `)
    .eq('id', params.id)
  if (!user.isMaster) q = q.eq('organization_id', orgId)
  const { data: c, error } = await q.maybeSingle()
  // A malformed id (22P02) can match nothing, so it stays "not found"; any
  // other failed read says so.
  if (error && error.code !== '22P02') {
    logError('contracts', 'contract read failed', { id: params.id, err: error.message })
    return (
      <div className="max-w-3xl px-4 py-5 md:px-8">
        <BackLink href="/contracts">Contracts</BackLink>
        <LoadProblem title="This contract did not load" />
      </div>
    )
  }
  if (!c) notFound()
  // TZ.16 (D3 = A) — the contract's studio zone; the abbreviation follows only
  // when it differs from the viewer's active studio (Dublin on Dublin: no change).
  const zone = contractZone(c, user)
  const viewerZone = viewerZoneOf(user)
  const fmtDate = (iso) => contractStamp(iso, zone, viewerZone)

  // LEGALENT.1 — the countersignature label asserts the CONTRACTING
  // COMPANY. It is read from the contract's own FROZEN variables_data,
  // never resolved live: a contract issued since LEGALENT.1 carries the
  // entity beside its frozen body, and one issued before it keeps what
  // it was issued and signed under. Same helper as the recipient page,
  // the mobile screen and the stored PDF, so the four can never
  // disagree about who the document is with.
  const entityLabel = contractCountersignatureLabel(c)

  const status = ISSUER_STATUS[c.status] || { long: c.status, tone: 'neutral' }
  // Both actions share the same gate (issued/viewed + owner/master) —
  // resend is the notification-replay twin of revoke, so it stays
  // owner/master-only rather than following the grantable read
  // permission that gates this page.
  // GATES-2 — judged at the CONTRACT's org (the revoke/resend/send/discard
  // routes' rule), not the active studio's role; Download PDF follows the
  // /pdf route, which a `contracts`-permission manager is refused by.
  // GATES-3 (c) — Re-issue opens /contracts/issue?from=<id>, whose prefill and
  // POST /api/contracts decide at the contract's org too.
  // CONTRACTS-PDF.2 — a signed contract with no stored PDF shows the /pdf
  // route's 409 message and, for a master / org admin, Generate PDF (the POST).
  const { canRevoke, canResend, canManageDraft, canDownloadPdf, canReissue, pdfMissing, canGeneratePdf } = contractDetailActions(user, c)

  return (
    <div className="max-w-3xl px-4 py-5 md:px-8 print:p-0 print:max-w-none">
      <ContractIssueWarningBanner contractId={c.id} />
      <BackLink href="/contracts">Contracts</BackLink>
      <PageHeader
        className="print:hidden"
        title={c.template?.name || 'Contract'}
        context={<>v{c.template?.version} · issued {fmtDate(c.issued_at)}</>}
        action={<Tag tone={status.tone}>{status.long}</Tag>}
      />

      <dl className="mb-6 grid gap-4 border-y border-un1t-border py-4 text-sm sm:grid-cols-2 print:hidden">
        <div className="min-w-0">
          <dt className="text-un1t-subtle">Recipient</dt>
          <dd className="break-words text-base font-semibold text-un1t-text">{c.profile?.full_name}</dd>
          <dd className="break-words text-un1t-subtle">{c.profile?.email}</dd>
          <dd className="text-un1t-subtle">{c.profile?.employment_type} · {c.profile?.role}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-un1t-subtle">Issued by</dt>
          <dd className="break-words text-base font-semibold text-un1t-text">{c.issuer?.full_name}</dd>
          <dd className="break-words text-un1t-subtle">{c.issuer?.email}</dd>
        </div>
      </dl>

      {c.status === 'draft' && (
        <p className={`mb-4 print:hidden ${CARD_NOTE.neutral}`}>Draft. The recipient has not been notified yet.</p>
      )}
      {c.status === 'declined' && (
        <div className={`mb-4 print:hidden ${CARD_NOTE.bad}`}>
          <p className="font-semibold">Declined {fmtDate(c.declined_at)}</p>
          {c.declined_reason && <p className="mt-1 break-words">{c.declined_reason}</p>}
        </div>
      )}
      {c.status === 'revoked' && (
        <div className={`mb-4 print:hidden ${CARD_NOTE.neutral}`}>
          <p className="font-semibold">Revoked {fmtDate(c.revoked_at)}</p>
          {c.revoked_reason && <p className="mt-1 break-words">{c.revoked_reason}</p>}
        </div>
      )}

      {/* Print-friendly contract body */}
      <article className="bg-white text-gray-900 rounded-lg border border-un1t-border p-6 md:p-8 mb-6 print:rounded-none print:border-0 print:p-0 print:bg-white">
        <ContractBody markdown={c.body_rendered} />

        {/* Dual signature block */}
        <div className="mt-10 pt-6 border-t border-gray-300 grid grid-cols-1 sm:grid-cols-2 gap-6">
          <SignatureBlock
            label={`For ${entityLabel}`}
            name={c.issuer_signature}
            timestamp={c.issued_at}
            zone={zone}
            viewerZone={viewerZone}
          />
          {c.status === 'signed' ? (
            <SignatureBlock
              label="Employee / Contractor"
              name={c.signature_value}
              timestamp={c.signed_at}
              ip={c.signed_ip}
              zone={zone}
              viewerZone={viewerZone}
            />
          ) : (
            <div>
              <p className="text-[10px] uppercase tracking-wider text-gray-500">Employee / Contractor</p>
              <p className="mt-2 italic text-gray-400 text-sm">Awaiting signature</p>
            </div>
          )}
        </div>
      </article>

      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <ContractPrintButton />
        {/* CONTRACTS-PDF.1 — the stored dual-signed artifact. Plain <a>
            (not <Link>) because the route 302s to a signed Storage URL,
            which is a real navigation, not a client-side route. */}
        {canDownloadPdf && (
          <a
            href={`/api/contracts/${c.id}/pdf`}
            className={buttonClasses({ variant: 'secondary', size: 'sm', className: TOUCH })}
          >Download PDF</a>
        )}
        {pdfMissing && <ContractPdfGenerateButton contractId={c.id} canGenerate={canGeneratePdf} />}
        {canResend && <ContractResendButton contractId={c.id} />}
        {canRevoke && (
          <>
            <ContractRevokeButton contractId={c.id} />
            <ContractRevokeButton contractId={c.id} reissueAfter={c.id} label="Revoke & re-issue" />
          </>
        )}
        {canManageDraft && <ContractDraftActions contractId={c.id} />}
        {canReissue && (
          <Link
            href={`/contracts/issue?from=${c.id}`}
            className={buttonClasses({ variant: 'secondary', size: 'sm', className: TOUCH })}
          >Re-issue</Link>
        )}
      </div>

      <style>{`
        @media print {
          body { background: white; }
        }
      `}</style>
    </div>
  )
}

function SignatureBlock({ label, name, timestamp, ip, zone, viewerZone }) {
  return (
    <div>
      <p className="text-[10px] uppercase tracking-wider text-gray-500">{label}</p>
      <p className="mt-2 font-serif text-2xl italic" style={{ fontFamily: 'Georgia, serif' }}>
        {name || ''}
      </p>
      <p className="text-[10px] text-gray-500 mt-1">
        Signed {contractSignedStamp(timestamp, zone, viewerZone)}
        {ip ? ` · ${ip}` : ''}
      </p>
    </div>
  )
}

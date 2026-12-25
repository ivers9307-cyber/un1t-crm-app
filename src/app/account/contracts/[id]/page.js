// /account/contracts/[id] — recipient's view of one contract.
//   - Shows the issuer's countersignature.
//   - When status is issued/viewed, shows the sign form.
//   - When signed, shows the dual-signature block (timestamp+IP).
//   - When declined/revoked, shows the explanation.
// First-view side-effect (issued -> viewed) happens inside the
// GET /api/contracts/[id] route, but here we render straight from
// Supabase to avoid a round trip; the explicit "viewed" tick will
// fire when the recipient navigates here via the API path or
// reloads after a state change.

import { redirect, notFound } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import { contractCountersignatureLabel } from '@/lib/contracting-entity'
import ContractSignForm from '@/components/ContractSignForm'
import ContractPrintButton from '@/components/ContractPrintButton'
import ContractPdfGenerateButton from '@/components/ContractPdfGenerateButton'
import ContractBody from '@/components/ContractBody'
import { contractZone, contractStamp, contractSignedStamp } from '@/lib/contract-display-time'
import { viewerZoneOf } from '@/lib/display-zone'
import { logError } from '@/lib/log'
import { PageHeader, buttonClasses } from '@/components/ui'
import BackLink from '@/components/BackLink'
import LoadProblem from '@/components/LoadProblem'
import { CARD_NOTE } from '@/components/approvals/card-styles'
import { TOUCH } from '@/components/contracts/look'

export const dynamic = 'force-dynamic'

export default async function AccountContractDetail(props) {
  const params = await props.params;
  const user = await getCurrentUser()
  if (!user) redirect('/login')

  const db = createServerClient()
  const { data: c, error } = await db
    .from('contracts')
    .select(`
      *,
      profile:profiles!profile_id (id, full_name, email),
      issuer:profiles!issued_by (id, full_name),
      template:contract_templates!template_id (name, version),
      location:locations!location_id ( id, timezone )
    `)
    .eq('id', params.id)
    .maybeSingle()
  // A malformed id (22P02) can match nothing, so it stays "not found"; any
  // other failed read says so.
  if (error && error.code !== '22P02') {
    logError('account/contracts', 'own contract read failed', { id: params.id, err: error.message })
    return (
      <div className="max-w-3xl px-4 py-5 md:px-8">
        <BackLink href="/account/contracts">Your contracts</BackLink>
        <LoadProblem title="This contract did not load" />
      </div>
    )
  }
  if (!c) notFound()
  // Hard guard — RLS would block this anyway, but the explicit
  // check gives a friendlier 404 than a SELECT-no-rows.
  if (c.profile_id !== user.id) notFound()
  // CONTRACTS-DRAFT.1 — this page is recipient-only (no master/owner
  // branch exists here, unlike the admin detail page), so the check
  // is unconditional: a draft is issuer-side work-in-progress the
  // recipient was never notified about, full stop.
  if (c.status === 'draft') notFound()
  // TZ.16 (D3 = A) — the contract's studio zone; the abbreviation follows only
  // when it differs from the viewer's active studio.
  const zone = contractZone(c, user)
  const viewerZone = viewerZoneOf(user)
  const fmtDate = (iso) => contractStamp(iso, zone, viewerZone)

  // First-time view-tracking — best-effort flip from issued -> viewed
  // straight from this page so the issuer sees signal even if the
  // recipient never hits the API GET separately. Can never touch a
  // draft: guarded on status === 'issued', and a draft is already
  // notFound()'d above.
  if (c.status === 'issued') {
    await db.from('contracts')
      .update({ status: 'viewed', viewed_at: new Date().toISOString() })
      .eq('id', c.id)
      .eq('status', 'issued')
    c.status = 'viewed'
  }

  // LEGALENT.1 — the countersignature label asserts the CONTRACTING
  // COMPANY on the member's own copy of the document, including its
  // print view. It is read from the contract's own FROZEN
  // variables_data, never resolved live, so signing this page and then
  // configuring org_settings can never change what an executed
  // document says about who it is with. Same helper as the issuer
  // page, the mobile screen and the stored PDF.
  const entityLabel = contractCountersignatureLabel(c)

  const signed = c.status === 'signed'
  const declined = c.status === 'declined'
  const revoked = c.status === 'revoked'
  const pending = c.status === 'issued' || c.status === 'viewed'

  return (
    <div className="max-w-3xl px-4 py-5 md:px-8 print:p-0 print:max-w-none">
      <BackLink href="/account/contracts">Your contracts</BackLink>
      <PageHeader
        className="print:hidden"
        title={c.template?.name || 'Contract'}
        context={<>Issued by {c.issuer?.full_name} on {fmtDate(c.issued_at)}</>}
      />

      {revoked && (
        <div className={`mb-4 print:hidden ${CARD_NOTE.neutral}`}>
          <p className="font-semibold">This contract has been withdrawn.</p>
          {c.revoked_reason && <p className="mt-1 break-words">{c.revoked_reason}</p>}
          <p className="mt-1">No action required.</p>
        </div>
      )}
      {declined && (
        <div className={`mb-4 print:hidden ${CARD_NOTE.bad}`}>
          <p className="font-semibold">You declined this contract.</p>
          {c.declined_reason && <p className="mt-1 break-words">{c.declined_reason}</p>}
        </div>
      )}

      {/* Print-friendly contract body */}
      <article className="bg-white text-gray-900 rounded-lg border border-un1t-border p-6 md:p-8 mb-6 print:rounded-none print:border-0 print:p-0 print:bg-white">
        <ContractBody markdown={c.body_rendered} />

        <div className="mt-10 pt-6 border-t border-gray-300 grid grid-cols-1 sm:grid-cols-2 gap-6">
          <SignatureBlock
            label={`For ${entityLabel}`}
            name={c.issuer_signature}
            timestamp={c.issued_at}
            zone={zone}
            viewerZone={viewerZone}
          />
          {signed ? (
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
              <p className="mt-2 italic text-gray-400 text-sm">
                {pending ? 'Awaiting your signature below' : '—'}
              </p>
            </div>
          )}
        </div>
      </article>

      {pending && (
        <ContractSignForm
          contract={c}
          recipientName={user.full_name}
          impersonating={!!(user.impersonatingFrom || user.supportSession)}
          issuerLabel={entityLabel}
        />
      )}

      <div className="flex flex-wrap items-center gap-2 mt-4 print:hidden">
        <ContractPrintButton />
        {/* CONTRACTS-PDF.1 — the stored dual-signed artifact. Plain <a>
            (not <Link>) because the route 302s to a signed Storage URL,
            which is a real navigation, not a client-side route. */}
        {c.signed_pdf_path && (
          <a
            href={`/api/contracts/${c.id}/pdf`}
            className={buttonClasses({ variant: 'secondary', size: 'sm', className: TOUCH })}
          >Download PDF</a>
        )}
        {/* CONTRACTS-PDF.2 — signed before PDFs were stored: say so (the
            recipient cannot generate it; an administrator can, from the
            issuer's page). */}
        {c.status === 'signed' && !c.signed_pdf_path && (
          <ContractPdfGenerateButton contractId={c.id} canGenerate={false} />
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

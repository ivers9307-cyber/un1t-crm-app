import { redirect } from 'next/navigation'
import ContractDocument from '@/components/contracts/ContractDocument'
import ContractSignForm from '@/components/ContractSignForm'
import { StepHead, WideLink } from '@/components/setup/parts'
import { contractCountersignatureLabel } from '@/lib/contracting-entity'
import { contractZone } from '@/lib/contract-display-time'
import { viewerZoneOf } from '@/lib/display-zone'
import { checkedWrite } from '@/lib/checked-write'
import { after, loadSetupPage } from '../load'

export default async function SetupContractPage() {
  const { user, db, setup } = await loadSetupPage('contract')
  const step = setup.steps.find((s) => s.key === 'contract')
  if (!step) redirect('/setup')
  const next = <WideLink href={after(setup, 'contract')}>Continue</WideLink>
  if (!setup.contractId) {
    return (
      <>
        <StepHead setup={setup} step="contract" title="Your contract" lead="It is not ready yet. We email you when it is, and it appears here. You can carry on with the rest." />
        {next}
      </>
    )
  }
  const { data: contract, error } = await db.from('contracts').select('*, location:locations!location_id(id, timezone)')
    .eq('id', setup.contractId).eq('profile_id', user.id).neq('status', 'draft').maybeSingle()
  if (error || !contract) throw new Error('own contract could not be read')
  if (contract.status === 'issued') {
    // As on /account/contracts: the issuer sees that it was opened.
    await checkedWrite('my-setup', () => db.from('contracts').update({ status: 'viewed', viewed_at: new Date().toISOString() })
      .eq('id', contract.id).eq('status', 'issued'), { message: 'contract not marked viewed', meta: { id: contract.id } })
    contract.status = 'viewed'
  }
  const label = contractCountersignatureLabel(contract)
  const waiting = contract.status === 'viewed'
  const lead = waiting ? 'Read it all, then sign at the end.'
    : contract.status === 'signed' ? 'Signed. We emailed you a copy, and it stays in your account.' : step.words
  return (
    <>
      <StepHead setup={setup} step="contract" title="Your contract" lead={lead} />
      {!waiting && <div className="mb-5">{next}</div>}
      <ContractDocument contract={contract} entityLabel={label} zone={contractZone(contract, user)} viewerZone={viewerZoneOf(user)} />
      {waiting && <ContractSignForm contract={{ id: contract.id }} recipientName={user.full_name} issuerLabel={label} />}
    </>
  )
}

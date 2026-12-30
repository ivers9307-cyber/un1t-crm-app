// The contract as the person it is for reads it: the frozen text and both
// signatures. Their account page and their setup draw the same one.
import ContractBody from '@/components/ContractBody'
import { contractSignedStamp } from '@/lib/contract-display-time'

export default function ContractDocument({ contract: c, entityLabel, zone, viewerZone }) {
  const pending = c.status === 'issued' || c.status === 'viewed'
  return (
    <article className="bg-white text-gray-900 rounded-lg border border-un1t-border p-5 md:p-8 mb-6 break-words print:rounded-none print:border-0 print:p-0 print:bg-white">
      <ContractBody markdown={c.body_rendered} />

      <div className="mt-10 pt-6 border-t border-gray-300 grid grid-cols-1 sm:grid-cols-2 gap-6">
        <SignatureBlock label={`For ${entityLabel}`} name={c.issuer_signature} timestamp={c.issued_at} zone={zone} viewerZone={viewerZone} />
        {c.status === 'signed' ? (
          <SignatureBlock label="Employee / Contractor" name={c.signature_value} timestamp={c.signed_at} ip={c.signed_ip} zone={zone} viewerZone={viewerZone} />
        ) : (
          <div>
            <p className="text-xs text-gray-600">Employee / Contractor</p>
            <p className="mt-2 italic text-gray-600 text-sm">{pending ? 'Awaiting your signature below' : '—'}</p>
          </div>
        )}
      </div>
    </article>
  )
}

function SignatureBlock({ label, name, timestamp, ip, zone, viewerZone }) {
  return (
    <div>
      <p className="text-xs text-gray-600">{label}</p>
      <p className="mt-2 font-serif text-2xl italic" style={{ fontFamily: 'Georgia, serif' }}>
        {name || ''}
      </p>
      <p className="text-xs text-gray-600 mt-1">
        Signed {contractSignedStamp(timestamp, zone, viewerZone)}
        {ip ? ` · ${ip}` : ''}
      </p>
    </div>
  )
}

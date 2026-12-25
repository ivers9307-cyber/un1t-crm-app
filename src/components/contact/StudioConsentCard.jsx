// CARDLENS.10 — marketing consent per studio (contact_location_preferences),
// read-only, for a person with two or more studios the viewer can act at.
// WhatsApp STOP / START are per studio (WAORGNUMBER.3) and a studio's email
// sends check that studio's row (LOCCOMMS.5), so one contact-wide flag hid
// what actually applies. No row at a studio = not on that studio's list.
// Edits stay with the Marketing preferences card and the preference centre.

import { Card, Tag } from '@/components/ui'

const CHANNELS = [
  { key: 'email_marketing', label: 'Email marketing' },
  { key: 'whatsapp_marketing', label: 'WhatsApp marketing' },
]

function cell(row, key) {
  if (!row) return { text: 'Not on list', tone: 'neutral' }
  return row[key] === true
    ? { text: 'On', tone: 'mint' }
    : { text: 'Off', tone: 'rose' }
}

/**
 * @param {{ studios: Array<{ locationId: string, name: string }>, rows: Array<object>|null }} p
 *   rows null = the read failed
 */
export default function StudioConsentCard({ studios = [], rows }) {
  if (!Array.isArray(studios) || studios.length < 2) return null
  const byLoc = new Map((rows || []).map((r) => [r.location_id, r]))
  return (
    <Card title="Consent by studio">
      {rows == null ? (
        <p className="text-sm text-un1t-danger">Could not load consent by studio.</p>
      ) : (
        <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr>
              <th className="text-left font-normal text-un1t-subtle" scope="col"><span className="sr-only">Channel</span></th>
              {studios.map((s) => (
                <th key={s.locationId} scope="col" className="pb-1 pr-2 text-left align-bottom text-xs font-semibold text-un1t-subtle">{s.name}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {CHANNELS.map((c) => (
              <tr key={c.key}>
                <th scope="row" className="text-left py-1.5 pr-2 font-normal text-un1t-text">{c.label}</th>
                {studios.map((s) => {
                  const v = cell(byLoc.get(s.locationId), c.key)
                  return <td key={s.locationId} className="py-1.5 pr-2"><Tag tone={v.tone}>{v.text}</Tag></td>
                })}
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}
    </Card>
  )
}

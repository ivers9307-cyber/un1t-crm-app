// IPLOG.1 — the addresses a person used on the public site, on their contact
// page. Server component, display only: the rows come from loadContactIpLogFor()
// (src/lib/contact-ip-log.js), already limited to the studios where the viewer
// is an owner or manager, and the page renders this card for nobody else.
//
// Closed by default, like the consent history beside it: the summary line
// carries the latest address, the rows open underneath. No client state.

import { ChevronRight } from 'lucide-react'
import { formatRecordTime, zoneForStudio } from '@/lib/record-time'
import { ipLogLabel, IP_LOG_CARD_ROWS, IP_LOG_RETENTION_DAYS } from '@/lib/contact-ip-log'
import StudioTag from './StudioTag'

const WHEN = Object.freeze({ day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
const KEPT_MONTHS = Math.round(IP_LOG_RETENTION_DAYS / 30.44)

/**
 * @param {object} props
 * @param {Array<{ id: string, created_at: string, action: string, detail: string|null, ip_address: string, location_id: string, paid: boolean|null }>} [props.rows] newest first
 * @param {boolean} [props.error] the rows could not be read
 * @param {Record<string, string>} [props.studioNames] studioNameMap() output: empty for a one-studio person
 * @param {Record<string, string>|null} [props.zones] location id → zone
 * @param {string|null} [props.timezone] the contact's home studio zone (the fallback)
 * @param {string|null} [props.viewerZone] the viewer's zone; the row's zone is named only when it differs
 */
export default function ContactIpLogCard({ rows = [], error = false, studioNames = {}, zones = null, timezone = null, viewerZone = null }) {
  const list = Array.isArray(rows) ? rows : []
  const latest = list[0]?.ip_address || null
  return (
    <details className="group rounded-xl border border-un1t-border bg-un1t-bg">
      <summary className="flex min-h-[44px] cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 rounded-xl px-4 py-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-un1t-accent [&::-webkit-details-marker]:hidden">
        <ChevronRight className="h-4 w-4 shrink-0 text-un1t-subtle transition-transform group-open:rotate-90" aria-hidden="true" />
        <h3 className="text-sm font-semibold text-un1t-text">IP addresses</h3>
        {latest && (
          <span className="text-sm text-un1t-subtle">
            Latest: <span className="break-all font-mono text-un1t-text">{latest}</span>
          </span>
        )}
        <span className="text-sm text-un1t-subtle sm:ml-auto">Owners and managers only</span>
      </summary>

      <div className="border-t border-un1t-border px-4 py-3">
        {error ? (
          <p className="text-sm text-un1t-danger">The IP addresses could not be loaded. Reload the page to try again.</p>
        ) : list.length === 0 ? (
          <p className="text-sm text-un1t-subtle">No addresses recorded yet.</p>
        ) : (
          <ul className="divide-y divide-un1t-border">
            {list.map((row) => (
              <li key={row.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
                <span className="w-44 shrink-0 text-un1t-subtle">
                  {formatRecordTime(row.created_at, zoneForStudio(zones, row.location_id, timezone), WHEN, 'en-IE', viewerZone)}
                </span>
                <span className="min-w-0 flex-1 text-un1t-text">{ipLogLabel(row)}</span>
                <StudioTag locationId={row.location_id} names={studioNames} />
                <span className="break-all font-mono text-un1t-text">{row.ip_address}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-sm text-un1t-subtle">
          The address a person used when they sent a form, started a payment or changed their preferences on the public site.
          {' '}Each one is kept for {KEPT_MONTHS} months.
          {list.length >= IP_LOG_CARD_ROWS ? ` Showing the latest ${IP_LOG_CARD_ROWS}.` : ''}
        </p>
      </div>
    </details>
  )
}

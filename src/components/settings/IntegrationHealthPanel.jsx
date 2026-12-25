// INTEGONE.3 — the body of the retired /settings/integration-health page
// (FEAT-INTEG-HEALTH.1), now the hub's Health view
// (/settings/integrations-hub?view=health). Pure render: the hub page runs
// getIntegrationHealth for ONE studio out of its own org-scoped location list
// and hands the rows in, so this component never reads anything and a location
// outside the viewer's scope can never reach it.
//
// Server component (no state). The studio picker is server-rendered Links, the
// same shape as the section strip on /settings/locations/[id], so each studio
// is a shareable URL.

import Link from 'next/link'
import { Tag } from '@/components/ui'
import { chipClasses, TEXT_LINK } from '@/components/field-classes'
import { hubViewHref } from '@/lib/integrations-hub-links'

// The word always goes with the colour.
export const HEALTH_STATUS = {
  ok: { label: 'Healthy', tone: 'mint' },
  warn: { label: 'Degraded', tone: 'apricot' },
  down: { label: 'Down', tone: 'rose' },
  unknown: { label: 'Unknown', tone: 'neutral' },
}

export function ago(iso, now = Date.now()) {
  if (!iso) return '—'
  const secs = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000))
  if (secs < 90) return 'just now'
  if (secs < 3600) return `${Math.round(secs / 60)}m ago`
  if (secs < 86400) return `${Math.round(secs / 3600)}h ago`
  return `${Math.round(secs / 86400)}d ago`
}

/**
 * @param {object} props
 * @param {Array}  props.rows                getIntegrationHealth() rows for the selected studio
 * @param {string} props.overall             worstStatus(rows)
 * @param {string|null} props.locationName   the selected studio's name
 * @param {Array<{id: string, name: string}>} props.locations  the studios in scope (the hub's own list)
 * @param {string|null} props.selectedLocationId
 */
export default function IntegrationHealthPanel({ rows = [], overall = 'unknown', locationName = null, locations = [], selectedLocationId = null }) {
  const o = HEALTH_STATUS[overall] || HEALTH_STATUS.unknown
  return (
    <div className="max-w-3xl" data-testid="integration-health-panel">
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-bold text-un1t-text">
          Integration health{locationName ? <span className="font-medium text-un1t-subtle"> · {locationName}</span> : null}
        </h2>
        <Tag tone={o.tone}>{o.label}</Tag>
      </div>
      <p className="mb-4 text-sm text-un1t-subtle">
        One place to see whether anything has stopped working without telling you: scheduled jobs, WhatsApp, webhook processing, Glofox, Xero and email delivery. Anything degraded shows what to do about it.
      </p>

      {locations.length > 1 ? (
        <div className="mb-4 flex flex-wrap items-center gap-2" role="group" aria-label="Studio">
          {locations.map((l) => {
            const selected = l.id === selectedLocationId
            return (
              <Link
                key={l.id}
                href={hubViewHref('health', l.id)}
                aria-current={selected ? 'page' : undefined}
                className={chipClasses(selected)}
              >
                {l.name}
              </Link>
            )
          })}
        </div>
      ) : null}

      {rows.length === 0 ? (
        <p className="border-y border-un1t-border py-6 text-center text-sm text-un1t-subtle">No integrations to report.</p>
      ) : (
        <ul className="divide-y divide-un1t-border border-y border-un1t-border">
          {rows.map((r) => {
            const s = HEALTH_STATUS[r.status] || HEALTH_STATUS.unknown
            return (
              <li key={r.key} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 py-3">
                <div className="min-w-0 flex-[1_1_220px] text-sm">
                  <p className="font-medium text-un1t-text">{r.name}</p>
                  <p className="break-words text-un1t-subtle">{r.detail}</p>
                  {r.remedy ? (
                    <p className="mt-1 break-words text-un1t-subtle">
                      {r.remedy}
                      {r.href ? <>{' '}<Link href={r.href} className={TEXT_LINK}>Fix →</Link></> : null}
                    </p>
                  ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {r.lastSuccess ? <span className="text-sm text-un1t-subtle">last ok {ago(r.lastSuccess)}</span> : null}
                  <Tag tone={s.tone}>{s.label}</Tag>
                </div>
              </li>
            )
          })}
        </ul>
      )}

      <p className="mt-4 text-sm text-un1t-subtle">
        Read from the scheduled jobs&apos; last runs, WhatsApp number quality and token status, webhooks that could not be processed, the Glofox &amp; Xero connections, and email bounces and complaints (last 24h).
      </p>
    </div>
  )
}

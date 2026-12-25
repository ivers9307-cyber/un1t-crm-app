'use client'

// HOST-PORTAL.8 — Event booking fees card on /accounting. Org-wide
// rollup of the per-ticket booking fee the platform earned on host events
// (race_payments.application_fee_cents, settled rows only): headline
// total, per-host table, per-month mini-list. Fetch/loading pattern
// mirrors HuntInboxesCard; unlike it, a 403 renders NOTHING. Any other
// failure says the figures are not known.

import { useCallback, useEffect, useState } from 'react'
import { Loading, Stat } from '@/components/ui'
import FormSection from '@/components/FormSection'
import { Notice } from '@/components/contact/profile-ui'
import RecordTable from '@/components/requests/RecordTable'
import { PLATFORM_NAME } from '@/lib/brand-name'

const eur = new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' })
const fmtCents = (cents) => eur.format((Number(cents) || 0) / 100)

export default function EventFeesCard() {
  const [data, setData] = useState(null)
  const [hidden, setHidden] = useState(false)
  const [failed, setFailed] = useState(false)

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/accounting/event-fees')
      if (res.status === 403) { setHidden(true); return }
      const json = await res.json()
      if (!json.success) { setFailed(true); return }
      setData(json.data)
    } catch {
      setFailed(true)
    }
  }, [])

  useEffect(() => { load() }, [load])

  if (hidden) return null

  return (
    <FormSection
      title="Event booking fees"
      hint={`The per-ticket booking fee ${PLATFORM_NAME} earned on hosted events, across every host in this organisation. Settled payments only; Revolut and internal bookings carry no fee.`}
    >
      {failed ? (
        <Notice role="alert">The event booking fees could not be loaded. Reload the page to try again.</Notice>
      ) : data === null ? (
        <Loading inline />
      ) : data.paidCount === 0 ? (
        <p className="text-sm text-un1t-subtle">No event fees yet.</p>
      ) : (
        <>
          <Stat label="Earned" value={fmtCents(data.total_fee_cents)} hint={`from ${data.paidCount} paid booking${data.paidCount === 1 ? '' : 's'}`} className="sm:max-w-xs" />
          <RecordTable
            rows={data.perHost || []}
            rowKey={(h) => h.host_id}
            columns={[
              { key: 'host', header: 'Host', lead: true, render: (h) => h.name },
              { key: 'paid', header: 'Paid bookings', align: 'right', render: (h) => h.paidCount },
              { key: 'fees', header: 'Fees', align: 'right', render: (h) => fmtCents(h.fee_cents) },
            ]}
          />
          {(data.perMonth || []).length > 0 && (
            <div>
              <h3 className="mb-1 text-sm font-semibold text-un1t-text">By month</h3>
              <ul className="divide-y divide-un1t-border text-sm tabular-nums">
                {data.perMonth.map((m) => (
                  <li key={m.month} className="flex items-center justify-between py-2">
                    <span className="text-un1t-subtle">{m.month}</span>
                    <span className="text-un1t-text">{fmtCents(m.fee_cents)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </FormSection>
  )
}

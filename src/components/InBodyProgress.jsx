'use client'
// InBodyProgress.jsx — CONSULTATIONS SP1
//
// Body-composition progress from InBody (LookInBody) scans. Shows a
// headline of the latest scan plus lazy line charts of weight / body-fat
// / muscle over time. No data fetching — `scans` comes from the page.
//
// Props:
//   scans — Array<inbody_scans row> with weight_kg / pbf_percent /
//           smm_kg / inbody_score / scanned_at
//
// recharts is heavy (~150KB), so the chart block is split into its own
// chunk via next/dynamic (ssr:false) — same pattern as
// MembershipFlowsChart — so it only ships when a contact actually has
// scans to plot.

import dynamic from 'next/dynamic'
import { Card, Stat } from '@/components/ui'
import { chartSeries } from '@/lib/chart-theme'
import InBodySyncButton from './InBodySyncButton'
import { latestScan, scanSeries } from '@/lib/consultations-view'
import { formatRecordDay, zoneForStudio } from '@/lib/record-time'

const InBodyCharts = dynamic(() => import('./InBodyCharts'), {
  ssr: false,
  loading: () => <p className="text-sm text-un1t-subtle">Loading charts…</p>,
})

// A measure the scan does not hold is left out.
function Measure({ label, value, unit }) {
  if (value == null) return null
  return <Stat label={label} value={unit ? <>{value}<span className="text-sm font-normal text-un1t-subtle"> {unit}</span></> : value} />
}

// CONTACTDATES.1 — `zones` is location id → zone and `timezone` the contact's
// home studio zone: the latest scan's day is on the clock of its studio.
export default function InBodyProgress({ scans = [], contactId, zones = null, timezone = null }) {
  if (!scans || scans.length === 0) {
    return (
      <Card title="InBody">
        <p className="text-sm text-un1t-subtle">
          No InBody scans yet. If this member has been scanned on the machine, pull their history now.
        </p>
        {contactId && <InBodySyncButton contactId={contactId} />}
      </Card>
    )
  }

  const latest = latestScan(scans)
  const scannedOn = formatRecordDay(latest?.scanned_at, zoneForStudio(zones, latest?.location_id, timezone))

  return (
    <Card title="InBody">
      {scannedOn && <p className="mb-3 text-sm text-un1t-subtle">Latest scan · {scannedOn}</p>}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4">
        <Measure label="Weight" value={latest?.weight_kg} unit="kg" />
        <Measure label="Body fat" value={latest?.pbf_percent} unit="%" />
        <Measure label="Muscle" value={latest?.smm_kg} unit="kg" />
        <Measure label="InBody score" value={latest?.inbody_score} />
      </div>

      <InBodyCharts
        series={[
          { key: 'weight_kg', label: 'Weight (kg)', color: chartSeries(0), data: scanSeries(scans, 'weight_kg') },
          { key: 'pbf_percent', label: 'Body fat (%)', color: chartSeries(1), data: scanSeries(scans, 'pbf_percent') },
          { key: 'smm_kg', label: 'Muscle (kg)', color: chartSeries(2), data: scanSeries(scans, 'smm_kg') },
        ]}
      />

      {contactId && <InBodySyncButton contactId={contactId} />}
    </Card>
  )
}

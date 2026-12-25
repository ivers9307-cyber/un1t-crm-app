// ADS-REPORT.3: the key figures at the top of /dashboard/ads.
//
// Cost per booked class leads: it is the figure that says whether the spend is
// working. Presentational only (RSC-compatible).

import { Figure, Figures } from '@/components/dashboard/Report'

function formatEuro(n) {
  if (n == null || Number.isNaN(n)) return null
  return `€${Number(n).toLocaleString('en-IE', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`
}

function formatPercent(n) {
  if (n == null || Number.isNaN(n)) return null
  return `${n}%`
}

export default function AdsKpiStrip({ kpis }) {
  const { spend, bookings, cpa, ctr, active_ads: activeAds } = kpis || {}

  return (
    <Figures>
      <Figure label="Cost per booked class" value={formatEuro(cpa)} hint={cpa == null && bookings === 0 ? 'No bookings from ads yet' : undefined} />
      <Figure label="Spend" value={formatEuro(spend)} />
      <Figure label="Bookings" value={bookings} />
      <Figure label="Click-through rate" value={formatPercent(ctr)} hint="all ads together" />
      <Figure label="Active ads" value={activeAds} />
    </Figures>
  )
}

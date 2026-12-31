// PHONEMKT.1 — the Ads report for the active studio: the web Ads page's last 30
// days (key figures, spend and bookings by day, every ad) and the trial page's
// steps. Read-only. Gated on `dashboard_ads`, the web key the routes enforce.
import { useCallback, useState } from 'react'
import { View } from 'react-native'
import { useAuth } from '../../../lib/auth-context'
import { canDashboard } from '../../../lib/permissions'
import { fetchAdsReport } from '../../../lib/marketing-api'
import { count, euro, everyDay, notRunning } from '../../../lib/marketing-report'
import { studioDateTimeLabel } from '../../../lib/studio-zone'
import { useStudioZone } from '../../../lib/use-studio-zone'
import { useReport } from '../../../lib/use-report'
import { Text } from '../../../components/ui/Text'
import Button from '../../../components/ui/Button'
import ListRow from '../../../components/ui/ListRow'
import Notice from '../../../components/ui/Notice'
import SectionTitle from '../../../components/ui/SectionTitle'
import Tag from '../../../components/ui/Tag'
import { KpiCard, KpiRow } from '../../../components/dashboard/cards'
import { DayBars, Loaded, NotAvailable, Quiet, ReportPage } from '../../../components/marketing/ReportBits'
import TrialSteps from '../../../components/marketing/TrialSteps'

const FIRST_ADS = 10

function AdRow({ ad, first }) {
  return (
    <ListRow
      first={first}
      title={ad.name}
      detail={(
        <>
          <Quiet className="mt-0.5">{euro(ad.spend)} spent · {count(ad.bookings)} booked</Quiet>
          <Quiet>{count(ad.impressions)} impressions · {ad.ctr}% click-through</Quiet>
          <Quiet>{count(ad.link_clicks)} link clicks · {count(ad.landing_page_views)} landing views</Quiet>
        </>
      )}
      tags={notRunning(ad) ? <Tag>Not running</Tag> : null}
      right={ad.cpa == null ? null : (
        <View className="items-end">
          <Text className="text-row font-semibold text-un1t-text">{euro(ad.cpa)}</Text>
          <Text className="text-[13px] text-un1t-subtle">per booking</Text>
        </View>
      )}
    />
  )
}

function Figures({ data, zone }) {
  const [all, setAll] = useState(false)
  const { kpis, perAd, sync } = data
  const days = everyDay(data.trend)
  const ads = all ? perAd : perAd.slice(0, FIRST_ADS)
  return (
    <>
      <Quiet className="mb-3">
        Last {data.days} days{sync.lastSyncedAt ? `, updated ${studioDateTimeLabel(sync.lastSyncedAt, zone)}` : ''}
      </Quiet>
      {sync.failing ? (
        <Notice tone="apricot" className="mb-3">The last update from the ad account failed, so these figures may be behind. The web Ads page shows the reason.</Notice>
      ) : null}
      {!sync.connected ? (
        <Notice className="mb-3">No ad account is connected for this studio. Connect one on the web, in Settings.</Notice>
      ) : null}

      <KpiRow>
        <KpiCard label="Cost per booked class" value={euro(kpis.cpa)} sublabel={kpis.bookings === 0 ? 'No bookings from ads yet' : null} />
        <KpiCard label="Spend" value={euro(kpis.spend)} />
      </KpiRow>
      <KpiRow>
        <KpiCard label="Bookings" value={count(kpis.bookings)} />
        <KpiCard label="Click-through rate" value={`${kpis.ctr}%`} sublabel="all ads together" />
      </KpiRow>
      <Quiet>{count(kpis.active_ads)} active {kpis.active_ads === 1 ? 'ad' : 'ads'}</Quiet>

      <SectionTitle>Day by day</SectionTitle>
      {days.length === 0 ? <Quiet>No spend or bookings in this period.</Quiet> : (
        <>
          <DayBars title="Spend" days={days} field="spend" format={euro} />
          <DayBars title="Bookings" days={days} field="bookings" format={count} />
        </>
      )}

      <SectionTitle>By ad</SectionTitle>
      {perAd.length === 0 ? <Quiet>No ads yet.</Quiet> : (
        <>
          <Quiet className="mb-1">Cheapest booking first</Quiet>
          {ads.map((ad, i) => <AdRow key={ad.ad_id} ad={ad} first={i === 0} />)}
          {perAd.length > FIRST_ADS ? (
            <Button variant="secondary" size="sm" label={all ? 'Show fewer' : `Show all ${perAd.length} ads`} onPress={() => setAll(!all)} className="mt-2 self-start" />
          ) : null}
        </>
      )}
    </>
  )
}

export default function AdsReport() {
  const { profile, activeLocation } = useAuth()
  const zone = useStudioZone()
  const [refreshKey, setRefreshKey] = useState(0)
  const locationId = activeLocation?.id
  const canView = Boolean(locationId) && canDashboard(profile, 'dashboard_ads', activeLocation)

  const load = useCallback(() => fetchAdsReport(locationId), [locationId])
  const report = useReport(canView ? load : null)

  if (!canView) return <NotAvailable what="The ads report isn’t switched on" studio={activeLocation?.name} />
  return (
    <ReportPage onRefresh={() => { setRefreshKey((k) => k + 1); return report.reload() }}>
      <Loaded report={report}>{(data) => <Figures data={data} zone={zone} />}</Loaded>
      <TrialSteps key={locationId} locationId={locationId} refreshKey={refreshKey} />
    </ReportPage>
  )
}

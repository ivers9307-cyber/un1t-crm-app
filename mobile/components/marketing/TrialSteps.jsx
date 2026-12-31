// PHONEMKT.1 — the trial page's steps on the phone's Ads report: the same
// answer, and the same words, as the web's AdsTrialStepsPanel. Counts only.
// An organisation with no trial page has no section.
import { useCallback, useEffect, useState } from 'react'
import { View } from 'react-native'
import { TRIAL_STEP_RANGES, DEFAULT_TRIAL_STEP_RANGE } from 'shared/trial-step-ranges'
import { Text } from '../ui/Text'
import ListRow from '../ui/ListRow'
import Notice from '../ui/Notice'
import SectionTitle from '../ui/SectionTitle'
import ChoiceChips from '../ChoiceChips'
import { Loaded, Quiet, StepBar } from './ReportBits'
import { fetchTrialSteps } from '../../lib/marketing-api'
import { biggestDrop, count, dayLabel, plural } from '../../lib/marketing-report'
import { studioDateTimeLabel } from '../../lib/studio-zone'
import { useReport } from '../../lib/use-report'

const RANGES = TRIAL_STEP_RANGES.map(({ key, label }) => ({ key, label }))

function Stages({ stages }) {
  const worst = biggestDrop(stages)
  const top = stages[0]?.visits || 0
  return (
    <View style={{ rowGap: 16 }}>
      {stages.map((s, i) => (
        <View key={s.key}>
          <StepBar
            label={s.label}
            figure={top > 0 ? `${count(s.visits)} · ${s.pctOfTop}%` : count(s.visits)}
            percent={s.visits > 0 ? Math.max(s.pctOfTop, 1) : 0}
            flagged={i === worst}
          />
          {i > 0 && s.dropFromPrev > 0 ? (
            <Text className={`mt-1 text-[15px] ${i === worst ? 'font-medium text-tone-apricot-ink' : 'text-un1t-subtle'}`}>
              −{s.dropFromPrev}% from previous{i === worst ? ', biggest drop' : ''}
            </Text>
          ) : null}
          {s.key === 'class' && (s.chose > 0 || s.skipped > 0) ? (
            <Quiet className="mt-1">{count(s.chose)} chose a class · {count(s.skipped)} skipped</Quiet>
          ) : null}
        </View>
      ))}
    </View>
  )
}

function Steps({ data }) {
  const { stages = [], ads = [], pagePath, window: period } = data
  if (!data.recorded) return <Quiet>Nothing recorded yet. This fills in as people open {pagePath} for this studio.</Quiet>
  const quiet = stages.every((s) => !s.visits) && !data.pickerVisits && ads.length === 0
  return (
    <>
      {data.countedFrom ? (
        <Notice className="mb-4">
          Counted from {studioDateTimeLabel(data.countedFrom, period?.zone)}, when this studio’s first step was recorded. Nothing before that is counted, sales included.
        </Notice>
      ) : null}
      {quiet ? <Quiet>No visits or sales in this period.</Quiet> : (
        <>
          <Stages stages={stages} />
          {data.pickerVisits > 0 ? (
            <Quiet className="mt-5">
              {plural(data.pickerVisits, 'visit')} opened {pagePath} with no studio picked, and {count(data.choseStudio)} chose this studio. The same visits are filed under every studio the page offers, so never add this number across studios.
            </Quiet>
          ) : null}
          {ads.length > 0 ? (
            <View className="mt-5">
              <Text className="text-row font-semibold text-un1t-text" accessibilityRole="header">Trial steps by ad</Text>
              {ads.map((ad, i) => (
                <ListRow
                  key={ad.tag == null ? 'untagged' : `tag:${ad.tag}`}
                  first={i === 0}
                  title={ad.tag ?? 'No ad tag'}
                  detail={`${count(ad.view)} saw the card · ${count(ad.classStep)} class step · ${count(ad.checkout)} reached payment`}
                  right={<Text className="text-[15px] font-semibold text-un1t-text">{count(ad.sales)} bought</Text>}
                />
              ))}
              {data.moreAds > 0 ? <Quiet className="mt-1">{plural(data.moreAds, 'more ad tag', 'more ad tags')} not shown.</Quiet> : null}
            </View>
          ) : null}
          <Text className="mt-4 text-[13px] leading-[18px] text-un1t-subtle">
            A visit is one browser tab, staff visits included. Bought is paid trials from this page’s purchase records, so it can be higher than the step before it.
          </Text>
        </>
      )}
    </>
  )
}

/** `refreshKey` goes up when the page is pulled down. */
export default function TrialSteps({ locationId, refreshKey }) {
  const [range, setRange] = useState(DEFAULT_TRIAL_STEP_RANGE)
  const load = useCallback(() => fetchTrialSteps(locationId, range), [locationId, range])
  const report = useReport(load)
  const { reload } = report
  useEffect(() => { if (refreshKey > 0) reload() }, [refreshKey, reload])

  if (report.data?.available === false) return null
  const period = report.data?.window
  return (
    <View>
      <SectionTitle>Trial page steps</SectionTitle>
      <ChoiceChips options={RANGES} value={range} onChange={setRange} />
      <Quiet className="my-3">
        Visits to the trial page for this studio{period ? `, ${period.since === period.until ? dayLabel(period.since) : `${dayLabel(period.since)} to ${dayLabel(period.until)}`}` : ''}
      </Quiet>
      <Loaded report={report}>{(data) => <Steps data={data} />}</Loaded>
    </View>
  )
}

// PHONEMKT.1 — one sent email: its totals, which links were pressed, and what
// people did next. Three reads, so one that fails hides only itself. Totals
// only: who opened or clicked stays on the web. The server judges the email's
// own studio; the check here only spares a request that would be refused.
import { useCallback, useState } from 'react'
import { View } from 'react-native'
import { useLocalSearchParams } from 'expo-router'
import { OUTCOME_METRICS, OUTCOME_WINDOWS, readOutcome } from 'shared/campaign-outcome'
import { useAuth } from '../../../lib/auth-context'
import { canDashboard } from '../../../lib/permissions'
import { fetchEmailLinks, fetchEmailOutcomes, fetchEmailResult } from '../../../lib/marketing-api'
import { count, emailStatusTag, plural, share, shortLink } from '../../../lib/marketing-report'
import { studioDateTimeLabel } from '../../../lib/studio-zone'
import { useStudioZone } from '../../../lib/use-studio-zone'
import { useReport } from '../../../lib/use-report'
import { Text } from '../../../components/ui/Text'
import Notice from '../../../components/ui/Notice'
import SectionTitle from '../../../components/ui/SectionTitle'
import Tag from '../../../components/ui/Tag'
import ChoiceChips from '../../../components/ChoiceChips'
import { KpiCard, KpiRow } from '../../../components/dashboard/cards'
import { Loaded, NotAvailable, Quiet, ReportPage, StepBar } from '../../../components/marketing/ReportBits'

const WINDOWS = OUTCOME_WINDOWS.map((d) => ({ key: String(d), label: `${d} days` }))
const READING_TONE = { good: 'mint', mild: 'apricot', none: 'neutral' }

function Totals({ email, zone }) {
  const status = emailStatusTag(email.status)
  return (
    <>
      <Text className="text-section font-semibold text-un1t-text">{email.name || 'Untitled'}</Text>
      {email.subject ? <Quiet className="mt-0.5">Subject: {email.subject}</Quiet> : null}
      <Quiet className="mt-0.5">{studioDateTimeLabel(email.sent_at || email.created_at, zone)}</Quiet>
      {status || email.is_resend ? (
        <View className="mt-2 flex-row flex-wrap gap-1.5">
          {status ? <Tag tone={status.tone}>{status.label}</Tag> : null}
          {email.is_resend ? <Tag>Resend to people who had not opened</Tag> : null}
        </View>
      ) : null}
      {email.from_counters ? (
        <Notice tone="apricot" className="mt-3">The live counts could not be read, so these are older stored totals.</Notice>
      ) : null}
      <View className="mt-4">
        <KpiRow>
          <KpiCard label="Opened" value={share(email.open_rate)} sublabel={plural(email.opened, 'person', 'people')} />
          <KpiCard label="Clicked" value={share(email.click_rate)} sublabel={plural(email.clicked, 'person', 'people')} />
        </KpiRow>
        <KpiRow>
          <KpiCard label="Sent" value={count(email.sent)} />
          <KpiCard label="Delivered" value={count(email.delivered)} sublabel={email.delivered == null ? 'not recorded' : null} />
        </KpiRow>
        <KpiRow>
          <KpiCard label="Bounced" value={count(email.bounced)} sublabel={share(email.bounce_rate)} />
          <KpiCard label="Unsubscribed" value={count(email.unsubscribed)} sublabel={plural(email.complained, 'spam report')} />
        </KpiRow>
      </View>
    </>
  )
}

function Links({ links }) {
  if (links.length === 0) return <Quiet>Nobody has clicked a link in this email.</Quiet>
  const top = links[0].unique_clickers || 1
  return (
    <View style={{ rowGap: 14 }}>
      {links.map((l) => (
        <View key={l.url}>
          <StepBar label={shortLink(l.url)} figure={plural(l.unique_clickers, 'person', 'people')} percent={(l.unique_clickers / top) * 100} />
          <Text className="mt-1 text-[13px] text-un1t-subtle">{plural(l.clicks, 'click')} in all</Text>
        </View>
      ))}
    </View>
  )
}

function Outcomes({ data }) {
  const { clicked, not_opened: control } = data
  if (clicked.contacts === 0) return <Quiet>Nobody clicked a link in this email, so there is nothing to attribute to it.</Quiet>
  return (
    <>
      <Quiet>{plural(clicked.contacts, 'person', 'people')} clicked, compared with {count(control.contacts)} who were sent it and never opened it.</Quiet>
      {OUTCOME_METRICS.map((m) => {
        const reading = readOutcome(clicked.rates[m.key], control.rates[m.key])
        return (
          <View key={m.key} className="mt-3 rounded-2xl bg-un1t-surface p-4">
            <Text className="text-row font-semibold text-un1t-text">{m.label}</Text>
            {m.note ? <Text className="mt-0.5 text-[13px] leading-[18px] text-un1t-subtle">{m.note}</Text> : null}
            <Text className="mt-1 text-[15px] text-un1t-text">Clicked: {count(clicked[m.key])} · {share(clicked.rates[m.key])}</Text>
            <Quiet>Never opened: {count(control[m.key])} · {share(control.rates[m.key])}</Quiet>
            <Tag tone={READING_TONE[reading.tone]} className="mt-2 self-start">{reading.text}</Tag>
          </View>
        )
      })}
    </>
  )
}

export default function EmailResult() {
  const { id } = useLocalSearchParams()
  const { profile, activeLocation } = useAuth()
  const zone = useStudioZone()
  const [days, setDays] = useState('7')
  const canView = canDashboard(profile, 'email', activeLocation)

  const loadTotals = useCallback(() => fetchEmailResult(id), [id])
  const loadLinks = useCallback(() => fetchEmailLinks(id), [id])
  const loadOutcomes = useCallback(() => fetchEmailOutcomes(id, days), [id, days])
  const totals = useReport(canView ? loadTotals : null)
  const ready = canView && Boolean(totals.data)
  const links = useReport(ready ? loadLinks : null)
  const outcomes = useReport(ready ? loadOutcomes : null)

  if (!canView) return <NotAvailable what="Email results aren’t switched on" studio={activeLocation?.name} />
  return (
    <ReportPage onRefresh={() => Promise.all([totals.reload(), links.reload(), outcomes.reload()])}>
      <Loaded report={totals}>{(email) => <Totals email={email} zone={zone} />}</Loaded>
      {ready ? (
        <>
          <SectionTitle>Links</SectionTitle>
          <Loaded report={links}>{(rows) => <Links links={rows} />}</Loaded>
          <SectionTitle>What happened next</SectionTitle>
          <Quiet className="mb-2">Counted within</Quiet>
          <ChoiceChips options={WINDOWS} value={days} onChange={setDays} />
          <View className="mt-3"><Loaded report={outcomes}>{(data) => <Outcomes data={data} />}</Loaded></View>
        </>
      ) : null}
    </ReportPage>
  )
}

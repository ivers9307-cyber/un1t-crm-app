// P2-7 (Part B) — engagement→churn report body. Server-rendered presentational
// component (no client state): a headline comparison, adoption KPIs, and the
// friend-tier × churn-risk/attendance cross-tab. Shape comes from
// summarizeEngagementChurn (src/lib/engagement-analytics.js).

import { Table } from '@/components/ui'
import { Figure, Figures, Section } from '@/components/dashboard/Report'

function pct(n) { return n == null ? null : `${Math.round(n * 100)}%` }
const cell = (v) => v ?? '–'
function oneDp(n) { return n == null ? null : (Math.round(n * 10) / 10).toString() }
function months(days) { return days == null ? null : `${Math.round(days / 30)} mo` }

const NUMBER = { align: 'right', className: 'tabular-nums' }
const COLUMNS = [
  { key: 'label', header: 'Friend tier', accessor: 'label' },
  { key: 'members', header: 'Members', ...NUMBER, accessor: 'members' },
  { key: 'atRisk', header: 'At risk', ...NUMBER, render: (b) => cell(b.members ? pct(b.atRiskPct) : null) },
  { key: 'classes', header: 'Average classes in 30 days', ...NUMBER, render: (b) => cell(oneDp(b.avgAttended30d)) },
  { key: 'tenure', header: 'Average tenure', ...NUMBER, render: (b) => cell(months(b.avgTenureDays)) },
]

export default function EngagementReport({ report }) {
  const { totalMembers, withFriends, adoptionPct, buckets, headline } = report

  return (
    <div className="space-y-10">
      <Section title="Do friends keep members?">
        <Figures className="pt-4">
          <Figure
            label="At risk, no friends"
            value={pct(headline.lowAtRiskPct)}
            hint="of members with 0 friends"
          />
          <Figure
            label="At risk, 3+ friends"
            value={headline.insufficientData ? null : pct(headline.highAtRiskPct)}
            hint={headline.insufficientData
              ? `only ${headline.highSample} member${headline.highSample === 1 ? '' : 's'} with 3+ friends so far`
              : `${headline.highSample} members with 3+ friends`}
          />
          <Figure label="Active members" value={totalMembers} hint="live membership base" />
          <Figure
            label="With at least 1 friend"
            value={withFriends}
            hint={adoptionPct == null ? undefined : `${pct(adoptionPct)} of members`}
          />
        </Figures>
        {headline.supported && headline.atRiskDelta != null && (
          <p className="mt-5 max-w-3xl text-sm text-un1t-text">
            Members with 3+ friends are{' '}
            <strong>{Math.round(headline.atRiskDelta * 100)} points</strong>{' '}
            less likely to be at risk than members with none. Community is keeping people training.
          </p>
        )}
        {headline.insufficientData && (
          <p className="mt-5 max-w-3xl text-sm text-un1t-subtle">
            Not enough members have connected with friends yet to prove the trend. Getting more people on the
            app and adding friends is the first step. Watch this number as the base grows.
          </p>
        )}
      </Section>

      <Section title="Friends, churn risk and attendance" line={false}>
        <Table className="overflow-x-auto" columns={COLUMNS} rows={buckets} rowKey={(b) => b.key} />
        <p className="mt-3 max-w-3xl text-sm text-un1t-subtle">
          At risk means the churn radar&rsquo;s attendance signals are firing. Friends are mutual connections in
          the member app (same studio).
        </p>
      </Section>
    </div>
  )
}

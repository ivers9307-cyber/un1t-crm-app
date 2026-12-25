// CAMPAIGN-AB — the subject-line test on one sent email (only when a variant B
// exists). Per-variant numbers come from the campaign_ab_variant_stats RPC via
// the server page.
import { Tag } from '@/components/ui'
// ABHONEST.1 — the panel re-reads the same variant stats the sender decided on,
// because campaigns.ab_winner cannot record "inconclusive" (mig 398's CHECK
// allows only 'a'|'b'|NULL). The stamp says what was SENT; this says what the
// numbers support, and the two are shown separately when they disagree.
import { decideAbOutcome } from '@/lib/campaign-ab'

// Test state derived from the campaign's ab_* columns (mig 398); mirrors
// resolveAbPhase in src/lib/campaign-ab.js.
function abStateFor(campaign) {
  if (campaign.ab_winner) return 'decided'
  if (campaign.ab_test_started_at) return 'waiting'
  return 'testing'
}

function AbVariantRow({ label, subject, stats, isWinner }) {
  const sent = Number(stats?.sent_count) || 0
  const opened = Number(stats?.opened_count) || 0
  const openRate = sent > 0 ? ((opened / sent) * 100).toFixed(1) : '0'
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-3">
      <div className="min-w-0 flex-[1_1_240px]">
        <div className="flex items-center gap-2">
          <span className="text-sm text-un1t-subtle">{label}</span>
          {isWinner && <Tag tone="mint">Winner</Tag>}
        </div>
        <p className="break-words text-sm font-semibold text-un1t-text green:text-[15px]">{subject || '—'}</p>
      </div>
      <div className="flex shrink-0 items-center gap-4 text-sm tabular-nums">
        <span className="text-un1t-subtle">{sent} sent</span>
        <span className="text-un1t-subtle">{opened} opened</span>
        <span className="font-semibold text-un1t-text">{openRate}%</span>
      </div>
    </div>
  )
}

export default function AbTestPanel({ campaign, abStats }) {
  const state = abStateFor(campaign)
  const statsFor = (v) => (abStats || []).find(r => r.ab_variant === v)
  // ABHONEST.1 — a tie, a slice nobody opened, or a gap under the 1.5x bar is
  // NOT a winner, and is never printed as one.
  const reading = decideAbOutcome(abStats || [])
  const sentLetter = campaign.ab_winner === 'b' ? 'B' : 'A'
  const readingLetter = reading.outcome === 'b' ? 'B' : 'A'
  const decided = state === 'decided'
  const clear = reading.outcome !== 'inconclusive'
  const WRAP = '!whitespace-normal'
  return (
    <section className="border-t border-un1t-border pt-5">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-lg font-bold text-un1t-text">Subject A/B test</h3>
        {decided && !clear && <Tag className={WRAP}>No clear winner. The rest were sent with Subject {sentLetter}</Tag>}
        {decided && clear && readingLetter === sentLetter && <Tag tone="mint" className={WRAP}>Winner: Subject {sentLetter}</Tag>}
        {/* Opens keep arriving after the decision, so the reading can move past
            the stamp. Say both rather than pick. */}
        {decided && clear && readingLetter !== sentLetter && (
          <Tag tone="apricot" className={WRAP}>Sent with Subject {sentLetter}. The numbers now favour Subject {readingLetter}</Tag>
        )}
        {state === 'waiting' && <Tag tone="apricot" className={WRAP}>Waiting — winner decided {campaign.ab_wait_hours || 4}h after the test slice</Tag>}
        {state === 'testing' && <Tag tone="apricot" className={WRAP}>Test slice sending ({campaign.ab_test_pct || 10}% of audience)</Tag>}
      </div>
      <div className="divide-y divide-un1t-border border-y border-un1t-border">
        {/* The Winner tag follows the READING, not the stamp: a tag on a variant
            that only won by default is the same false claim in a smaller box. */}
        <AbVariantRow label="Subject A" subject={campaign.subject} stats={statsFor('a')} isWinner={reading.outcome === 'a'} />
        <AbVariantRow label="Subject B" subject={campaign.ab_subject_b} stats={statsFor('b')} isWinner={reading.outcome === 'b'} />
      </div>
      {decided && <p className="mt-2 text-sm text-un1t-subtle">{reading.reason}</p>}
      {campaign.ab_decided_at && (
        <p className="mt-1 text-sm text-un1t-subtle">
          Decided {new Date(campaign.ab_decided_at).toLocaleString('en-IE')}. The rest of the audience
          received Subject {sentLetter}.
        </p>
      )}
    </section>
  )
}

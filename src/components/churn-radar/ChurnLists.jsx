// The churn page's lists. Presentational: the page owns every request.
import { Button, EmptyState, Loading, Tag } from '@/components/ui'
import { Notice, Quiet, Rows, Section } from '@/components/dashboard/Report'
import { UN1T_UNAVAILABLE, rowAmountLabel } from '@/lib/radar-copy'
import { formatRecordDay } from '@/lib/record-time'
import { days, formatMoney, timeAgo } from './bits'
import { MemberActions, MemberRow } from './MemberRow'

const lastContact = (m) => m.lastContacted && `contacted ${timeAgo(m.lastContacted.at)}`
const perMonth = (m) => m.monthlyValueCents > 0 && `${formatMoney(m.monthlyValueCents)} a month`

/** A list that is not here yet, or could not be read. */
function Waiting({ what, failed }) {
  if (failed) return <Notice tone="rose">This list could not be loaded. Refresh the page to try again.</Notice>
  return <Loading label={`Loading ${what}…`} />
}

// UN1TRADAR.2: a list the studio's source cannot read says so, never "all clear".
function UnavailableTab({ what }) {
  return <EmptyState title={`${what}: ${UN1T_UNAVAILABLE}`} />
}

// ── at risk ──────────────────────────────────────────────────────

const RISK = [
  { tier: 'high', title: 'High risk' },
  { tier: 'medium', title: 'Medium risk' },
  { tier: 'low', title: 'Low risk' },
]

export function RadarList({ radar, failed, busy, onAction, onRefresh, onDismiss, canRemind = true, snoozed }) {
  if (!radar) return <Waiting what="radar" failed={failed} />
  if (radar.length === 0) {
    return (
      <EmptyState tone="mint" title="Nobody at risk right now" description="Every active member is attending normally. The radar refreshes nightly." />
    )
  }
  // A tier this page does not know is listed as low, never dropped.
  const tierOf = (m) => (m.tier === 'high' || m.tier === 'medium' ? m.tier : 'low')
  return (
    <div className="space-y-8">
      {snoozed > 0 && <p className="text-sm text-un1t-subtle">{snoozed} member{snoozed === 1 ? '' : 's'} snoozed and hidden.</p>}
      {RISK.map(({ tier, title }) => {
        const rows = radar.filter((m) => tierOf(m) === tier)
        if (rows.length === 0) return null
        return (
          <Section key={tier} title={title} count={rows.length}>
            <Rows>
              {rows.map((m) => (
                <MemberRow
                  key={m.contactId}
                  id={m.contactId}
                  name={m.name}
                  reasons={m.signals}
                  facts={[
                    m.membershipPlan || m.membershipStatus,
                    perMonth(m),
                    m.daysSinceAttended != null && `last class ${days(m.daysSinceAttended)} ago`,
                    m.daysToRenewal != null && `renews in ${days(m.daysToRenewal)}`,
                    lastContact(m),
                  ]}
                  end={<span className="text-sm text-un1t-subtle">Score <span className="font-semibold tabular-nums text-un1t-text">{m.score}</span></span>}
                >
                  <MemberActions
                    m={m} busy={busy} onAction={onAction} onRefresh={onRefresh} onDismiss={onDismiss}
                    show={{ task: true, snooze: true, remind: canRemind && m.signals.some((s) => s.key === 'payment_slipping') }}
                  />
                </MemberRow>
              ))}
            </Rows>
          </Section>
        )
      })}
    </div>
  )
}

// UN1TRADAR.3: at a un1t.online studio, members whose payment failed sit above
// the at-risk list (the Overdue tab keeps their full rows and actions).
export function PaymentFailedBlock({ rows, onOpen }) {
  return (
    <Section
      title="Payment failed"
      count={rows.length}
      className="mb-8"
      action={<Button type="button" size="sm" variant="ghost" className="max-md:min-h-[44px]" onClick={onOpen}>Open overdue</Button>}
    >
      <Rows>
        {rows.map((m) => (
          <li key={m.contactId} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
            <span className="font-semibold text-un1t-text">{m.name}</span>
            <Tag tone="rose">{rowAmountLabel(m)}{m.daysOverdue != null ? `, ${days(m.daysOverdue)} overdue` : ''}</Tag>
          </li>
        ))}
      </Rows>
    </Section>
  )
}

// ── win-back ─────────────────────────────────────────────────────

const TIER_LABEL = { high: 'High', medium: 'Medium', low: 'Low' }

export function WinbackList({ data, failed, busy, onAction, onDismiss }) {
  if (data === null) return <Waiting what="win-back" failed={failed} />
  const rows = data.winback || []
  if (rows.length === 0) {
    return (
      <EmptyState title="No win-back candidates" description="No former members in the 45 to 365 day window. Members appear here once they lapse past the at-risk stage." />
    )
  }
  return (
    <>
      <p className="mb-2 max-w-3xl text-sm text-un1t-subtle">
        Former members who trained but have now lapsed: their last class was 45 to 365 days ago. Warmest first (most
        recently lapsed, highest value).
        {data.summary?.snoozed > 0 && ` ${data.summary.snoozed} snoozed and hidden.`}
      </p>
      <Rows className="border-t border-un1t-border">
        {rows.map((m) => (
          <MemberRow
            key={m.contactId}
            id={m.contactId}
            name={m.name}
            tag={<Tag>{TIER_LABEL[m.tier] || TIER_LABEL.low}</Tag>}
            facts={[
              m.membershipPlan || m.status?.replace(/_/g, ' '),
              `last class ${days(m.daysSinceAttended)} ago`,
              perMonth(m),
              m.lifetimeValueCents > 0 && `${formatMoney(m.lifetimeValueCents)} spent in all`,
              lastContact(m),
            ]}
          >
            <MemberActions m={m} busy={busy} onAction={onAction} onDismiss={onDismiss} show={{ snooze: true }} />
          </MemberRow>
        ))}
      </Rows>
    </>
  )
}

// ── money owed ───────────────────────────────────────────────────

function OwedRow({ m, awaiting = false, busy, onAction, onRefresh, onDismiss, canRemind }) {
  const last = m.daysSinceAttended == null ? 'no class history' : `last class ${days(m.daysSinceAttended)} ago`
  return (
    <MemberRow
      id={m.contactId}
      name={m.name}
      tag={<Tag>{m.segment === 'credit' ? 'Pack' : 'Member'}</Tag>}
      facts={[
        m.membershipPlan || m.membershipStatus,
        m.invoiceCount > 1 && `${m.invoiceCount} ${awaiting ? 'pending charges' : 'unpaid invoices'}`,
        m.daysSinceAttended != null && m.daysSinceAttended <= 30 ? `still training, ${last}` : last,
        lastContact(m),
      ]}
      end={(
        <Tag tone={awaiting ? 'apricot' : 'rose'}>
          {rowAmountLabel(m, { awaiting })}
          {m.daysOverdue != null && (awaiting ? `, applied ${days(m.daysOverdue)} ago` : `, ${days(m.daysOverdue)} overdue`)}
        </Tag>
      )}
    >
      {/* DUNNING.4: the card reminder is for a failed MEMBERSHIP payment only. */}
      <MemberActions m={m} busy={busy} onAction={onAction} onRefresh={onRefresh} onDismiss={onDismiss} show={{ task: true, remind: canRemind }} />
    </MemberRow>
  )
}

function OwedList({ intro, rows, ...row }) {
  return (
    <>
      <p className="mb-2 max-w-3xl text-sm text-un1t-subtle">{intro}</p>
      <Rows className="border-t border-un1t-border">
        {rows.map((m) => <OwedRow key={m.contactId} m={m} {...row} />)}
      </Rows>
    </>
  )
}

export function OverdueList({ data, failed, ...row }) {
  if (data === null) return <Waiting what="overdue" failed={failed} />
  const rows = data.overdue || []
  if (rows.length === 0) {
    return (
      <EmptyState
        tone="mint"
        title="No failed membership payments"
        description={<>No member has a past-due membership renewal or first payment. Other unpaid items (fees, class packs, bookings, products) are under <strong>Unpaid charges</strong>.</>}
      />
    )
  }
  return (
    <OwedList
      rows={rows}
      {...row}
      intro={<>Members whose <strong>membership payment failed</strong>: a renewal or first payment that could not be collected. The amount is the sum of their open past-due membership invoices, highest first. Fees, class packs, bookings and products are under <strong>Unpaid charges</strong>.</>}
    />
  )
}

// ARREARS-TYPE.1: every confirmed past-due charge that is not a membership payment.
export function UnpaidChargesList({ data, failed, ...row }) {
  if (data === null) return <Waiting what="unpaid charges" failed={failed} />
  if (data.summary?.unavailable) return <UnavailableTab what="Unpaid charges" />
  const rows = data.charges || []
  if (rows.length === 0) {
    return (
      <EmptyState
        tone="mint"
        title="No unpaid charges"
        description={<>No member has a failed one-off charge. Failed membership payments are under <strong>Overdue</strong>; charges still awaiting payment are under <strong>Awaiting authorization</strong>.</>}
      />
    )
  }
  return (
    <OwedList
      rows={rows}
      {...row}
      canRemind={false}
      intro={<><strong>Failed one-off charges</strong>: late-cancel and no-show fees, custom charges, class bookings, class packs and products, at any amount. Not membership debts (those are under <strong>Overdue</strong>), but worth clearing. Highest owed first.</>}
    />
  )
}

// AWAITING-AUTH.1: charges applied but not yet collected. Not a confirmed debt.
export function AwaitingAuthList({ data, failed, ...row }) {
  if (data === null) return <Waiting what="awaiting authorization" failed={failed} />
  if (data.summary?.unavailable) return <UnavailableTab what="Charges awaiting authorization" />
  const rows = data.charges || []
  if (rows.length === 0) {
    return (
      <EmptyState
        tone="mint"
        title="Nothing awaiting authorization"
        description={<>No member has a pending charge waiting to be collected. Confirmed past-due items are under <strong>Overdue</strong> (membership payments) and <strong>Unpaid charges</strong> (everything else).</>}
      />
    )
  }
  return (
    <OwedList
      rows={rows}
      {...row}
      awaiting
      canRemind={false}
      intro={<><strong>Pending charges awaiting authorization</strong>: no-show or late-cancel fees applied in Glofox but not yet collected. Not confirmed debts yet; they clear once the member&apos;s payment goes through. Highest first.</>}
    />
  )
}

// ── quarantine ───────────────────────────────────────────────────

const TICK = 'h-4 w-4 shrink-0 accent-un1t-accent'

export function Quarantine({ items, failed, selected, busy, zone, onToggle, onSelectAll, onTriage }) {
  if (items === null) return <Waiting what="quarantine" failed={failed} />
  if (items.length === 0) {
    return <EmptyState tone="mint" title="Quarantine is clear" description="Every member has activity data or has been triaged." />
  }
  const isBusy = busy === 'quarantine'
  return (
    <>
      <p className="max-w-3xl text-sm text-un1t-subtle">
        These members are tagged as paying in Glofox but have <strong>no class attendance and no bookings</strong>. Most
        are stale records. Review them, then mark them stale (reclassified to dormant) or keep them.
      </p>
      <div className="flex min-h-[52px] flex-wrap items-center justify-between gap-2 border-b border-un1t-border">
        <label className="inline-flex min-h-[44px] items-center gap-3 text-sm font-semibold text-un1t-text">
          <input type="checkbox" className={TICK} checked={selected.size === items.length} onChange={(e) => onSelectAll(e.target.checked)} />
          Select all ({items.length})
        </label>
        {selected.size > 0 ? (
          <div className="flex gap-2 max-md:[&>button]:min-h-[44px]">
            <Button type="button" size="sm" variant="secondary" disabled={isBusy} onClick={() => onTriage('keep')}>Keep {selected.size}</Button>
            <Button type="button" size="sm" variant="danger" disabled={isBusy} onClick={() => onTriage('stale')}>Mark {selected.size} stale</Button>
          </div>
        ) : <Quiet className="!py-0">Tick a record to keep it or mark it stale</Quiet>}
      </div>
      <Rows>
        {items.map((q) => (
          <li key={q.contactId} className="flex items-center gap-3">
            <label className="flex min-h-[52px] items-center self-stretch pr-1">
              <input type="checkbox" className={TICK} aria-label={`Select ${q.name}`} checked={selected.has(q.contactId)} onChange={() => onToggle(q.contactId)} />
            </label>
            <div className="min-w-0 flex-1 py-2.5 max-md:pt-0">
              <a href={`/contacts/${q.contactId}`} className="inline-flex items-center text-sm font-semibold text-un1t-text hover:underline max-md:min-h-[44px] green:text-[15px]">{q.name}</a>
              <p className="text-sm text-un1t-subtle">
                {q.membershipPlan || q.membershipStatus} · joined {formatRecordDay(q.joinedAt, zone, { month: 'short', year: 'numeric' }) || 'unknown'}
              </p>
            </div>
          </li>
        ))}
      </Rows>
    </>
  )
}

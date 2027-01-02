// One sent email's overview: the resend, the figures, the subject test, and
// what it was sent with.
import { RESEND_TIME } from '@/lib/campaign-resend-time'
import Link from 'next/link'
import { RotateCcw } from 'lucide-react'
import { Button, Stat } from '@/components/ui'
import AbTestPanel from './AbTestPanel'
import { pct } from '@/lib/campaign-display-stats'

const HEADING = 'text-lg font-bold text-un1t-text'
const BLOCK = 'border-t border-un1t-border pt-5'
const words = (v) => String(v || '').replace(/_/g, ' ')
const NO_VALUE = ['is_null', 'not_null']

function Fact({ label, note, children }) {
  return (
    <div className="grid gap-x-4 py-3 sm:grid-cols-[180px_minmax(0,1fr)]">
      <dt className="text-un1t-subtle">{label}</dt>
      <dd className="min-w-0 break-words text-un1t-text">
        {children}
        {note && <p className="mt-0.5 text-un1t-subtle">{note}</p>}
      </dd>
    </div>
  )
}

export default function Overview({ campaign, figures, fromLine, abStats, resendPending, resendDueAt, resendChild, cancelResend, resendBusy }) {
  const filters = campaign.audience_filter?.filters || []
  return (
    <div className="space-y-6">
      {/* CAMPAIGN-RESEND — pending / fired resend state */}
      {resendPending && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-tone-plum p-4 text-sm text-tone-plum-ink green:rounded-[16px]">
          <div className="flex min-w-0 flex-[1_1_260px] items-start gap-2.5">
            <RotateCcw size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <p className="font-semibold">Resend to non-openers scheduled</p>
              <p className="mt-0.5 break-words">
                {resendDueAt
                  ? <>Goes out around {resendDueAt} to everyone who hasn&apos;t opened by then, leaving out people whose mail app opens every email for them. Anyone who had a marketing message in the 24 hours before gets it once those are up</>
                  : campaign.resend_wait_hours ? <>Goes out {campaign.resend_wait_hours}h after this campaign finishes sending</>
                    : <>Goes out at {RESEND_TIME} the day after this campaign starts sending</>}
                {campaign.resend_subject ? <> · subject: “{campaign.resend_subject}”</> : ' · same subject'}
              </p>
            </div>
          </div>
          <Button variant="secondary" size="sm" className="max-md:min-h-[44px]" onClick={cancelResend} disabled={resendBusy}>
            {resendBusy ? 'Cancelling…' : 'Cancel resend'}
          </Button>
        </div>
      )}
      {resendChild && (
        <p className="flex items-start gap-2 text-sm text-un1t-subtle">
          <RotateCcw size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">
            Resent to non-openers —{' '}
            <Link href={`/communications/sent/email/${resendChild.id}`} className="text-un1t-text underline">{resendChild.name}</Link>
            {resendChild.status !== 'sent' && <span className="capitalize"> ({resendChild.status})</span>}
          </span>
        </p>
      )}

      <div>
        <div className="grid grid-cols-2 gap-x-4 gap-y-5 lg:grid-cols-4">
          <Stat label="Sent" value={figures.sent} />
          <Stat label="Opened" value={figures.opened} hint={`${pct(figures.open_rate)} open rate`} />
          <Stat label="Clicked" value={figures.clicked} hint={`${pct(figures.click_rate)} click rate`} />
          <Stat label="Bounced" value={figures.bounced} hint={`${pct(figures.bounce_rate)} bounce rate`} danger={figures.bounced > 0} />
        </div>
        {/* REPORT-SOT.2 — the figures are counted from the recipient rows. When
            they could not be read the page says which source it fell back to
            rather than showing two sets. */}
        <p className="mt-4 max-w-3xl text-sm text-un1t-subtle" data-testid="campaign-stats-source">
          {figures.source === 'recipients'
            ? 'Counted from the recipient list for this campaign, including addresses the provider refused at send time.'
            : 'Recipient figures could not be read just now. Showing the stored campaign counters, which do not include addresses the provider refused at send time.'}
        </p>
      </div>

      {campaign.ab_subject_b && <AbTestPanel campaign={campaign} abStats={abStats} />}

      <section className={BLOCK}>
        <h3 className={HEADING}>Campaign details</h3>
        <dl className="mt-2 divide-y divide-un1t-border text-sm green:text-[15px]">
          <Fact
            label="From"
            note={campaign.from_email
              ? 'Applies when the address is on your verified sending domain; otherwise sent from the platform address with this From name.'
              : 'Sent from the platform address with this From name.'}
          >
            <span data-testid="campaign-detail-from">{fromLine}</span>
          </Fact>
          <Fact label="Reply to">{campaign.reply_to || 'The studio\'s own address'}</Fact>
          <Fact label="Preview text">{campaign.preview_text || '—'}</Fact>
          <Fact label="Total recipients">{figures.recipients || figures.sent}</Fact>
        </dl>
      </section>

      {filters.length > 0 && (
        <section className={BLOCK}>
          <h3 className={HEADING}>Audience filters</h3>
          <div className="mt-2 space-y-1.5 text-sm green:text-[15px]">
            {filters.map((f, i) => (
              <div key={i} className="flex flex-wrap items-center gap-x-2">
                {i > 0 && <span className="text-un1t-subtle">{campaign.audience_filter.logic || 'and'}</span>}
                {/* SEGGROUPS.1 — a group row reads as (a OR b). */}
                {f?.group ? (
                  <span className="min-w-0 break-words text-un1t-text">
                    ({(f.group.filters || []).map((r) => [words(r.field), words(r.op), NO_VALUE.includes(r.op) ? '' : String(r.value ?? '')].filter(Boolean).join(' ')).join(` ${(f.group.logic || 'and').toUpperCase()} `)})
                  </span>
                ) : (
                  <>
                    <span className="text-un1t-text">{words(f.field)}</span>
                    <span className="text-un1t-subtle">{words(f.op)}</span>
                    {!NO_VALUE.includes(f.op) && <span className="min-w-0 break-all font-semibold text-un1t-text">{f.value}</span>}
                  </>
                )}
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}

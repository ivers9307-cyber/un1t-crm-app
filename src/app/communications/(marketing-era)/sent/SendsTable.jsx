// The Sent list: a table from `md` up, a thin-line list on a phone, drawn once.
import Link from 'next/link'
import { Clock, Mail, MessageCircle } from 'lucide-react'
import { Tag } from '@/components/ui'
import { pct } from '@/lib/campaign-display-stats'
import { sendStatusChip } from './send-status.js'

function fmtDate(iso) {
  if (!iso) return ''
  return new Date(iso).toLocaleString('en-IE', { dateStyle: 'medium', timeStyle: 'short' })
}

// On a phone a figure is "label  value" on its own line, and a dash is left out.
const FIGURE = 'text-un1t-subtle tabular-nums whitespace-nowrap md:px-3 md:py-3 md:text-right max-md:py-0.5'
const LABELLED = 'max-md:flex max-md:justify-between max-md:gap-4 max-md:before:content-[attr(data-label)]'
const figure = (known, label) => ({ 'data-label': label, className: `${FIGURE} ${known ? LABELLED : 'max-md:hidden'}` })
const TH = 'px-3 py-2 text-right font-medium'

export default function SendsTable({ rows }) {
  return (
    <div className="border-y border-un1t-border">
      <table role="table" className="w-full border-collapse text-sm max-md:block green:text-[15px]">
        <thead role="rowgroup" className="max-md:sr-only">
          <tr role="row" className="border-b border-un1t-border text-left text-un1t-subtle">
            <th role="columnheader" scope="col" className="py-2 pr-3 font-medium">Message</th>
            <th role="columnheader" scope="col" className="px-3 py-2 font-medium">Status</th>
            <th role="columnheader" scope="col" className={TH}>Sent</th>
            <th role="columnheader" scope="col" className={`${TH} md:max-lg:hidden`}>Delivered</th>
            <th role="columnheader" scope="col" className={`${TH} md:max-lg:hidden`}>Clicked</th>
            <th role="columnheader" scope="col" className="py-2 pl-3 text-right font-medium">When</th>
          </tr>
        </thead>
        <tbody role="rowgroup" className="divide-y divide-un1t-border max-md:block">
          {rows.map((r) => <SendRow key={`${r.channel}-${r.id}`} r={r} />)}
        </tbody>
      </table>
    </div>
  )
}

function SendRow({ r }) {
  const Icon = r.channel === 'email' ? Mail : MessageCircle
  const chip = sendStatusChip(r)
  const counted = r.status === 'sent' || r.status === 'sending'
  const isSentEmail = r.channel === 'email' && r.status === 'sent'
  const ds = r.delivery_summary
  const excluded = ds && ds.matched != null && ds.reachable != null ? ds.matched - ds.reachable : 0
  return (
    <tr role="row" className="max-md:block max-md:py-3 md:hover:bg-un1t-surface">
      <td role="cell" className="max-md:block md:w-full md:max-w-0 md:py-3 md:pr-3">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 md:flex-nowrap">
          <Link href={r.detail} title={r.name || undefined} className="flex min-w-0 items-center gap-2.5 font-semibold text-un1t-text hover:underline max-md:min-h-[44px]">
            <Icon size={16} className="shrink-0 text-un1t-subtle" aria-hidden="true" />
            <span className="sr-only">{r.channel === 'email' ? 'Email:' : 'WhatsApp:'}</span>
            <span className="min-w-0 max-md:break-words md:truncate">{r.name || 'Untitled'}</span>
          </Link>
          {/* CAMPAIGN-RESEND — child = a resend campaign; a flagged
              parent still has its resend pending. */}
          {r.parent_campaign_id && <Tag>Resend</Tag>}
          {/* MCPEMAIL.1 — drafted from Claude through the staff MCP server. */}
          {r.created_via === 'mcp' && <Tag tone="plum">Made in Claude</Tag>}
          {r.resend_enabled && r.status === 'sent' && <Tag tone="plum">Resend scheduled</Tag>}
        </div>
      </td>
      <td role="cell" className="max-md:block max-md:pb-1.5 md:px-3 md:py-3">
        <Tag tone={chip.tone} title={chip.title} className="!inline-block first-letter:uppercase">{r.status}</Tag>
      </td>
      {/* MKTSHELL.3 — one line per campaign: the counts and the date never wrap. */}
      <td role="cell" {...figure(counted, 'Sent')}>
        {counted
          ? <span>
              {(r.total_sent || 0).toLocaleString()}
              {r.total_failed ? <span className="text-un1t-danger"> · {r.total_failed} failed</span> : null}
              {excluded > 0 ? <span className="text-tone-apricot-ink"> · {excluded} excluded</span> : null}
            </span>
          : '—'}
      </td>
      {/* MKTSHELL.2 — email only; WhatsApp rows and anything not yet sent read as a dash. */}
      <td role="cell" {...figure(isSentEmail, 'Delivered')} className={`${figure(isSentEmail).className} md:max-lg:hidden`}>
        {isSentEmail && r.delivered != null ? r.delivered.toLocaleString() : '—'}
      </td>
      <td role="cell" {...figure(isSentEmail, 'Clicked')} className={`${figure(isSentEmail).className} md:max-lg:hidden`}>
        {isSentEmail && r.clicked != null
          ? <span>{r.clicked.toLocaleString()}{r.click_rate != null ? ` · ${pct(r.click_rate)}` : null}</span>
          : '—'}
      </td>
      <td role="cell" data-label="When" className={`${FIGURE} ${LABELLED} md:pr-0`}>
        {r.status === 'scheduled'
          ? <span className="inline-flex items-center gap-1.5"><Clock size={14} aria-hidden="true" /><span className="sr-only">Scheduled for </span>{fmtDate(r.scheduled_at)}</span>
          : fmtDate(r.sent_at || r.created_at)}
      </td>
    </tr>
  )
}

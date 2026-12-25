// COMMS-IA.1 — the ONE header for every send-detail view.
//
// Before the consolidation the three channel detail views exited the Sends
// table into three unrelated chromes: SMS rendered inside the /communications
// shell behind a text back-link, WhatsApp rendered bare outside the shell, and
// email took over the full viewport with its own top bar. Three headers, three
// back-links, three sets of spacing, all drifting independently.
//
// All three now live under /communications/sent/[channel]/[id] and render this
// header, so the shell, the breadcrumb, the back-link and the channel label
// are defined once. What stays per-channel is the BODY below it: a WhatsApp
// drip, an SMS broadcast and an email campaign genuinely report different
// things, and pretending otherwise would cost more than the duplication did.
//
// `title` and `actions` are slots rather than strings because two of the three
// bodies edit the record's name in place — the name field is a control that
// belongs to the body's own form state, not chrome this component can own.

import Link from 'next/link'
import { ArrowLeft, Mail, MessageCircle } from 'lucide-react'
import { Tag } from '@/components/ui'

export const SEND_CHANNELS = {
  whatsapp: { label: 'WhatsApp', Icon: MessageCircle },
  email: { label: 'Email', Icon: Mail },
}

export default function SendDetailHeader({ channel, title, status = null, meta = null, actions = null }) {
  const { label, Icon } = SEND_CHANNELS[channel] || SEND_CHANNELS.email

  return (
    <header className="mb-5 border-b border-un1t-border pb-4">
      {/* COMMSLAYOUT.4 kept this pointing straight at the list the user came
          from, with no retired-stub hop in between. Still true, now in one
          place instead of four. */}
      <Link
        href="/communications/sent"
        className="inline-flex items-center gap-1.5 text-sm text-un1t-subtle hover:text-un1t-text max-md:min-h-[44px]"
      >
        <ArrowLeft size={14} aria-hidden="true" /> Back to Sent
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3 md:mt-2">
        {/* COMMS-DETAIL-FIX.4 — this row was `items-center`, which is right for
            a one-line title and wrong for email's two-line one (name +
            preheader): the chip and the status pill centred on the whole block
            and landed BETWEEN the two lines, reading as labels for the subject.
            It is now top-aligned, and the chip and pill are each centred inside
            an h-7 box — 28px, the line box of the text-lg title — so they sit
            on the title's FIRST line however many lines it grows to. */}
        <div
          data-testid="send-detail-title-row"
          className="flex min-w-0 flex-[1_1_320px] flex-wrap items-start gap-x-3 gap-y-1"
        >
          <span data-testid="send-detail-channel-chip" className="flex h-7 items-center shrink-0">
            <Tag icon={Icon}>{label}</Tag>
          </span>
          <div className="min-w-0 max-w-full">{title}</div>
          {status ? (
            <span data-testid="send-detail-status" className="flex h-7 items-center shrink-0">
              {status}
            </span>
          ) : null}
        </div>
        {actions ? <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">{actions}</div> : null}
      </div>

      {meta ? <div className="mt-1.5">{meta}</div> : null}
    </header>
  )
}

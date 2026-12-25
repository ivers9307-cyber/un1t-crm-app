// One segment, on either Segments list: what it is, then who to send it to.
import Link from 'next/link'
import { Mail, MessageCircle } from 'lucide-react'
import { TEXT_LINK } from '@/components/field-classes'

export const SEGMENT_LINK = `${TEXT_LINK} inline-flex items-center gap-1.5 whitespace-nowrap text-sm max-md:min-h-[44px]`

/** `query` picks the audience on the page each link opens. */
export default function SegmentRow({ title, sendTo, query, description, aside, children }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-8 gap-y-1 py-3">
      <div className="min-w-0 flex-[1_1_300px]">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <span className="min-w-0 break-words font-semibold text-un1t-text">{title}</span>
          {aside}
        </div>
        <p className="max-w-3xl break-words text-sm text-un1t-subtle">{description}</p>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 md:gap-x-5">
        <Link href={`/communications/new-email?${query}`} className={SEGMENT_LINK} title={`Email ${sendTo} in the full editor`}>
          <Mail size={14} className="max-md:hidden" aria-hidden="true" /> Email these
        </Link>
        <Link href={`/communications/send?${query}`} className={SEGMENT_LINK} title={`WhatsApp ${sendTo}`}>
          <MessageCircle size={14} className="max-md:hidden" aria-hidden="true" /> WhatsApp these
        </Link>
        {children}
      </div>
    </li>
  )
}

// The way back up, above a page title.
import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { CARD_LINK } from './approvals/card-styles'

export default function BackLink({ href, children }) {
  return (
    <Link href={href} className={`mb-3 gap-1.5 text-sm print:hidden ${CARD_LINK}`}>
      <ArrowLeft size={16} className="shrink-0" aria-hidden="true" /> {children}
    </Link>
  )
}

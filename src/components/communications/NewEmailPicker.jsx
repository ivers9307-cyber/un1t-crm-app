'use client'

// NewEmailPicker — NEWEMAIL.1: blank first, then the studio's marketing
// templates. Picking one creates the draft (POST /api/communications/campaigns,
// with template_id for a template) and opens it in the full editor. Props are
// plain data only: a function prop from the server page crashes it in production.
import { useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowLeft, ChevronRight, FilePlus2, LayoutTemplate, Loader2 } from 'lucide-react'
import { EmptyState, PageHeader, buttonClasses } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import { campaignPath, campaignRequest } from '@/lib/campaign-route-client'
import { neverAnswered, notKnown } from '@/lib/send-answer'

// `audience` (QUICKEMAIL-RETIRE.1): { label, filter } from a Segments link,
// sent as the draft's audience_filter; { missing: true } when the link's
// segment could not be read; null for a plain start.
export default function NewEmailPicker({ locationId, studioName = '', templates = [], readFailed = false, audience = null }) {
  const router = useRouter()
  const [busy, setBusy] = useState(null) // 'blank' | template id
  const [error, setError] = useState(null)
  const inFlight = useRef(false)

  async function start(template) {
    if (inFlight.current) return
    inFlight.current = true
    const key = template ? template.id : 'blank'
    setBusy(key)
    setError(null)
    const result = await campaignRequest(campaignPath(), {
      method: 'POST',
      body: {
        location_id: locationId,
        name: template ? template.name : 'Untitled email',
        ...(template ? { template_id: template.id } : {}),
        ...(audience?.filter ? { audience_filter: audience.filter } : {}),
      },
    })
    if (!result.ok || !result.data?.id) {
      inFlight.current = false
      setError(neverAnswered(result) ? notKnown('the draft was created') : result.error || 'Could not create the email. Try again.')
      setBusy(null)
      return
    }
    router.push(`/communications/sent/email/${result.data.id}?edit=1`)
  }

  const row = 'flex w-full min-h-[64px] items-center gap-3 py-3 text-left hover:bg-un1t-surface disabled:opacity-50 md:px-2'
  const option = (key, Icon, name, note, template) => (
    <li key={key}>
      <button type="button" className={row} onClick={() => start(template)} disabled={busy !== null}>
        {busy === key
          ? <Loader2 size={18} className="shrink-0 animate-spin text-un1t-subtle" aria-hidden="true" />
          : <Icon size={18} className="shrink-0 text-un1t-subtle" aria-hidden="true" />}
        <span className="min-w-0 flex-1">
          <span className="block break-words text-sm font-semibold text-un1t-text green:text-[15px]">{name}</span>
          {note && <span className="block truncate text-sm text-un1t-subtle">{note}</span>}
        </span>
        <ChevronRight size={16} className="shrink-0 text-un1t-subtle" aria-hidden="true" />
      </button>
    </li>
  )

  return (
    <div className="max-w-3xl">
      <Link href="/communications/sent" className="inline-flex items-center gap-1.5 text-sm text-un1t-subtle hover:text-un1t-text max-md:min-h-[44px]">
        <ArrowLeft size={14} aria-hidden="true" /> Sent
      </Link>
      <PageHeader
        className="mt-1"
        title="New email"
        context={<>Start blank or from one of {studioName ? `${studioName}'s` : 'the studio’s'} templates. It opens in the full editor as a draft; nothing is sent.</>}
      />

      {audience?.filter && (
        <p className="mb-4 text-sm text-un1t-text">Audience: <span className="font-semibold">{audience.label}</span>. You can change it in the editor.</p>
      )}
      {audience?.missing && (
        <NoteStrip tone="apricot" className="mb-4">That segment could not be found at this studio, so the email starts with no audience. Pick one in the editor.</NoteStrip>
      )}
      {error && <NoteStrip className="mb-4">{error}</NoteStrip>}
      {readFailed && (
        <NoteStrip className="mb-4">The studio&apos;s templates could not be read just now, so only Blank is offered. Reload to try again.</NoteStrip>
      )}

      <ul className="divide-y divide-un1t-border border-y border-un1t-border">
        {option('blank', FilePlus2, 'Blank', 'An empty design.', null)}
        {templates.map((t) => option(t.id, LayoutTemplate, t.name, t.description || t.subject, t))}
      </ul>

      {!readFailed && templates.length === 0 && (
        // EMPTYSTATES.1 — an invitation, not a footnote.
        <EmptyState
          padding="md"
          title="No saved templates yet"
          description="Start from Blank for a one-off. For emails you send again and again, design a template once and it will show up here as a starting point."
          action={<Link href="/communications/templates/email/new" className={buttonClasses({ variant: 'secondary', className: 'max-md:min-h-[44px]' })}>New email template</Link>}
        />
      )}
    </div>
  )
}

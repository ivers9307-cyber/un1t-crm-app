'use client'

// The third column: who this conversation is with. Everything here is already
// on the loaded conversation; nothing is fetched for it. Where there is no room
// for a column, ThreadHeader shows the same facts on one line instead.

import Link from 'next/link'
import { Tag, Button } from '@/components/ui'
import { mailboxLabel } from '@/lib/mail/conversation-display'
import { FUNNEL_STAGE_SLUGS, RETURNING_STAGE_SLUGS, OFF_FUNNEL_STAGE_SLUGS } from '@/lib/pipeline-classifier'

// Member-ish: the off-funnel steady states (minus the two that are a lead gone
// quiet) plus the funnel's hand-off into membership.
const MEMBER_ISH = new Set([
  ...OFF_FUNNEL_STAGE_SLUGS.filter((s) => s !== 'cold_lead' && s !== 'dormant'),
  'converted',
  'returning_converted',
])
// Lead-ish: still moving through a funnel.
const LEAD_ISH = new Set([
  ...FUNNEL_STAGE_SLUGS.filter((s) => s !== 'converted'),
  ...RETURNING_STAGE_SLUGS.filter((s) => s !== 'returning_converted'),
])

/** The contact's stage in words, never the raw slug; nothing when there is none. */
export function StageTag({ slug }) {
  if (!slug) return null
  const tone = MEMBER_ISH.has(slug) ? 'mint' : LEAD_ISH.has(slug) ? 'apricot' : 'neutral'
  return <Tag tone={tone}>{slug.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}</Tag>
}

function Fact({ label, children }) {
  return (
    <div className="border-t border-un1t-border py-2.5">
      <dt className="text-xs text-un1t-subtle">{label}</dt>
      <dd className="mt-0.5 break-words text-sm font-semibold text-un1t-text">{children}</dd>
    </div>
  )
}

export default function PersonPanel({ conversation, name, contact, loading = false, onLinkContact, linkingContact, linkContactError }) {
  const email = conversation?.requester_email
  return (
    <aside
      aria-label="About this person"
      className="w-60 shrink-0 overflow-y-auto border-l border-un1t-border bg-un1t-bg px-4 py-4"
    >
      <h3 className="mb-3 break-words text-base font-semibold text-un1t-text">About {name}</h3>
      <dl className="border-b border-un1t-border">
        {email && email !== name && <Fact label="Email">{email}</Fact>}
        {contact?.pipeline_stage_slug && (
          <Fact label="Stage"><StageTag slug={contact.pipeline_stage_slug} /></Fact>
        )}
        {loading ? <Fact label="Details">Loading…</Fact> : (
        <Fact label="Wrote to">
          {conversation?.mailbox
            ? <span title={conversation.mailbox.address || undefined}>{mailboxLabel(conversation.mailbox)}</span>
            : 'No mailbox on this conversation'}
        </Fact>
        )}
        {!loading && !contact?.id && <Fact label="Contact">Not linked to a contact</Fact>}
      </dl>
      {contact?.id ? (
        <Button as={Link} href={`/contacts/${contact.id}`} variant="secondary" size="sm" className="mt-4 w-full">
          View contact
        </Button>
      ) : email && !loading ? (
        <Button variant="secondary" size="sm" className="mt-4 w-full" onClick={onLinkContact} disabled={linkingContact}>
          {linkingContact ? 'Adding…' : 'Add to contacts'}
        </Button>
      ) : null}
      {linkContactError && <p className="mt-2 text-xs text-tone-rose-ink" role="alert">{linkContactError}</p>}
    </aside>
  )
}

'use client'

// BRIEFSHARE.1 — hand a report brief to WhatsApp, by a person's own hand.
//
// The CRM cannot post into an ordinary WhatsApp group (the Cloud API reaches
// only groups the business number made itself), so the brief is shared the
// way a person shares anything: this opens WhatsApp's own share link with the
// text typed in, and the person picks the chat and presses send. Nothing
// leaves the CRM until they do.
//
// `text` is briefShareText's answer (shared/brief-view.js), which exists only
// for a report brief: numbers under headings, no customer names. The page
// renders this component only when there is one.

import { useState } from 'react'
import { MessageCircle, Copy } from 'lucide-react'
import { Button } from '@/components/ui'
import { BRIEF_SHARE_LABEL, BRIEF_SHARE_HINT, BRIEF_COPY_LABEL, whatsappShareUrl } from '@shared/brief-view'

/**
 * @param {object} props
 * @param {string} props.text the message to share
 */
export default function BriefShare({ text }) {
  const [copied, setCopied] = useState(null)
  if (typeof text !== 'string' || !text.trim()) return null

  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setCopied('Copied.')
    } catch {
      setCopied('Could not copy. Select the text on this page instead.')
    }
  }

  return (
    <div className="mt-8 border-t border-un1t-border pt-5">
      <div className="flex flex-wrap items-center gap-2 max-md:[&>a]:min-h-[44px] max-md:[&>button]:min-h-[44px]">
        <Button as="a" href={whatsappShareUrl(text)} target="_blank" rel="noopener noreferrer" size="sm" icon={MessageCircle}>
          {BRIEF_SHARE_LABEL}
        </Button>
        <Button type="button" variant="secondary" size="sm" icon={Copy} onClick={copy}>{BRIEF_COPY_LABEL}</Button>
        <span role="status" className="text-sm text-un1t-subtle">{copied}</span>
      </div>
      <p className="mt-2 text-sm text-un1t-subtle">{BRIEF_SHARE_HINT}</p>
    </div>
  )
}

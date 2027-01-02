'use client'

// MCPEMAIL.1 — the approve page's one button. It posts the approval once to
// the cookie-session route and shows the outcome inline. The button is off
// until the person ticks that they have looked at the email shown above it
// (APPROVESEE.1); the route refuses a press without it. Every prop is a
// plain value (the page is a server component).

import { useRef, useState } from 'react'
import { Button } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import { notKnown } from '@/lib/send-answer'

const NO_ANSWER = notKnown('this was approved')

export default function CampaignApproveForm({ token, label, whenLabel = null, notice = null, memberStory = false }) {
  const [state, setState] = useState('idle') // idle | posting | done | error
  const [message, setMessage] = useState('')
  const [seen, setSeen] = useState(false)
  const inFlight = useRef(false)

  async function approve() {
    if (!seen || inFlight.current || state === 'done') return
    inFlight.current = true
    setState('posting')
    setMessage('')
    try {
      const res = await fetch(`/api/communications/campaigns/approve/${encodeURIComponent(token)}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email_seen: true }),
      })
      let body = null
      try { body = await res.json() } catch { /* a non-JSON answer: handled below */ }
      // A gateway's own page is no answer: the press may have gone through.
      if (!body) {
        setState('error')
        setMessage(NO_ANSWER)
        return
      }
      if (res.ok && body.success) {
        const data = body.data || {}
        setState('done')
        setMessage(data.status === 'scheduled'
          ? `Scheduled for ${whenLabel || data.scheduled_at}. The final head count is taken when it sends.`
          : 'Queued. It starts sending within a minute or two; the final head count is taken when it sends.')
        return
      }
      setState('error')
      setMessage(body.error || `This could not be approved (${res.status}). Try again.`)
    } catch {
      setState('error')
      setMessage(NO_ANSWER)
    } finally {
      inFlight.current = false
    }
  }

  const finished = state === 'posting' || state === 'done'
  return (
    <div className="space-y-4">
      {notice && state !== 'done' && <p className="font-semibold text-un1t-text">{notice}</p>}
      <label className="flex items-center gap-3 text-un1t-text max-md:min-h-[44px]">
        <input type="checkbox" className="h-5 w-5 shrink-0" checked={seen} disabled={finished} onChange={(e) => setSeen(e.target.checked)} />
        {memberStory ? 'I have checked the email above, and the member agreed to their words and photo being used.' : 'I have checked the email above'}
      </label>
      <Button type="button" onClick={approve} disabled={finished || !seen} className="!whitespace-normal max-md:min-h-[44px] max-md:w-full">
        {state === 'posting' ? 'Approving…' : label}
      </Button>
      {state === 'done' && <p role="status" className="rounded-xl bg-tone-mint px-4 py-3 text-sm text-tone-mint-ink">{message}</p>}
      {state === 'error' && <NoteStrip>{message}</NoteStrip>}
    </div>
  )
}

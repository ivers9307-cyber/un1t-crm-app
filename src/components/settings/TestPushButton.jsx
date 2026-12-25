'use client'

// NOTIF.4 — admin test-push button.
//
// Fires a categoryless push at a specific user via /api/admin/push/test.
// Surfaces the response inline (n sent / n invalidated). Useful for
// verifying end-to-end delivery without waiting for a real reminder.
//
// "0 sent · n blocked" here means the recipient's master
// push_notifications switch is off — not a device problem. It used to
// also mean "the diagnostic suppressed itself"; see the route's header
// for why there is no category (PUSH-TEST.1).

import { useState } from 'react'
import { Send, Check, AlertTriangle } from 'lucide-react'
import { Button } from '@/components/ui'

export default function TestPushButton({ recipientId, recipientName }) {
  const [state, setState] = useState('idle')  // 'idle' | 'sending' | 'done' | 'error'
  const [result, setResult] = useState(null)

  async function send() {
    setState('sending')
    setResult(null)
    try {
      const res = await fetch('/api/admin/push/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recipient_id: recipientId }),
      })
      const j = await res.json()
      if (!res.ok || !j.success) {
        setState('error')
        setResult(j.error || `HTTP ${res.status}`)
      } else {
        setState('done')
        setResult(j.data)
        setTimeout(() => { setState('idle'); setResult(null) }, 4000)
      }
    } catch (e) {
      setState('error')
      setResult(e.message || 'Network error')
    }
  }

  if (state === 'done' && result) {
    const { sent, skipped, invalidated } = result
    return (
      <span role="status" className="inline-flex flex-wrap items-center gap-1 text-sm">
        {sent > 0
          ? <span className="inline-flex items-center gap-1 text-tone-mint-ink"><Check size={14} aria-hidden="true" /> sent {sent}</span>
          : <span className="inline-flex items-center gap-1 text-tone-apricot-ink"><AlertTriangle size={14} aria-hidden="true" /> 0 sent</span>}
        {invalidated > 0 && <span className="text-un1t-danger">· {invalidated} stale</span>}
        {skipped > 0 && <span className="text-un1t-subtle">· {skipped} blocked</span>}
      </span>
    )
  }

  if (state === 'error') {
    return (
      <span role="alert" className="inline-flex items-center gap-1 text-sm text-un1t-danger" title={result}>
        <AlertTriangle size={14} aria-hidden="true" /> failed
      </span>
    )
  }

  return (
    <Button
      size="sm" variant="secondary" icon={Send} loading={state === 'sending'} onClick={send}
      title={`Send a test push to ${recipientName}`} className="max-md:min-h-[44px]"
    >
      {state === 'sending' ? 'sending' : 'Test push'}
    </Button>
  )
}

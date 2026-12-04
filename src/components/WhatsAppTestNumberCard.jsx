'use client'

// MCPWABROADCAST.2 — /account: the person's own WhatsApp number for broadcast
// test messages. Claude can send a test of a broadcast draft to this number
// and nowhere else, so it is set here, signed in, by the person themselves
// (/api/account/whatsapp-test-number is the only writer).

import { useEffect, useState } from 'react'
import { MessageCircle } from 'lucide-react'
import { Button } from '@/components/ui'

const ENDPOINT = '/api/account/whatsapp-test-number'

export default function WhatsAppTestNumberCard() {
  const [saved, setSaved] = useState(undefined) // undefined while loading, null = none
  const [phone, setPhone] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => {
    let live = true
    fetch(ENDPOINT, { cache: 'no-store' })
      .then((r) => r.json())
      .then((body) => {
        if (!live) return
        if (!body.success) throw new Error(body.error)
        setSaved(body.data.number)
        setPhone(body.data.number ? `+${body.data.number}` : '')
      })
      .catch(() => { if (live) setError('Could not load your test number.') })
    return () => { live = false }
  }, [])

  async function save(method, payload) {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(ENDPOINT, {
        method,
        headers: payload ? { 'Content-Type': 'application/json' } : undefined,
        body: payload ? JSON.stringify(payload) : undefined,
      })
      const body = await res.json()
      if (!body.success) throw new Error(body.error || 'Something went wrong.')
      setSaved(body.data.number)
      setPhone(body.data.number ? `+${body.data.number}` : '')
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div id="whatsapp-test-number" className="border-t border-un1t-border pt-6">
      <h2 className="text-sm font-semibold uppercase tracking-wider text-un1t-subtle mb-3">WhatsApp test messages</h2>
      <div className="p-4 rounded-xl bg-un1t-surface border border-un1t-border">
        <div className="flex items-start gap-3">
          <MessageCircle size={18} className="text-un1t-subtle mt-0.5 shrink-0" />
          <div className="flex-1 min-w-0">
            <div className="text-sm font-medium text-un1t-text">Your own WhatsApp number</div>
            <p className="text-xs text-un1t-subtle mt-1">
              When you ask Claude to send you a test of a WhatsApp broadcast, it goes to this number and nowhere else.
              Only you can set it, here. Use your own mobile, with its country code if it is not Irish or UK.
            </p>
            <form
              className="mt-3 flex flex-wrap items-center gap-2"
              onSubmit={(e) => { e.preventDefault(); save('PUT', { phone }) }}
            >
              <input
                type="tel"
                aria-label="Your WhatsApp number"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+353 87 123 4567"
                disabled={busy || saved === undefined}
                className="w-56 bg-un1t-bg border border-un1t-border rounded-md px-2.5 py-1.5 text-sm text-un1t-text placeholder:text-un1t-muted focus:outline-none focus:border-un1t-muted"
              />
              <Button type="submit" size="sm" disabled={busy || saved === undefined || !phone.trim()}>
                {busy ? 'Saving…' : 'Save'}
              </Button>
              {saved ? (
                <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => save('DELETE')}>
                  Remove
                </Button>
              ) : null}
            </form>
            {saved ? <p className="mt-2 text-xs text-un1t-subtle">Saved: +{saved}</p> : null}
            {saved === null && !error ? <p className="mt-2 text-xs text-un1t-subtle">No number set, so no test message can be sent.</p> : null}
            {error ? <p role="alert" className="mt-2 text-xs text-red-700">{error}</p> : null}
          </div>
        </div>
      </div>
    </div>
  )
}

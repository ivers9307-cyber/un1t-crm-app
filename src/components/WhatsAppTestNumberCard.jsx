'use client'

// MCPWABROADCAST.2 — /account: the person's own WhatsApp number for broadcast
// test messages. Claude can send a test of a broadcast draft to this number
// and nowhere else, so it is set here, signed in, by the person themselves
// (/api/account/whatsapp-test-number is the only writer).

import { useEffect, useState } from 'react'
import NoteStrip from '@/components/NoteStrip'
import { Button } from '@/components/ui'
import { INPUT } from '@/components/field-classes'
import { changeProblem } from '@/components/money/answers'
import { HINT, ON_CARD, Panel } from './account/parts'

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
      setError(changeProblem(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Panel
      id="whatsapp-test-number"
      title="Your own WhatsApp number"
      hint="When you ask Claude to send you a test of a WhatsApp broadcast, it goes to this number and nowhere else. Only you can set it, here. Use your own mobile, with its country code if it is not Irish or UK."
    >
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => { e.preventDefault(); save('PUT', { phone }) }}
      >
        <input
          type="tel"
          aria-label="Your WhatsApp number"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          placeholder="+353 87 123 4567"
          disabled={busy || saved === undefined}
          className={`${INPUT} w-56`}
        />
        <Button type="submit" disabled={busy || saved === undefined || !phone.trim()}>
          {busy ? 'Saving…' : 'Save'}
        </Button>
        {saved ? (
          <Button type="button" variant="secondary" className={ON_CARD} disabled={busy} onClick={() => save('DELETE')}>
            Remove
          </Button>
        ) : null}
      </form>
      {saved ? <p className={HINT}>Saved: +{saved}</p> : null}
      {saved === null && !error ? <p className={HINT}>No number set, so no test message can be sent.</p> : null}
      {error ? <NoteStrip>{error}</NoteStrip> : null}
    </Panel>
  )
}

'use client'
// REPLACE.1b — "Shifts up for grabs" on /dashboard/today: shifts a manager
// offered to the team that the viewer could take (GET /api/schedule/offers,
// the same default-6 rule as the push). Claim = first come, first served;
// the server's words say who won. When, what and where only: never a count
// or a minimum (COACHSCOPE.1). Renders nothing when nothing is on offer.
import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui'
import { ActionRow, Notice, Rows, Section } from '@/components/dashboard/Report'
import { offerWhenLine, offerClaimResultText } from '@shared/offer-to-team'

export default function OfferedShifts({ locationId }) {
  const router = useRouter()
  const [offers, setOffers] = useState([])
  const [busyId, setBusyId] = useState(null)
  const [message, setMessage] = useState(null) // { tone, text }

  const load = useCallback(async () => {
    if (!locationId) return
    try {
      const res = await fetch(`/api/schedule/offers?location_id=${encodeURIComponent(locationId)}`)
      const json = await res.json().catch(() => ({}))
      setOffers(res.ok && json.success ? (json.data || []) : [])
    } catch (e) {
      console.error('[OfferedShifts] load error:', e?.message || e)
    }
  }, [locationId])

  useEffect(() => { load() }, [load])

  async function claim(offer) {
    if (busyId) return
    setBusyId(offer.id)
    setMessage(null)
    try {
      const res = await fetch(`/api/schedule/offers/${offer.id}/claim`, { method: 'POST' })
      const json = await res.json().catch(() => ({}))
      setMessage(offerClaimResultText(res.status, json))
      await load()
      if (res.ok && json.success) router.refresh()
    } catch {
      setMessage({ tone: 'error', text: 'Network error. Please try again.' })
    } finally {
      setBusyId(null)
    }
  }

  if (offers.length === 0 && !message) return null
  return (
    <Section title="Shifts up for grabs" count={offers.length || null}>
      {message && (
        <Notice role="status" tone={message.tone === 'success' ? 'mint' : 'rose'} className="mt-3">{message.text}</Notice>
      )}
      {offers.length > 0 && (
        <Rows>
          {offers.map((o) => {
            const when = offerWhenLine(o)
            return (
              <ActionRow
                key={o.id}
                title={[o.shift_name || 'Shift', o.studio_name].filter(Boolean).join(' · ')}
                subtitle={when}
                actions={(
                  <Button
                    type="button"
                    onClick={() => claim(o)}
                    disabled={!!busyId}
                    loading={busyId === o.id}
                    aria-label={`Claim ${o.shift_name || 'shift'}, ${when}`}
                  >
                    Claim
                  </Button>
                )}
              />
            )
          })}
        </Rows>
      )}
    </Section>
  )
}

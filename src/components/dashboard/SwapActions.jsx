'use client'
// SwapActions — coach self-service swap surfaces on /dashboard/today (CT-P3b).
//
// Two sections, both mounted above MyRequests:
//   1. "Swaps offered to you"  (GET ?for_me=1) — Accept / Decline a pending
//      targeted swap; Withdraw + "Awaiting manager" once it's awaiting_approval.
//   2. "Open swaps you can take" (GET ?open=1)  — Claim an unclaimed pool swap.
// "On with you today" is OnWithYouToday.jsx.
//
// Each section renders nothing when its list is empty (no empty-state noise),
// but the component itself is always mounted. After any successful PUT we
// refetch the swap lists AND call router.refresh() so MyRequests / MonthRoster
// re-pull their server data. Errors are inline + non-blocking (mirrors
// MyRequests' console.error + a small inline message).
//
// Lifecycle PUT contract (handled by the resolver behind the route):
//   accept / claim → { status: 'awaiting_approval' }
//   decline        → { status: 'rejected' }
//   withdraw       → { status: 'pending' }

import { useState, useEffect, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { Button, Tag } from '@/components/ui'
import { ActionRow, Notice, Rows, Section } from '@/components/dashboard/Report'
import { formatRecordDay } from '@/lib/record-time'

// ── helpers ──────────────────────────────────────────────────────────────
function shiftNameOf(row, fallback = 'a shift') {
  return row?.requester_shift?.shift_templates?.name || fallback
}

const LONG_DAY = { weekday: 'long', day: 'numeric', month: 'long' }
function shiftDayOf(row) {
  const day = row?.requester_shift?.shift_date
  return formatRecordDay(day, undefined, LONG_DAY) || day || undefined
}

// ── main component ─────────────────────────────────────────────────────────
export default function SwapActions({ locationId }) {
  const router = useRouter()
  const [offered, setOffered] = useState([])
  const [openPool, setOpenPool] = useState([])
  const [busyId, setBusyId] = useState(null)   // swap id currently mutating (+ verb)
  const [error, setError] = useState(null)
  // SWAPS.2 — advisory sentences from a successful claim/accept (approved
  // leave that day, an overlapping shift). The claim stands; the coach is
  // just told before their manager is.
  const [notice, setNotice] = useState(null)

  const loadSwaps = useCallback(async () => {
    if (!locationId) return
    try {
      const qs = `location_id=${encodeURIComponent(locationId)}`
      const [forMeRes, openRes] = await Promise.all([
        fetch(`/api/schedule/swaps?${qs}&for_me=1`),
        fetch(`/api/schedule/swaps?${qs}&open=1`),
      ])
      const forMeJson = await forMeRes.json().catch(() => ({}))
      const openJson = await openRes.json().catch(() => ({}))
      setOffered(forMeRes.ok && forMeJson.success ? (forMeJson.data || []) : [])
      setOpenPool(openRes.ok && openJson.success ? (openJson.data || []) : [])
    } catch (e) {
      console.error('[SwapActions] load swaps error:', e?.message || e)
    }
  }, [locationId])

  useEffect(() => {
    loadSwaps()
  }, [loadSwaps])

  // Drive a swap through the lifecycle, then refetch + refresh server data.
  async function mutate(id, status, verb) {
    if (busyId) return
    setBusyId(`${id}:${verb}`)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch(`/api/schedule/swaps/${id}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ status }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg = json.error || `Could not ${verb} (${res.status}).`
        console.error(`[SwapActions] ${verb} failed:`, msg)
        setError(msg)
      } else {
        if (Array.isArray(json.warnings) && json.warnings.length) setNotice(json.warnings)
        await loadSwaps()
        router.refresh()
      }
    } catch (e) {
      console.error(`[SwapActions] ${verb} error:`, e?.message || e)
      setError('Network error. Please try again.')
    } finally {
      setBusyId(null)
    }
  }

  if (offered.length === 0 && openPool.length === 0 && !error && !notice) return null

  return (
    <>
      {(error || notice) && (
        <div className="col-span-full space-y-3">
          {error && <Notice tone="rose" role="alert">{error}</Notice>}
          {notice && (
            <div role="status" className="rounded-xl bg-tone-apricot px-4 py-3 text-sm text-tone-apricot-ink">
              <div className="font-semibold">Sent to your manager. Heads up:</div>
              {notice.map((m, i) => <div key={i}>{m}</div>)}
            </div>
          )}
        </div>
      )}

      {offered.length > 0 && (
        <Section title="Swaps offered to you" count={offered.length}>
          <Rows>
            {offered.map((row) => {
              const waiting = row.status === 'awaiting_approval'
              return (
                <ActionRow
                  key={row.id}
                  stack={!waiting}
                  title={`${row.requester?.full_name || 'A colleague'} wants you to take ${shiftNameOf(row, 'a shift')}`}
                  subtitle={shiftDayOf(row)}
                  tag={waiting ? <Tag tone="apricot">Awaiting manager</Tag> : null}
                  actions={waiting ? (
                    <Button type="button" variant="secondary" loading={busyId === `${row.id}:withdraw`} onClick={() => mutate(row.id, 'pending', 'withdraw')}>
                      Withdraw
                    </Button>
                  ) : (
                    <>
                      <Button type="button" variant="secondary" loading={busyId === `${row.id}:decline`} onClick={() => mutate(row.id, 'rejected', 'decline')}>
                        Decline
                      </Button>
                      <Button type="button" loading={busyId === `${row.id}:accept`} onClick={() => mutate(row.id, 'awaiting_approval', 'accept')}>
                        Accept
                      </Button>
                    </>
                  )}
                />
              )
            })}
          </Rows>
        </Section>
      )}

      {openPool.length > 0 && (
        <Section title="Open swaps you can take" count={openPool.length}>
          <Rows>
            {openPool.map((row) => (
              <ActionRow
                key={row.id}
                title={`${row.requester?.full_name || 'A colleague'}, ${shiftNameOf(row, 'Shift')}`}
                subtitle={shiftDayOf(row)}
                actions={(
                  <Button type="button" loading={busyId === `${row.id}:claim`} onClick={() => mutate(row.id, 'awaiting_approval', 'claim')}>
                    Claim
                  </Button>
                )}
              />
            ))}
          </Rows>
        </Section>
      )}
    </>
  )
}

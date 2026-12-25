'use client'

// CHURN-RADAR.1 — the at-risk member radar dashboard.
//
// Tabs:
//   At Risk       — scored active members + per-member win-back actions.
//   Win-back      — former members (lapsed 45–365 days) worth re-winning.
//   Overdue       — members whose MEMBERSHIP payment failed (a past-due
//                   subscription renewal / first payment); the chase-list.
//   Unpaid charges— every other confirmed past-due charge (fees, custom
//                   charges, class bookings, class packs, products), any amount.
//   Awaiting auth — PENDING charges Glofox hasn't collected yet (AWAITING-AUTH.1).
//   Quarantine    — zero-activity "ghost member" records for bulk triage.
//
// All data comes from /api/churn-radar/*. This file holds the requests and the
// state; what they look like is in src/components/churn-radar/.

import { countOrUnavailable, syncedAtLine } from '@/lib/radar-copy'
import { useEffect, useState, useCallback } from 'react'
import { Button, ConfirmDialog, Loading } from '@/components/ui'
import { Notice } from '@/components/dashboard/Report'
import { RadarOutreachAvailable } from '@/components/RadarOutreachButton'
import ChurnSummary from '@/components/churn-radar/ChurnSummary'
import {
  AwaitingAuthList, OverdueList, PaymentFailedBlock, Quarantine, RadarList, UnpaidChargesList, WinbackList,
} from '@/components/churn-radar/ChurnLists'
import { DigestSettings, DunningSettings } from '@/components/churn-radar/ChurnSettings'

const ACTION_DONE = {
  contacted: 'Logged as contacted',
  task_assigned: 'Follow-up task created',
  winback_sent: 'Win-back message sent',
  outreach_sent: 'WhatsApp template sent',
  payment_reminder: 'Payment reminders started',
  snoozed: 'Snoozed for 14 days',
  dismissed: 'Reclassified as not a member and removed from the radar',
}

/** `zone` is the active studio's clock. */
export default function ChurnRadar({ zone }) {
  const [tab, setTab] = useState('radar')
  const [radar, setRadar] = useState(null)
  // UN1TRADAR.2 — the response's source and data freshness (beside `data`)
  const [radarMeta, setRadarMeta] = useState({ source: null, dataAsOf: null, zone: null, outreachAvailable: true })
  const [quarantine, setQuarantine] = useState(null)
  const [winback, setWinback] = useState(null)
  const [overdue, setOverdue] = useState(null)
  const [charges, setCharges] = useState(null)
  const [awaiting, setAwaiting] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(null)        // contactId mid-action
  const [flash, setFlash] = useState(null)      // transient result banner
  const [selected, setSelected] = useState(() => new Set())
  const [failed, setFailed] = useState({})      // which lists could not be read
  const [dismissing, setDismissing] = useState(null) // the member being asked about

  const loadRadar = useCallback(async () => {
    setError(null)
    setFailed((f) => ({ ...f, radar: false }))
    try {
      const r = await fetch('/api/churn-radar', { cache: 'no-store' })
      const j = await r.json()
      if (!r.ok || !j.success) throw new Error(j.error || 'Failed to load radar')
      setRadar(j.data)
      setRadarMeta({ source: j.source ?? null, dataAsOf: j.dataAsOf ?? null, zone: j.dataAsOfZone ?? null, outreachAvailable: j.outreachAvailable !== false })
    } catch (e) {
      setError(e.message)
      setFailed((f) => ({ ...f, radar: true }))
    } finally {
      setLoading(false)
    }
  }, [])

  const loadQuarantine = useCallback(async () => {
    setFailed((f) => ({ ...f, quarantine: false }))
    try {
      const r = await fetch('/api/churn-radar/quarantine', { cache: 'no-store' })
      const j = await r.json()
      if (!r.ok || !j.success) throw new Error(j.error || 'Failed to load quarantine')
      setQuarantine(j.data.items)
    } catch (e) {
      setError(e.message)
      setFailed((f) => ({ ...f, quarantine: true }))
    }
  }, [])

  const loadWinback = useCallback(async () => {
    setFailed((f) => ({ ...f, winback: false }))
    try {
      const r = await fetch('/api/churn-radar/winback', { cache: 'no-store' })
      const j = await r.json()
      if (!r.ok || !j.success) throw new Error(j.error || 'Failed to load win-back')
      setWinback(j.data)
    } catch (e) {
      setError(e.message)
      setFailed((f) => ({ ...f, winback: true }))
    }
  }, [])

  const loadOverdue = useCallback(async () => {
    setFailed((f) => ({ ...f, overdue: false }))
    try {
      const r = await fetch('/api/churn-radar/overdue', { cache: 'no-store' })
      const j = await r.json()
      if (!r.ok || !j.success) throw new Error(j.error || 'Failed to load overdue')
      setOverdue(j.data)
    } catch (e) {
      setError(e.message)
      setFailed((f) => ({ ...f, overdue: true }))
    }
  }, [])

  const loadCharges = useCallback(async () => {
    setFailed((f) => ({ ...f, charges: false }))
    try {
      const r = await fetch('/api/churn-radar/unpaid-charges', { cache: 'no-store' })
      const j = await r.json()
      if (!r.ok || !j.success) throw new Error(j.error || 'Failed to load unpaid charges')
      setCharges(j.data)
    } catch (e) {
      setError(e.message)
      setFailed((f) => ({ ...f, charges: true }))
    }
  }, [])

  const loadAwaiting = useCallback(async () => {
    setFailed((f) => ({ ...f, awaiting: false }))
    try {
      const r = await fetch('/api/churn-radar/awaiting-authorization', { cache: 'no-store' })
      const j = await r.json()
      if (!r.ok || !j.success) throw new Error(j.error || 'Failed to load awaiting authorization')
      setAwaiting(j.data)
    } catch (e) {
      setError(e.message)
      setFailed((f) => ({ ...f, awaiting: true }))
    }
  }, [])

  useEffect(() => { loadRadar() }, [loadRadar])
  useEffect(() => {
    if (tab === 'quarantine' && quarantine === null) loadQuarantine()
    if (tab === 'winback' && winback === null) loadWinback()
    if (tab === 'overdue' && overdue === null) loadOverdue()
    if (tab === 'charges' && charges === null) loadCharges()
    if (tab === 'awaiting' && awaiting === null) loadAwaiting()
  }, [tab, quarantine, winback, overdue, charges, awaiting, loadQuarantine, loadWinback, loadOverdue, loadCharges, loadAwaiting])

  function showFlash(msg, ok = true) {
    setFlash({ msg, ok })
    setTimeout(() => setFlash(null), 5000)
  }

  async function runAction(contactId, action, extra = {}) {
    setBusy(contactId)
    try {
      const r = await fetch('/api/churn-radar/action', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ contact_id: contactId, action, ...extra }),
      })
      const j = await r.json()
      if (!r.ok || !j.success) throw new Error(j.error || 'Action failed')
      showFlash(ACTION_DONE[action] || 'Done')
      await loadRadar()
      if (winback !== null) await loadWinback()
      if (overdue !== null) await loadOverdue()
      if (charges !== null) await loadCharges()
      if (awaiting !== null) await loadAwaiting()
    } catch (e) {
      showFlash(e.message, false)
    } finally {
      setBusy(null)
    }
  }

  // RADAR-PAY.2 — re-pull one member straight from Glofox, then reload
  // the lists so a now-resolved account drops off the column (and can't
  // be dunned). Reuses the per-row `busy` lock so its spinner shows.
  async function runRefresh(contactId) {
    setBusy(contactId)
    try {
      const r = await fetch('/api/churn-radar/refresh-member', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ contact_id: contactId }),
      })
      const j = await r.json()
      if (!r.ok || !j.success) throw new Error(j.error || 'Refresh failed')
      showFlash(
        j.data.still_flagged
          ? 'Read again from Glofox: still behind on payment.'
          : 'Read again from Glofox: the account is clear, so it comes off the list.',
      )
      await loadRadar()
      if (winback !== null) await loadWinback()
      if (overdue !== null) await loadOverdue()
      if (charges !== null) await loadCharges()
      if (awaiting !== null) await loadAwaiting()
    } catch (e) {
      showFlash(e.message, false)
    } finally {
      setBusy(null)
    }
  }

  async function runQuarantine(decision) {
    const ids = [...selected]
    if (ids.length === 0) return
    setBusy('quarantine')
    try {
      const r = await fetch('/api/churn-radar/quarantine', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ contact_ids: ids, decision }),
      })
      const j = await r.json()
      if (!r.ok || !j.success) throw new Error(j.error || 'Triage failed')
      showFlash(`${j.data.triaged} record${j.data.triaged === 1 ? '' : 's'} ${decision === 'stale' ? 'marked stale' : 'kept'}`)
      setSelected(new Set())
      await loadQuarantine()
      await loadRadar()  // summary's quarantine count changed
    } catch (e) {
      showFlash(e.message, false)
    } finally {
      setBusy(null)
    }
  }

  function toggleSelect(id) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
  }

  if (loading) return <Loading label="Loading radar…" />

  // Null when the radar could not be read: its figures then say so, never 0.
  const summary = radar?.summary || null
  // UN1TRADAR.3: the re-pull reads Glofox, so it is offered only at a Glofox
  // studio (the route refuses it elsewhere too). UN1TDUN.1: the payment
  // reminder works at a un1t.online studio too.
  const glofoxOnly = radarMeta.source === 'glofox'
  const canRemind = glofoxOnly || radarMeta.source === 'un1t_online'
  const row = { busy, onAction: runAction, onDismiss: setDismissing, onRefresh: glofoxOnly ? runRefresh : null }
  const freshness = radarMeta.source === 'un1t_online' && radarMeta.zone
    ? syncedAtLine(radarMeta.dataAsOf, radarMeta.zone)
    : null
  const tabs = [
    { key: 'radar', label: 'At risk', count: radar ? radar.radar?.length || 0 : null },
    { key: 'winback', label: 'Win-back', count: winback ? winback.winback.length : null },
    { key: 'overdue', label: 'Overdue', count: summary ? summary.overdue : null },
    { key: 'charges', label: 'Unpaid charges', count: summary ? countOrUnavailable(summary.unpaidCharges) : null },
    { key: 'awaiting', label: 'Awaiting authorization', count: summary ? countOrUnavailable(summary.awaitingAuth) : null },
    { key: 'quarantine', label: 'Quarantine', count: quarantine ? quarantine.length : summary ? summary.quarantine : null },
  ]

  return (
    <RadarOutreachAvailable.Provider value={radarMeta.outreachAvailable}>
      {/* In view wherever the pressed row is on the page. */}
      {flash && (
        <Notice tone={flash.ok ? 'mint' : 'rose'} role={flash.ok ? 'status' : 'alert'} className="sticky top-2 z-10 mb-4 shadow-md">{flash.msg}</Notice>
      )}
      {error && <Notice tone="rose" role="alert" className="mb-4">{error}</Notice>}

      {/* UN1TRADAR.2: how fresh a un1t.online studio's numbers are. */}
      {freshness && <p className="mb-3 text-sm text-un1t-subtle">{freshness}</p>}

      <ChurnSummary summary={summary} />

      <div role="group" aria-label="Churn lists" className="-mx-4 mb-5 flex gap-1 overflow-x-auto px-4 pb-1 md:mx-0 md:flex-wrap md:px-0">
        {tabs.map((t) => (
          <Button
            key={t.key}
            type="button"
            size="sm"
            variant={tab === t.key ? 'secondary' : 'ghost'}
            aria-pressed={tab === t.key}
            onClick={() => setTab(t.key)}
            className="shrink-0 max-md:min-h-[44px]"
          >
            {t.label}{t.count != null && <span className="font-normal tabular-nums">{t.count}</span>}
          </Button>
        ))}
      </div>

      {tab === 'radar' && radar?.pinned?.length > 0 && (
        <PaymentFailedBlock rows={radar.pinned} onOpen={() => setTab('overdue')} />
      )}
      {tab === 'radar' && (
        <RadarList radar={radar ? radar.radar || [] : null} failed={failed.radar} canRemind={canRemind} snoozed={summary?.snoozed} {...row} />
      )}
      {tab === 'winback' && <WinbackList data={winback} failed={failed.winback} {...row} />}
      {tab === 'overdue' && <OverdueList data={overdue} failed={failed.overdue} canRemind={canRemind} {...row} />}
      {tab === 'charges' && <UnpaidChargesList data={charges} failed={failed.charges} {...row} />}
      {tab === 'awaiting' && <AwaitingAuthList data={awaiting} failed={failed.awaiting} {...row} />}
      {tab === 'quarantine' && (
        <Quarantine items={quarantine} failed={failed.quarantine} selected={selected} busy={busy} zone={zone}
          onToggle={toggleSelect} onSelectAll={(all) => setSelected(all ? new Set((quarantine || []).map((q) => q.contactId)) : new Set())}
          onTriage={runQuarantine} />
      )}

      <div className="mt-12 grid gap-x-10 gap-y-9 lg:grid-cols-2">
        <DigestSettings />
        <DunningSettings />
      </div>

      {/* CHURN-CLEAN.1: asked first, because it takes the member off every
          churn list and out of the active base for good. */}
      <ConfirmDialog
        open={dismissing !== null}
        title={`Reclassify ${dismissing?.name || 'this member'} as "not a paying member"?`}
        confirmLabel="Not a member"
        danger
        onConfirm={() => { const { contactId } = dismissing; setDismissing(null); runAction(contactId, 'dismissed') }}
        onClose={() => setDismissing(null)}
      >
        They drop off every churn list and stop counting toward the active base. Use this for leads, trials, and one-off
        class packs that slipped onto the list.
      </ConfirmDialog>
    </RadarOutreachAvailable.Provider>
  )
}

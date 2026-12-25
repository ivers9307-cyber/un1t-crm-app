'use client'

// APPROVALS.1 — central inbox view.
//
// Two views over /api/approvals/pending, refreshed when the tab regains focus
// and on a manual refresh. Customers: everything a customer is waiting on
// (agent requests, paid trials, corporate promo claims, offer purchases) as
// one queue of cards that are decided in place, with filters. Team and money
// (APPROVALSQ.4): the staff-side categories (leave, expenses, invoices and so
// on) as one list, oldest first, with filter chips. Six kinds are decided on
// their card; the rest show an Open button to their own page.

import { useEffect, useState, useCallback, useRef } from 'react'
import { CircleCheck, RefreshCw, TriangleAlert } from 'lucide-react'
import { Button, EmptyState, Loading, tabClasses } from '@/components/ui'
import { CARD_NOTE } from '@/components/approvals/card-styles'
import AgentRequestDecideCard from '@/components/AgentRequestDecideCard'
import TrialPurchaseReviewCard from '@/components/TrialPurchaseReviewCard'
import CorpPromoClaimCard from '@/components/CorpPromoClaimCard'
import OfferPurchaseCard from '@/components/approvals/OfferPurchaseCard'
import BulkClearBar from '@/components/approvals/BulkClearBar'
import UndoClearButton from '@/components/approvals/UndoClearButton'
import { undoWindowOpen } from '@/components/approvals/useUndoWindow'
import { isBulkClearable, runBulkUndo } from '@/lib/approvals/bulk-clear'
import { undoClearRequest } from '@/lib/approvals/undo-clear-request'
import { TEAM_CARDS, TeamLinkCard } from '@/components/approvals/team-cards'
import { buildCustomerQueue, filterQueue, teamProviders } from '@/lib/approvals/customer-queue'
import { buildTeamQueue, filterTeamQueue } from '@/lib/approvals/team-queue'

// APPROVALSQ.6 — "This studio" (the default, exactly as always) or "All my
// studios" (?scope=all). The choice is kept per browser; it is read in an effect,
// never during render, so the server and the first client render agree.
const SCOPE_KEY = 'un1t-approvals-scope'
const PENDING_URL = '/api/approvals/pending'
const PENDING_ALL_URL = '/api/approvals/pending?scope=all'

// Exempt from the studio-header guard: the list is about the person, not an item.
async function fetchPending(pendingUrl) {
  const r = await fetch(pendingUrl, { cache: 'no-store' })
  const j = await r.json()
  if (!j.success) throw new Error(j.error || 'Failed to load')
  return j.data
}

export default function ApprovalsInbox({ timezone = null, activeStudioId = null }) {
  const [scope, setScope] = useState('studio') // 'studio' | 'all'
  const [scopeReady, setScopeReady] = useState(false)
  const [studios, setStudios] = useState([])
  // What the last answer said about "All my studios".
  const [allInfo, setAllInfo] = useState({ on: false, failed: [], truncated: false })
  const [providers, setProviders] = useState([])
  const [total, setTotal] = useState(0)
  // APPROVALSUNAVAIL.1 — categories that could not be loaded this time.
  const [unavailable, setUnavailable] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [view, setView] = useState(null) // 'customers' | 'team'; chosen on first load
  const [chip, setChip] = useState('all')
  const [teamChip, setTeamChip] = useState('all')
  // Counts successful loads, so a list can tell "a reload has answered".
  const [loadedCount, setLoadedCount] = useState(0)

  useEffect(() => {
    try { if (window.localStorage.getItem(SCOPE_KEY) === 'all') setScope('all') } catch { /* storage unavailable: This studio */ }
    setScopeReady(true)
  }, [])

  const chooseScope = (next) => {
    if (next === scope) return
    try {
      if (next === 'all') window.localStorage.setItem(SCOPE_KEY, 'all')
      else window.localStorage.removeItem(SCOPE_KEY)
    } catch { /* not remembered; the choice still applies */ }
    setScope(next)
  }

  // Every load takes a number; an answer is applied only while its number is
  // still the latest, so a slow "All my studios" reply can never overwrite a
  // later "This studio" one (loading and error follow the same rule).
  const latestLoad = useRef(0)

  const load = useCallback(async () => {
    const mine = ++latestLoad.current
    const isLatest = () => latestLoad.current === mine
    setLoading(true)
    setError(null)
    let ok = false
    try {
      let data = await fetchPending(scope === 'all' ? PENDING_ALL_URL : PENDING_URL)
      // One studio is nothing to combine: the plain list, with no studio chips.
      if (scope === 'all' && (data.studios || []).length < 2) {
        // The saved choice no longer applies: forget it, so the next visit asks once.
        if (isLatest()) { try { window.localStorage.removeItem(SCOPE_KEY) } catch { /* storage unavailable */ } }
        data = await fetchPending(PENDING_URL)
      }
      if (!isLatest()) return false
      const j = { data }
      setStudios(j.data.studios || [])
      setAllInfo(j.data.scope === 'all'
        ? { on: true, failed: j.data.failedStudios || [], truncated: !!j.data.truncated }
        : { on: false, failed: [], truncated: false })
      setProviders(j.data.providers || [])
      setTotal(j.data.total || 0)
      setUnavailable(Array.isArray(j.data.unavailable) ? j.data.unavailable : [])
      const team = teamProviders(j.data.providers || [])
      // Open on Customers when something waits there or there is no team view.
      setView((prev) => {
        if (prev) return prev
        const q = buildCustomerQueue(j.data.providers || [])
        return q.total > 0 || team.length === 0 ? 'customers' : 'team'
      })
      ok = true
      setLoadedCount((n) => n + 1)
    } catch (e) {
      if (isLatest()) setError(e.message)
    } finally {
      if (isLatest()) setLoading(false)
    }
    return ok // true when the response arrived and was applied
  }, [scope])

  // Loads once the saved choice is known, and again whenever the scope changes.
  useEffect(() => { if (scopeReady) load() }, [load, scopeReady])

  // Refocus → refresh, so coming back from /schedule/expenses after
  // approving something drops the count without a manual click.
  useEffect(() => {
    const onFocus = () => load()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [load])

  const team = teamProviders(providers)
  const queue = buildCustomerQueue(providers)
  const teamQueue = buildTeamQueue(providers)
  const hasCustomers = queue.chips.length > 0
  const teamCount = team.reduce((sum, p) => sum + (p.count || 0), 0)
  const hasTeam = team.length > 0
  const shownView = view === 'team' && hasTeam ? 'team'
    : view === 'customers' && hasCustomers ? 'customers'
      : hasCustomers ? 'customers' : 'team'

  // AGENT-REQ-UX.1 — an inline decision resolved one pending item. Drop the
  // badge counts immediately; the card itself keeps rendering its outcome
  // (the item stays in the list until the next load()/refocus refresh).
  const onItemDecided = useCallback((providerKey) => {
    setProviders((ps) => ps.map((p) => p.key === providerKey ? { ...p, count: Math.max(0, p.count - 1) } : p))
    setTotal((t) => Math.max(0, t - 1))
  }, [])

  // APPROVALSQ.5 — a quiet clear was undone: the request is waiting again, so
  // put back the one the decision took off.
  const onItemUndone = useCallback((providerKey) => {
    setProviders((ps) => ps.map((p) => p.key === providerKey ? { ...p, count: p.count + 1 } : p))
    setTotal((t) => t + 1)
  }, [])

  const showSwitch = studios.length >= 2
  const allMode = scope === 'all' && allInfo.on

  // Nothing has loaded yet, so an empty list says nothing about what is waiting.
  const neverLoaded = loadedCount === 0

  return (
    <div className="space-y-4">
      {unavailable.length > 0 && (
        <div role="alert" className={CARD_NOTE.warn}>
          Could not load {unavailable.join(', ')}. What is shown here may be missing items from {unavailable.length === 1 ? 'it' : 'them'}; refresh to try again.
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        {hasCustomers && hasTeam && (
          <div className={STRIP}>
            <ViewButton active={shownView === 'customers'} count={queue.total} onClick={() => setView('customers')}>Customers</ViewButton>
            <ViewButton active={shownView === 'team'} count={teamCount} onClick={() => setView('team')}>Team and money</ViewButton>
          </div>
        )}
        <div className="ml-auto flex items-center gap-3">
          {!neverLoaded && (
            <span className="text-sm text-un1t-subtle">
              {total === 0 ? (unavailable.length > 0 ? 'Nothing shown' : 'All clear') : `${total} pending`}
            </span>
          )}
          <Button
            type="button"
            variant="secondary"
            size="icon"
            onClick={load}
            disabled={loading}
            aria-label="Refresh"
            className="max-md:h-11 max-md:w-11"
          >
            <RefreshCw size={16} className={loading ? 'animate-spin motion-reduce:animate-none' : ''} aria-hidden="true" />
          </Button>
        </div>
      </div>
      {showSwitch && (
        <div className="space-y-1.5">
          <div className={STRIP}>
            <ViewButton active={scope === 'studio'} onClick={() => chooseScope('studio')}>This studio</ViewButton>
            <ViewButton active={scope === 'all'} onClick={() => chooseScope('all')}>All my studios</ViewButton>
          </div>
          {allMode && (
            <p className="text-sm text-un1t-subtle">
              Showing {studios.length} studios. Each decision is made at the studio named on the card.
              {allInfo.failed.length > 0 && <> Could not load: {allInfo.failed.join(', ')}.</>}
              {allInfo.truncated && <> Showing the first {studios.length} studios.</>}
            </p>
          )}
        </div>
      )}

      {error && !neverLoaded && <div role="alert" className={CARD_NOTE.bad}>{error}</div>}

      {neverLoaded ? (
        error && !loading ? (
          <EmptyState
            role="alert"
            tone="rose"
            icon={<TriangleAlert className="h-6 w-6" aria-hidden="true" />}
            title="Approvals could not be loaded"
            description={error}
            action={<Button type="button" variant="secondary" onClick={load}>Try again</Button>}
          />
        ) : <Loading />
      ) : shownView === 'customers'
        /* key={scope}: switching the scope drops selection, bulk state and kept cards. */
        ? <CustomerList key={scope} queue={queue} chip={chip} setChip={setChip} loading={loading} onItemDecided={onItemDecided} onItemUndone={onItemUndone} onReload={load} loadedCount={loadedCount} timezone={timezone} activeStudioId={activeStudioId} />
        : <TeamList key={scope} queue={teamQueue} chip={teamChip} setChip={setTeamChip} loading={loading} onItemDecided={onItemDecided} timezone={timezone} activeStudioId={activeStudioId} />}
    </div>
  )
}

const STRIP = 'inline-flex max-w-full rounded-xl border border-un1t-border bg-un1t-surface p-1 max-md:[&>button]:min-h-[44px] green:gap-1 green:border-0 green:bg-transparent green:p-0'

function ViewButton({ active, count, onClick, children }) {
  return (
    <button type="button" aria-pressed={active} onClick={onClick} className={tabClasses({ active })}>
      {children}
      {count > 0 && <> <span className="ml-1 font-semibold tabular-nums">{count > 99 ? '99+' : count}</span></>}
    </button>
  )
}

// The filters over a list: one line that scrolls sideways on a phone.
function Filters({ chips, total, value, onChange }) {
  return (
    <div className="flex gap-2 max-md:-mx-4 max-md:overflow-x-auto max-md:px-4 max-md:[scrollbar-width:none] md:flex-wrap">
      {[{ key: 'all', label: 'All', count: total }, ...chips].map((c) => (
        <button
          key={c.key}
          type="button"
          aria-pressed={value === c.key}
          onClick={() => onChange(c.key)}
          className={`inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 text-sm transition-colors md:min-h-[34px] ${
            value === c.key
              ? 'border-un1t-accent bg-un1t-selected font-semibold text-un1t-text'
              : 'border-un1t-border text-un1t-subtle hover:text-un1t-text'
          }`}
        >
          {c.label} <span className="tabular-nums">{c.count}</span>
        </button>
      ))}
    </div>
  )
}

function NothingWaiting({ loading, title }) {
  if (loading) return <Loading />
  return (
    <EmptyState
      icon={<CircleCheck className="h-6 w-6" aria-hidden="true" />}
      title={title}
      description="New requests show up here."
    />
  )
}

const GROUP_HEADING = 'text-base font-bold text-un1t-text green:text-lg'

const CARDS = {
  agent_requests: AgentRequestDecideCard,
  trial_purchases: TrialPurchaseReviewCard,
  corp_promo_claims: CorpPromoClaimCard,
  offer_purchases: OfferPurchaseCard,
}

function CustomerList({ queue, chip, setChip, loading, onItemDecided, onItemUndone, onReload, loadedCount = 0, timezone, activeStudioId = null }) {
  // A chip whose provider vanished on a reload falls back to All.
  const key = queue.chips.some((c) => c.key === chip) ? chip : 'all'
  const { needsFixing: liveNeedsFixing, waiting: liveWaiting } = filterQueue(queue, key)

  // APPROVALSQ.5 — a Mia card cleared quietly stays on the page, with its
  // state and its Undo, for as long as its window is open, even across the
  // reload the clear triggers (the server no longer returns it). Same React key
  // and same list slot as before, so the card keeps its own state. Not counted
  // anywhere: the counts come from `queue`. Once the window has closed, the
  // next reload that no longer returns it drops it. Keyed like the cards.
  const [clearedCards, setClearedCards] = useState(() => new Map())
  const cardKey = (it) => `${it.providerKey}-${it.id}`
  // A later successful reload settles any undone card whose own reload failed.
  useEffect(() => {
    setClearedCards((m) => {
      let next = null
      for (const [k, e] of m) if (e.undone && !e.awaiting) { next = next || new Map(m); next.delete(k) }
      return next || m
    })
  }, [loadedCount])
  const liveKeys = new Set([...liveNeedsFixing, ...liveWaiting].map(cardKey))
  const nowMs = Date.now()
  const keptCleared = [...clearedCards.values()]
    .filter((e) => !liveKeys.has(cardKey(e.item)) && (e.undone || undoWindowOpen(e.at, nowMs)) && (key === 'all' || e.item.providerKey === key))
    .map((e) => e.item)
  const needsFixing = [...liveNeedsFixing, ...keptCleared.filter((i) => i.failed)]
  const waiting = [...liveWaiting, ...keptCleared.filter((i) => !i.failed)]

  // APPROVALSQ.2 — select mode: tick several Mia cards and clear them together.
  const [selectMode, setSelectMode] = useState(false)
  const [selected, setSelected] = useState(() => new Set())
  const [decided, setDecided] = useState(() => new Set())
  // `notice` is { error, text, undo?: { items, at } }: `undo` is on the notice of
  // a bulk clear that cleared something, and its Undo lives while the window
  // (counted from when the run finished) is open.
  const [notice, setNotice] = useState(null)
  const [undoRunning, setUndoRunning] = useState(false)
  const undoInFlight = useRef(false)
  // Switching chip drops the selection (switching view unmounts this list).
  useEffect(() => { setSelected(new Set()) }, [key])

  const clearable = [...needsFixing, ...waiting].filter((i) => isBulkClearable(i) && !decided.has(i.id))
  const selectedItems = clearable.filter((i) => selected.has(i.id))
  const leaveSelect = () => { setSelectMode(false); setSelected(new Set()) }
  const toggle = (id) => setSelected((prev) => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })
  const finished = ({ cleared, failed }) => {
    leaveSelect()
    setNotice(cleared.length === 0 && failed.length > 0
      ? { error: true, text: 'None could be cleared (already decided, or an error).' }
      : {
          error: false,
          text: `Cleared ${cleared.length}.${failed.length > 0 ? ` ${failed.length} could not be cleared (already decided, or an error).` : ''}`,
          undo: cleared.length > 0 ? { items: cleared, at: Date.now() } : null,
        })
    onReload?.()
  }
  // APPROVALSQ.5 — undo the whole bulk clear: one request after another, then
  // reload, then say how many went back. One run per press. (APPROVALSQ.6: each
  // request goes out with its item's own studio.)
  const undoBulk = async () => {
    // The cleared items themselves, so each undo carries its own studio.
    const items = notice?.undo?.items
    if (undoInFlight.current || !items?.length) return
    undoInFlight.current = true
    setUndoRunning(true)
    try {
      const { restored, failed } = await runBulkUndo(items, { undoOne: (item) => undoClearRequest(item) })
      setNotice(restored.length === 0
        ? { error: true, text: 'None could be restored.' }
        : { error: false, text: `Restored ${restored.length}.${failed.length > 0 ? ` ${failed.length} could not be restored.` : ''}` })
      onReload?.()
    } finally {
      undoInFlight.current = false
      setUndoRunning(false)
    }
  }

  const renderCard = (it) => {
    const Card = CARDS[it.providerKey]
    if (!Card) return null
    const bulk = isBulkClearable(it)
      ? {
          selectable: selectMode && !decided.has(it.id),
          selected: selected.has(it.id),
          onToggle: () => toggle(it.id),
        }
      : {}
    const onDecided = (_id, request) => {
      if (isBulkClearable(it)) {
        setDecided((prev) => new Set(prev).add(it.id))
        setSelected((prev) => { const next = new Set(prev); next.delete(it.id); return next })
        // The card says it was a quiet clear through the request it got back.
        if (request?.details?.cleared?.silent === true) {
          setClearedCards((m) => new Map(m).set(cardKey(it), { item: it, at: Date.now() }))
        }
      }
      onItemDecided?.(it.providerKey)
    }
    // APPROVALSQ.5 — an undone clear: waiting again and selectable again. The
    // card must not vanish on Undo, so its kept entry stays (same key) while
    // the reload this triggers is answered; then the entry is dropped and the
    // card shows only while the server still returns the request. A failed
    // reload keeps it until the next successful one (the effect above).
    const onUndone = () => {
      setDecided((prev) => { const next = new Set(prev); next.delete(it.id); return next })
      const k = cardKey(it)
      setClearedCards((m) => m.has(k) ? new Map(m).set(k, { item: it, at: Date.now(), undone: true, awaiting: true }) : m)
      Promise.resolve(onReload?.()).then((ok) => {
        setClearedCards((m) => {
          const e = m.get(k)
          if (!e?.undone) return m
          const next = new Map(m)
          if (ok) next.delete(k); else next.set(k, { ...e, awaiting: false })
          return next
        })
      })
      onItemUndone?.(it.providerKey)
    }
    return <Card key={cardKey(it)} item={it} onDecided={onDecided} onUndone={onUndone} timezone={timezone} activeStudioId={activeStudioId} {...bulk} />
  }
  return (
    <div className="space-y-4">
      <Filters chips={queue.chips} total={queue.total} value={key} onChange={setChip} />
      {notice && !selectMode && (
        <div role={notice.error ? 'alert' : 'status'} className={`${notice.error ? CARD_NOTE.bad : CARD_NOTE.neutral}${notice.undo ? ' flex items-center justify-between gap-3' : ''}`}>
          {notice.undo ? <span>{notice.text}</span> : notice.text}
          {notice.undo && <UndoClearButton startedAt={notice.undo.at} disabled={undoRunning} onClick={undoBulk} />}
        </div>
      )}
      {selectMode ? (
        <BulkClearBar
          items={selectedItems}
          onSelectAll={() => setSelected(new Set(clearable.map((i) => i.id)))}
          onCancel={leaveSelect}
          onFinished={finished}
        />
      ) : clearable.length > 0 && (
        <div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => { setSelectMode(true); setNotice((n) => (n?.undo && undoWindowOpen(n.undo.at) ? n : null)) }}
            className="max-md:min-h-[44px]"
          >
            Select
          </Button>
        </div>
      )}
      {needsFixing.length === 0 && waiting.length === 0 ? (
        <NothingWaiting loading={loading} title="Nothing waiting on customers." />
      ) : (
        <div className="border-b border-un1t-border">
          {needsFixing.length > 0 && (
            <h2 className={`${GROUP_HEADING} pb-2.5`}>Needs fixing</h2>
          )}
          {needsFixing.map(renderCard)}
          {needsFixing.length > 0 && waiting.length > 0 && (
            <h2 className={`${GROUP_HEADING} border-t border-un1t-border pb-2.5 pt-7`}>Waiting</h2>
          )}
          {waiting.map(renderCard)}
        </div>
      )}
    </div>
  )
}

function TeamList({ queue, chip, setChip, loading, onItemDecided, timezone, activeStudioId = null }) {
  // A chip whose provider vanished on a reload falls back to All.
  const key = queue.chips.some((c) => c.key === chip) ? chip : 'all'
  const live = filterTeamQueue(queue, key)
  // A decided card stays until this view unmounts, so its follow-up question
  // (Keep them rostered / Unassign them, a clash notice) survives the reload
  // that the decision itself triggers. Same React key as before, so the card's
  // own state is kept. Not counted anywhere: the counts come from `queue`.
  const [decided, setDecided] = useState(() => new Map())
  const cardKey = (it) => `${it.providerKey}-${it.id}`
  const liveKeys = new Set(live.map(cardKey))
  const kept = [...decided.values()].filter((it) => !liveKeys.has(cardKey(it)) && (key === 'all' || it.providerKey === key))
  const items = [...live, ...kept]
  const markDecided = (it) => {
    setDecided((m) => (m.has(cardKey(it)) ? m : new Map(m).set(cardKey(it), it)))
    onItemDecided(it.providerKey)
  }
  return (
    <div className="space-y-4">
      <Filters chips={queue.chips} total={queue.total} value={key} onChange={setChip} />
      {items.length === 0 ? (
        <NothingWaiting loading={loading} title="Nothing waiting on your review." />
      ) : (
        <div className="border-b border-un1t-border">
          {items.map((it) => {
            const Card = TEAM_CARDS[it.providerKey] || TeamLinkCard
            return (
              <Card
                key={cardKey(it)}
                item={it}
                providerKey={it.providerKey}
                providerLabel={it.providerLabel}
                timezone={timezone}
                activeStudioId={activeStudioId}
                onDecided={() => markDecided(it)}
              />
            )
          })}
        </div>
      )}
    </div>
  )
}

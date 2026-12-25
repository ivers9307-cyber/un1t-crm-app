'use client'

// Door check-in roster (EVENT-CHECKIN.A; layout CHECKINLAYOUT.1).
//
// A sticky bar (progress, search, To arrive / In / All), then one slim row per
// person sorted by first name. People booked together sit in one bracket with
// "Check in all". An event with more than one start time is grouped by time:
// each header carries its own count and folds; the first time with anyone
// still to arrive opens on its own, and a search opens every time it matches.
// Every tap shows an Undo toast. Optimistic updates with revert-on-failure.
// CHECKINPAID.1: a member carrying paid_cents shows the amount beside the name.
// Talks to /api/events/[id]/checkin (+ /all). Phone-browser friendly.
//
// DOORMODE.1 — the door tool, for staff and hosts alike:
//   - Scan: the phone's rear camera reads the ticket QR (src/lib/door-scan.js:
//     the browser's own BarcodeDetector, or jsQR where there is none, loaded
//     only then and only when Scan is pressed); a browser that can do neither,
//     or a blocked camera, says so in a line and leaves the list. The scanned text
//     goes to the same POST the tap uses, as { code }.
//   - Every scan and tap ends in one large answer (words, an icon and a
//     colour: src/lib/door-result.js), in a live region.
//   - Each row says how the entry stands for money (a label, never an amount
//     here: `pay`).
//   - The list refreshes from the GET of the same route while the tab is
//     visible (src/lib/door-poll.js); a check-in this device has just made,
//     is sending or is holding unsent is never overwritten by a poll.
//   - A check-in that got no answer is kept in localStorage by row id
//     (src/lib/door-queue.js) and sent when the connection returns. A browser
//     that gives the page no storage has no queue: it says so once, and a
//     check-in with no answer fails aloud.
//   - At phone width the rows, tabs and buttons are at least 44px tall and
//     the Scan button sits under the thumb.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Search, Check, ChevronDown, ChevronRight, QrCode, X, AlertTriangle, XCircle, CheckCircle2, Clock } from 'lucide-react'
import { buildCheckinView, defaultOpenGroup } from '@/lib/event-checkins'
import { matchesAttendeeQuery } from '@/lib/attendee-search'
import { parseDoorCode, peekDoorCode, DOOR_CODE_MAX } from '@/lib/door-code'
import { queueKey, itemKey, readQueue, writeQueue, enqueue, dequeue, splitQueue, replayQueue, classifyStatus, doorStorage, isStuck, QUEUE_CAP } from '@/lib/door-queue'
import { createPoller, mergeRoster, memberKey } from '@/lib/door-poll'
import { startScanner, createScanDebounce, cameraBlockedByPolicy, reloadPage, SCANNER_MESSAGE } from '@/lib/door-scan'
import { doorResult, PAY_LABEL, PAY_TONE } from '@/lib/door-result'
import { formatRecordTime } from '@/lib/record-time'
import { useViewerZone } from '@/lib/use-viewer-zone'
import { buttonClasses } from '@/components/ui'
import { INPUT } from '@/components/field-classes'

// HOSTCHECKIN.1 — the host portal's theme tokens for the same page. Every
// class is written out in full (Tailwind only builds classes it can see).
const HOST_CLASSES = {
  '-mx-6': '-mx-4',
  'px-6': 'px-4',
  'bg-un1t-bg/95': 'bg-host-bg/95',
  'bg-un1t-bg': 'bg-host-well',
  'hover:bg-un1t-bg': 'hover:bg-host-hover',
  'bg-un1t-border/60': 'bg-host-border',
  'bg-un1t-surface': 'bg-host-panel',
  'bg-un1t-text': 'bg-host-accent',
  'text-un1t-bg': 'text-host-on-accent',
  'border-un1t-border': 'border-host-border',
  'border-un1t-muted': 'border-host-edge',
  'border-l-un1t-muted': 'border-l-host-edge',
  'text-un1t-text': 'text-host-text',
  'hover:text-un1t-text': 'hover:text-host-text',
  'text-un1t-subtle': 'text-host-hint',
  'bg-emerald-500/10': 'bg-host-ok-bg',
  'text-emerald-800': 'text-host-ok',
  'text-emerald-700': 'text-host-ok',
  'text-red-700': 'text-host-bad',
  'text-red-800': 'text-host-bad',
  'bg-red-500/10': 'bg-host-bad-bg',
  'border-red-500/40': 'border-host-bad-edge',
  'text-amber-800': 'text-host-warn',
  'bg-amber-500/10': 'bg-host-warn-bg',
  'border-amber-500/40': 'border-host-warn-edge',
  'border-emerald-500/40': 'border-host-ok-edge',
}

// The staff CRM's own classes for the same page. The class strings below are
// the ones HOST_CLASSES maps from, so a change of look for staff goes here (or
// in the second argument of `th`), never in the strings: that would change what
// a host sees. Rows and buttons stay a finger tall at every width, because the
// door is worked from a tablet as often as a phone.
const STAFF_CLASSES = {
  '-mx-6': '-mx-4 md:-mx-8',
  'px-6': 'px-4 md:px-8',
  'md:min-h-0': '',
  'md:text-sm': '',
  'md:text-xs': '',
  'text-[11px]': 'text-xs',
  'md:text-[11px]': '',
  'bg-un1t-border/60': 'bg-un1t-control',
  'bg-emerald-500': 'bg-tone-mint-ink',
  'border-emerald-500': 'border-tone-mint-ink',
  'bg-emerald-500/10': 'bg-tone-mint',
  'text-emerald-800': 'text-tone-mint-ink',
  'text-emerald-700': 'text-tone-mint-ink',
  'border-emerald-500/40': 'border-transparent',
  'text-red-700': 'text-tone-rose-ink',
  'text-red-800': 'text-tone-rose-ink',
  'bg-red-500/10': 'bg-tone-rose',
  'border-red-500/40': 'border-tone-rose-ink',
  'text-amber-800': 'text-tone-apricot-ink',
  'bg-amber-500/10': 'bg-tone-apricot',
  'border-amber-500/40': 'border-tone-apricot-ink',
}
const STAFF_LIST = 'border-y border-un1t-border'
const STAFF_CHIP = 'rounded-md px-2 py-0.5 text-xs font-semibold green:rounded-[8px] green:text-[13px]'

// One look per tone: a colour, and an icon beside words that say it too.
const TONE = {
  ok: { box: 'bg-emerald-500/10 border-emerald-500/40 text-emerald-800', Icon: CheckCircle2 },
  warn: { box: 'bg-amber-500/10 border-amber-500/40 text-amber-800', Icon: AlertTriangle },
  bad: { box: 'bg-red-500/10 border-red-500/40 text-red-800', Icon: XCircle },
}
const CHIP = {
  ok: 'bg-emerald-500/10 text-emerald-700',
  bad: 'bg-red-500/10 text-red-700',
  warn: 'bg-amber-500/10 text-amber-800',
  plain: 'bg-un1t-bg text-un1t-subtle',
}
const RESULT_MS = 6000

function nameIn(rows, others, regId, memberId) {
  const reg = rows.find((r) => r.id === regId) || others.find((r) => r.id === regId)
  return reg?.team?.team_members?.find((m) => m.id === memberId)?.name || null
}
const AT = { weekday: 'short', hour: '2-digit', minute: '2-digit' }

// CHECKINPAID.1 — what a person paid (set on the staff roster only): '€25', '€12.50'.
function formatPaid(cents, currency) {
  const n = Number(cents) || 0
  const whole = n % 100 === 0
  return new Intl.NumberFormat('en-IE', {
    style: 'currency', currency: currency || 'EUR',
    minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2,
  }).format(n / 100)
}

const TABS = [
  { key: 'arrive', label: 'To arrive' },
  { key: 'in', label: 'In' },
  { key: 'all', label: 'All' },
]

/**
 * Props: eventId, isRace, registrations; apiBase (default the staff routes,
 * `/api/events/<id>/checkin`; hosts pass `/api/host/events/<id>/checkin`);
 * host (the host portal's theme); others (entries that cannot come in:
 * unpaid or cancelled, shown only to a search); zone (the event studio's
 * zone, for "already checked in at"); readOnly (an admin viewing as the host:
 * the list, and no check-in).
 */
export default function EventCheckinClient({ eventId, isRace, registrations: initial, others: initialOthers = [], apiBase = null, host = false, zone = null, readOnly = false }) {
  const base = apiBase || `/api/events/${eventId}/checkin`
  // `staffCls` stands in for the staff side alone, where the shape differs too.
  const th = (cls, staffCls = null) => {
    if (!host && staffCls != null) return staffCls
    const map = host ? HOST_CLASSES : STAFF_CLASSES
    return cls.split(/\s+/).map((c) => (host ? map[c] || c : map[c] ?? c)).join(' ')
  }
  const viewerZone = useViewerZone()
  const [registrations, setRegistrations] = useState(initial || [])
  const [others, setOthers] = useState(initialOthers || [])
  const [query, setQuery] = useState('')
  const [tab, setTab] = useState('arrive')
  const [busy, setBusy] = useState({})
  const [toast, setToast] = useState(null) // { tone, title, detail, undo }
  const [queue, setQueue] = useState([]) // unsent check-ins: [{ r, m, t }]
  const [refusals, setRefusals] = useState([]) // unsent check-ins the server refused
  const [queueNote, setQueueNote] = useState(null)
  const [stale, setStale] = useState(null) // why the list could not be refreshed: 'network' | 'auth'
  const [noStorage, setNoStorage] = useState(false) // the browser keeps nothing for this page
  const [stuck, setStuck] = useState(() => new Set()) // unsent check-ins the server keeps failing on
  const [nowMs, setNowMs] = useState(0) // the clock the day-old rule is read against
  const [scan, setScan] = useState({ on: false, message: null })
  const toastTimer = useRef(null)
  const rosterRef = useRef(initial || [])
  const othersRef = useRef(initialOthers || [])
  const queueRef = useRef([])
  const inFlight = useRef(new Map()) // memberKey → the checked_in being sent
  const settled = useRef(new Map()) // memberKey → { value, at } this device's last answer
  const replaying = useRef(false)
  const storageRef = useRef(null) // this page's localStorage, or null (doorStorage)
  const unsaved = useRef(false) // the queue is in memory only: the last write did not stick
  const sendingKey = useRef(null) // the queued check-in a replay is sending right now
  const undoAfter = useRef(new Set()) // taken back while it was being sent: undo it once it lands
  const failures = useRef(new Map()) // itemKey → server errors in a row (door-queue.js)
  const pollerRef = useRef(null)
  const videoRef = useRef(null)
  const scanBusy = useRef(false)
  const debounce = useRef(createScanDebounce())
  const onCodeRef = useRef(null)
  const storeKey = queueKey(host ? 'host' : 'staff', eventId)

  useEffect(() => { rosterRef.current = registrations }, [registrations])
  useEffect(() => { othersRef.current = others }, [others])

  const view = useMemo(() => buildCheckinView(registrations, { tab, query }), [registrations, tab, query])
  // Counts and the default open time come from the full roster, not the tab.
  const all = useMemo(() => buildCheckinView(registrations, { tab: 'all' }), [registrations])
  const [open, setOpen] = useState(() => new Set([defaultOpenGroup(buildCheckinView(initial || [], { tab: 'all' }).groups)].filter(Boolean)))
  const queued = useMemo(() => new Set(queue.map(itemKey)), [queue])

  useEffect(() => () => clearTimeout(toastTimer.current), [])

  const showToast = useCallback((next) => {
    clearTimeout(toastTimer.current)
    setToast(next)
    // A refusal stays until the next answer or a tap on it; the rest clear.
    if (next && next.tone !== 'bad') toastTimer.current = setTimeout(() => setToast(null), RESULT_MS)
  }, [])

  function setMembers(regId, fn) {
    setRegistrations((prev) => prev.map((r) => (r.id !== regId ? r : { ...r, team: { ...r.team, team_members: r.team.team_members.map(fn) } })))
  }
  const setChecked = (regId, memberId, checked, at = null) =>
    setMembers(regId, (m) => (m.id === memberId ? { ...m, checked_in: checked, checked_in_at: checked ? (at || m.checked_in_at || null) : null } : m))

  function findRow(regId, memberId) {
    for (const r of rosterRef.current) {
      if (r.id !== regId) continue
      const m = r.team.team_members.find((x) => x.id === memberId)
      if (m) return { reg: r, member: m }
    }
    return null
  }
  const nameOf = (regId, memberId) => nameIn(rosterRef.current, othersRef.current, regId, memberId)
  function partyOf(regId) {
    const reg = rosterRef.current.find((r) => r.id === regId)
    if (!reg) return null
    const n = reg.team.team_members.length
    const wave = [reg.wave_time, reg.wave_label && reg.wave_label !== reg.wave_time ? reg.wave_label : null].filter(Boolean).join(' · ')
    return [n > 1 ? `Party of ${n}` : null, wave || null].filter(Boolean).join(' · ') || null
  }
  const whenText = (at) => (at && zone ? formatRecordTime(at, zone, AT, 'en-IE', viewerZone) : null)

  function persistQueue(next) {
    queueRef.current = next
    setQueue(next)
    const saved = writeQueue(storageRef.current, storeKey, next)
    unsaved.current = !saved && next.length > 0
    return saved
  }
  const settle = (key, value) => settled.current.set(key, { value, at: Date.now() })

  // What a poll that began at `startedAt` must not overwrite.
  function holdFor(startedAt) {
    const hold = new Map()
    for (const [key, s] of settled.current) {
      if (s.at >= startedAt) hold.set(key, s.value)
      else if (Date.now() - s.at > 5 * 60_000) settled.current.delete(key)
    }
    for (const [key, value] of inFlight.current) hold.set(key, value)
    for (const item of queueRef.current) if (!undoAfter.current.has(itemKey(item))) hold.set(itemKey(item), true)
    return hold
  }

  async function send(body) {
    const res = await fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    return { status: res.status, json: await res.json().catch(() => ({})) }
  }
  const sendItem = (item) => send({ team_member_id: item.m, race_registration_id: item.r })

  // The check-in was not taken: no answer at all, or (`server`) an answer that
  // the server could not take it. Keep it on this device and say which.
  function keepUnsent(regId, memberId, name, { server = false } = {}) {
    // Nowhere to keep it: it is not checked in, and the screen says so.
    if (!storageRef.current) {
      settle(memberKey(regId, memberId), false)
      setChecked(regId, memberId, false)
      showToast(doorResult({ network: !server, server, name }))
      return
    }
    const q = enqueue(queueRef.current, { r: regId, m: memberId, t: Date.now() })
    if (q.full) {
      setChecked(regId, memberId, false)
      showToast({ tone: 'bad', title: 'Could not check in', detail: `${server ? 'The server could not take it' : 'No connection'}, and this device already holds ${QUEUE_CAP} unsent check-ins. Send them first.` })
      return
    }
    const saved = persistQueue(q.items)
    setChecked(regId, memberId, true)
    const r = doorResult({ queued: true, server, name })
    showToast({ ...r, detail: saved ? r.detail : `${r.detail} This browser could not save it: keep this page open.`, undo: () => uncheck(regId, { id: memberId, name: name || 'They' }) })
  }

  // The server answered: show it, and make the row say the same.
  function applyAnswer(res, { regId, memberId, name, withUndo = true }) {
    const data = res.json?.data || {}
    const ok = classifyStatus(res.status) === 'ok' && res.json?.success !== false
    const landedReg = data.race_registration_id || regId
    const landedMember = data.team_member_id || memberId
    if (ok) {
      if (landedReg && landedMember) {
        settle(memberKey(landedReg, landedMember), true)
        setChecked(landedReg, landedMember, true, data.checked_in_at || new Date().toISOString())
      }
      const who = data.name || name
      const r = doorResult({ status: res.status, json: res.json, name: who, at: whenText(data.checked_in_at) })
      const detail = r.kind === 'checked_in' ? partyOf(landedReg) : r.detail
      const undo = withUndo && r.kind === 'checked_in' && landedReg && landedMember ? () => uncheck(landedReg, { id: landedMember, name: who || 'They' }) : null
      showToast({ ...r, detail, undo })
      return true
    }
    if (regId && memberId) {
      settle(memberKey(regId, memberId), false)
      setChecked(regId, memberId, false)
    }
    showToast(doorResult({ status: res.status, json: res.json, name }))
    return false
  }

  async function checkIn(regId, member) {
    const key = memberKey(regId, member.id)
    if (readOnly || inFlight.current.has(key)) return
    inFlight.current.set(key, true)
    setBusy((b) => ({ ...b, [member.id]: true }))
    setChecked(regId, member.id, true)
    let res = null
    try { res = await send({ team_member_id: member.id, race_registration_id: regId }) } catch { res = null }
    inFlight.current.delete(key)
    setBusy((b) => ({ ...b, [member.id]: false }))
    if (!res || classifyStatus(res.status) === 'retry') return keepUnsent(regId, member.id, member.name, { server: !!res })
    if (applyAnswer(res, { regId, memberId: member.id, name: member.name }) && query) setQuery('') // ready for the next name at the door
  }

  async function deleteCheckin(regId, memberId) {
    try {
      const res = await fetch(`${base}?team_member_id=${encodeURIComponent(memberId)}&race_registration_id=${encodeURIComponent(regId)}`, { method: 'DELETE' })
      const json = await res.json().catch(() => ({}))
      return res.ok && json.success !== false
    } catch {
      return false
    }
  }

  async function uncheck(regId, member) {
    const key = memberKey(regId, member.id)
    if (readOnly || inFlight.current.has(key)) return
    if (queueRef.current.some((i) => itemKey(i) === key)) {
      if (sendingKey.current === key) {
        // A replay is sending it this moment. The undo wins: the row reads
        // "not in" now, and flush() undoes it on the server once it has landed.
        undoAfter.current.add(key)
        inFlight.current.set(key, false)
      } else {
        // Never sent: taking it back is taking it off this device.
        failures.current.delete(key)
        persistQueue(dequeue(queueRef.current, key))
      }
      setChecked(regId, member.id, false)
      showToast({ tone: 'warn', title: `${member.name} marked not in`, detail: null })
      return
    }
    const before = findRow(regId, member.id)?.member?.checked_in_at || null
    inFlight.current.set(key, false)
    setBusy((b) => ({ ...b, [member.id]: true }))
    setChecked(regId, member.id, false)
    const ok = await deleteCheckin(regId, member.id)
    inFlight.current.delete(key)
    setBusy((b) => ({ ...b, [member.id]: false }))
    if (ok) {
      settle(key, false)
      showToast({ tone: 'warn', title: `${member.name} marked not in`, detail: null, undo: () => checkIn(regId, member) })
    } else {
      settle(key, true)
      setChecked(regId, member.id, true, before)
      showToast({ tone: 'bad', title: 'Could not undo', detail: `${member.name} is still checked in. Check the connection and try again.` })
    }
  }

  async function checkInAll(reg) {
    if (readOnly) return
    const before = new Map(reg.team.team_members.map((m) => [m.id, m]))
    const keys = reg.team.team_members.map((m) => memberKey(reg.id, m.id))
    for (const k of keys) inFlight.current.set(k, true)
    setMembers(reg.id, (m) => ({ ...m, checked_in: true }))
    let ok = false
    try {
      const res = await fetch(`${base}/all`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ race_registration_id: reg.id }),
      })
      const json = await res.json().catch(() => ({}))
      ok = res.ok && json.success !== false
    } catch { ok = false }
    for (const k of keys) { inFlight.current.delete(k); if (ok) settle(k, true) }
    if (ok) {
      const label = isRace && reg.team.team_members.length > 1 ? reg.team.name : `${reg.team.team_members.length} people`
      showToast({ tone: 'ok', title: `${label} checked in`, detail: null })
      if (query) setQuery('')
    } else {
      setMembers(reg.id, (m) => {
        const was = before.get(m.id)
        if (!was) return m
        settle(memberKey(reg.id, m.id), !!was.checked_in)
        return { ...m, checked_in: was.checked_in, checked_in_at: was.checked_in_at ?? null }
      })
      showToast({ tone: 'bad', title: 'Could not check them in', detail: 'Check the connection and try again.' })
    }
  }

  // Send what this device is holding, oldest first. Check-ins older than a day,
  // and ones the server keeps failing on, wait for a person (`items` is then
  // the ones they chose, and `force` sends them whatever their history).
  async function flush(items = null, { force = false } = {}) {
    if (replaying.current || readOnly) return
    const list = items || splitQueue(queueRef.current, Date.now()).fresh
    if (!list.length) return
    replaying.current = true
    try {
      const out = await replayQueue(list, async (item) => {
        const key = itemKey(item)
        // Taken back since this pass began: it is not sent.
        if (!queueRef.current.some((i) => itemKey(i) === key)) return { skip: true }
        sendingKey.current = key
        try { return await sendItem(item) } finally { sendingKey.current = null }
      }, { failures: failures.current, force })
      let next = queueRef.current
      let sentCount = 0
      for (const { item, json } of out.sent) {
        const key = itemKey(item)
        next = dequeue(next, key)
        if (undoAfter.current.has(key)) continue // undone below
        sentCount += 1
        settle(key, true)
        setChecked(item.r, item.m, true, json?.data?.checked_in_at || new Date(item.t).toISOString())
      }
      const refused = []
      for (const { item, status, json } of out.refused) {
        const key = itemKey(item)
        next = dequeue(next, key)
        settle(key, false)
        const name = nameOf(item.r, item.m)
        setChecked(item.r, item.m, false)
        if (undoAfter.current.delete(key)) { inFlight.current.delete(key); continue } // already taken back: nothing to tell
        const r = doorResult({ status, json, name })
        refused.push({ key, name: name || 'Someone no longer on this list', reason: r.detail || r.title })
      }
      // Taken back while its send was out, and the send got no answer: it
      // leaves the device, and the next refresh shows what the server holds.
      for (const item of out.remaining) {
        const key = itemKey(item)
        if (!undoAfter.current.delete(key)) continue
        next = dequeue(next, key)
        failures.current.delete(key)
        inFlight.current.delete(key)
        settle(key, false)
      }
      if (next !== queueRef.current) persistQueue(next)
      // Taken back while its send was out, and the send landed: undo it there too.
      for (const { item } of out.sent) {
        const key = itemKey(item)
        if (!undoAfter.current.delete(key)) continue
        const undone = await deleteCheckin(item.r, item.m)
        inFlight.current.delete(key)
        settle(key, !undone)
        setChecked(item.r, item.m, !undone)
        if (!undone) showToast({ tone: 'bad', title: 'Could not undo', detail: `${nameOf(item.r, item.m) || 'They'} is still checked in. Check the connection and try again.` })
      }
      setStuck(new Set(queueRef.current.filter((i) => isStuck(failures.current, i)).map(itemKey)))
      if (sentCount) showToast({ tone: 'ok', title: sentCount === 1 ? '1 saved check-in sent' : `${sentCount} saved check-ins sent`, detail: null })
      if (refused.length) setRefusals((prev) => [...prev.filter((p) => !refused.some((x) => x.key === p.key)), ...refused])
      setQueueNote({
        auth: 'You are signed out. Sign in again, then send them.',
        server: 'Could not send: server error. Will keep trying.',
        network: 'Could not send: no connection. Will keep trying.',
      }[out.stopped || (force && out.remaining.length ? 'server' : '')] || null)
    } finally {
      replaying.current = false
    }
  }
  const flushRef = useRef(flush)
  const holdRef = useRef(holdFor)
  useEffect(() => { flushRef.current = flush; holdRef.current = holdFor })

  // The stored queue (after hydration: the server never sees localStorage),
  // then the refresh loop, the connection coming back and the tab's visibility.
  useEffect(() => {
    storageRef.current = doorStorage(window)
    setNoStorage(!storageRef.current)
    const stored = readQueue(storageRef.current, storeKey)
    if (stored.length) {
      queueRef.current = stored
      setQueue(stored)
      setNowMs(Date.now())
      const held = new Set(stored.map(itemKey))
      setRegistrations((prev) => prev.map((r) => ({ ...r, team: { ...r.team, team_members: r.team.team_members.map((m) => (held.has(memberKey(r.id, m.id)) ? { ...m, checked_in: true } : m)) } })))
    }
    const poller = createPoller({
      visible: () => document.visibilityState !== 'hidden',
      load: async () => {
        await flushRef.current()
        const res = await fetch(base, { method: 'GET', headers: { Accept: 'application/json' } })
        const json = await res.json().catch(() => null)
        if (!res.ok || !json?.success || !Array.isArray(json.data?.registrations)) throw Object.assign(new Error('list'), { signedOut: res.status === 401 })
        return json.data
      },
      onData: (data, { startedAt }) => {
        setStale(null)
        setNowMs(Date.now())
        setRegistrations((prev) => mergeRoster(prev, data.registrations, holdRef.current(startedAt)))
        if (Array.isArray(data.others)) setOthers(data.others)
      },
      onError: (err) => { setStale(err?.signedOut ? 'auth' : 'network'); setNowMs(Date.now()) },
    })
    pollerRef.current = poller
    poller.start()
    const onVisible = () => {
      if (document.visibilityState === 'hidden') setScan((s) => (s.on ? { on: false, message: null } : s))
      else poller.kick()
    }
    const onOnline = () => poller.kick()
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', onOnline)
    if (stored.length) poller.kick()
    return () => {
      poller.stop()
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', onOnline)
    }
  }, [base, storeKey])

  // Scan mode: the camera runs only while it is on; turning it off, hiding
  // the tab and leaving the page all stop the stream (the effect's cleanup).
  useEffect(() => {
    if (!scan.on) return undefined
    let stop = null
    let cancelled = false
    ;(async () => {
      const started = await startScanner({ video: videoRef.current, win: window, onCode: (text) => onCodeRef.current?.(text) })
      if (cancelled) { if (started.ok) started.stop(); return }
      if (!started.ok) { setScan({ on: false, message: SCANNER_MESSAGE[started.reason] || SCANNER_MESSAGE.camera_failed }); return }
      stop = started.stop
    })()
    return () => { cancelled = true; if (stop) stop() }
  }, [scan.on])

  // The door page's own camera policy only arrives with a full page load: a
  // page reached by an in-app link is reloaded once, and scanning resumes.
  // Never while a reload would lose a check-in: one on its way to the server,
  // or one held in memory that the browser would not save.
  const reloadKey = `door-scan-reload:${eventId}`
  function toggleScan() {
    showToast(null)
    if (!scan.on && cameraBlockedByPolicy(document)) {
      let tried = false
      try { tried = window.sessionStorage.getItem(reloadKey) === '1' } catch { tried = true }
      if (!tried && (inFlight.current.size > 0 || replaying.current || scanBusy.current || unsaved.current)) {
        setScan({ on: false, message: SCANNER_MESSAGE.reload_later })
        return
      }
      if (!tried) {
        try { window.sessionStorage.setItem(reloadKey, '1') } catch { /* no storage: fall through to the message */ }
        reloadPage(window)
        return
      }
      setScan({ on: false, message: SCANNER_MESSAGE.denied })
      return
    }
    setScan((sc) => ({ on: !sc.on, message: null }))
  }
  useEffect(() => {
    let resume = false
    try {
      resume = window.sessionStorage.getItem(reloadKey) === '1'
      if (resume) window.sessionStorage.removeItem(reloadKey)
    } catch { resume = false }
    if (resume && !readOnly) setScan(cameraBlockedByPolicy(document) ? { on: false, message: SCANNER_MESSAGE.denied } : { on: true, message: null })
  }, [reloadKey, readOnly])

  async function handleScan(text) {
    // Every sighting is noted, even one that is not acted on: a ticket held in
    // view while its request is out is still the same scan when it lands.
    const fresh = debounce.current(text, Date.now())
    if (readOnly || scanBusy.current || !fresh) return
    // Untrusted text. The server decides; this only keeps an over-long read off the wire.
    if (typeof text !== 'string' || text.length > DOOR_CODE_MAX) { showToast(doorResult({ status: 404, json: { code: 'not_a_ticket' } })); return }
    const parsed = parseDoorCode(text)
    const named = parsed ? peekDoorCode(parsed.token) : null
    const key = named ? memberKey(named.registrationId, named.memberId) : null
    scanBusy.current = true
    if (key) inFlight.current.set(key, true)
    let res = null
    try { res = await send({ code: text }) } catch { res = null }
    if (key) inFlight.current.delete(key)
    scanBusy.current = false
    if (res && classifyStatus(res.status) !== 'retry') {
      applyAnswer(res, { regId: named?.registrationId || null, memberId: named?.memberId || null, name: named ? nameOf(named.registrationId, named.memberId) : null })
      return
    }
    const server = !!res
    if (!storageRef.current) { showToast(doorResult({ network: !server, server })); return }
    // Not taken. Only a person already on this device's list can be held.
    if (!named || named.eventId !== eventId || (parsed.eventId && parsed.eventId !== eventId)) { showToast(doorResult({ status: 404, json: { code: 'not_a_ticket' } })); return }
    const row = findRow(named.registrationId, named.memberId)
    if (!row) { showToast({ tone: 'bad', title: 'Could not check in', detail: `${server ? 'The server could not take it' : 'No connection'}, and this ticket is not on the list this device has. Try again shortly.` }); return }
    if (row.member.checked_in) { showToast(doorResult({ status: 200, json: { success: true, data: { already_checked_in: true, name: row.member.name } }, at: whenText(row.member.checked_in_at) })); return }
    keepUnsent(named.registrationId, named.memberId, row.member.name, { server })
  }
  useEffect(() => { onCodeRef.current = handleScan })

  function toggleGroup(key) {
    setOpen((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const split = splitQueue(queue, nowMs)
  const parked = split.fresh.filter((i) => stuck.has(itemKey(i)))
  const sendable = split.fresh.length - parked.length
  const discard = (item) => {
    const key = itemKey(item)
    failures.current.delete(key)
    persistQueue(dequeue(queueRef.current, key))
    setStuck((prev) => { const next = new Set(prev); next.delete(key); return next })
    settle(key, false)
    setChecked(item.r, item.m, false)
  }
  // Unsent check-ins that wait for a person: each with Send and Discard.
  const heldPanel = (items, title) => (
    <div className={th("mb-3 p-3 rounded-lg border border-amber-500/40 bg-amber-500/10 text-amber-800 text-sm", 'mb-4 rounded-lg bg-tone-apricot p-3 text-sm text-tone-apricot-ink')}>
      <p className="font-medium">{title}</p>
      <ul className="mt-2 space-y-2">
        {items.map((item) => (
          <li key={itemKey(item)} className="flex flex-wrap items-center justify-between gap-2">
            <span>{nameIn(registrations, others, item.r, item.m) || 'Someone no longer on this list'}</span>
            <span className="inline-flex gap-2">
              <button type="button" onClick={() => flush([item], { force: true })} className={th("min-h-[44px] md:min-h-0 px-3 md:py-1 rounded-md border border-amber-500/40 font-medium")}>Send</button>
              <button type="button" onClick={() => discard(item)} className={th("min-h-[44px] md:min-h-0 px-3 md:py-1 rounded-md border border-amber-500/40")}>Discard</button>
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
  const otherMatches = query.trim()
    ? others.flatMap((r) => r.team.team_members.filter((m) => matchesAttendeeQuery([r.team.name, m.name, m.email], query)).map((m) => ({ reg: r, member: m })))
    : []
  const pct = all.expected ? Math.round((all.present / all.expected) * 100) : 0
  const searching = query.trim().length > 0
  const countFor = Object.fromEntries(all.groups.map((g) => [g.key, g]))
  const tabCount = { arrive: all.toArrive, in: all.present, all: all.expected }
  const tone = toast ? (TONE[toast.tone] || TONE.ok) : null

  return (
    <div className="pb-24 md:pb-0">
      <div className={th("sticky top-0 z-10 -mx-6 px-6 pt-2 pb-3 mb-3 bg-un1t-bg/95 backdrop-blur border-b border-un1t-border")}>
        <div className={th("flex items-center justify-between gap-3 text-sm")}>
          <span className={th("font-medium text-un1t-text text-base md:text-sm", 'text-lg font-semibold text-un1t-text tabular-nums')} role="status" aria-live="polite">{all.present} of {all.expected} in</span>
        </div>
        <div className={th("h-1.5 rounded-full bg-un1t-border/60 overflow-hidden mt-2", 'mt-2 h-2 overflow-hidden rounded-full bg-un1t-control')} role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Checked in">
          <div className={th("h-full bg-emerald-500 transition-all")} style={{ width: `${pct}%` }} />
        </div>
        {(queue.length > 0 || stale) && (
          <div className={th("mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-800", 'mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-tone-apricot px-3 py-2 text-sm font-medium text-tone-apricot-ink')} role="status" aria-live="polite">
            <span className="inline-flex items-center gap-1.5">
              <Clock size={13} aria-hidden="true" />
              {[
                queue.length > 0 ? `${queue.length} ${queue.length === 1 ? 'check-in' : 'check-ins'} waiting to send` : null,
                queue.length > 0 ? queueNote : null,
                stale === 'auth' && !(queue.length > 0 && queueNote) ? 'You are signed out. Sign in again to refresh this list.' : null,
                stale === 'network' && queue.length === 0 ? 'No connection: this list may be out of date' : null,
              ].filter(Boolean).join(' · ')}
            </span>
            {sendable > 0 && (
              <button type="button" onClick={() => flush()} className={th("min-h-[44px] md:min-h-0 px-3 md:py-1 rounded-md border border-amber-500/40 font-medium")}>
                Send now
              </button>
            )}
          </div>
        )}
        <div className={th("relative mt-3")}>
          <Search size={14} className={th("absolute left-3 top-1/2 -translate-y-1/2 text-un1t-subtle")} aria-hidden="true" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={isRace ? 'Search name, email or team' : 'Search name or email'}
            aria-label="Search attendees"
            className={th("w-full pl-9 pr-10 py-3 md:py-2 bg-un1t-surface border border-un1t-border rounded-md text-base md:text-sm text-un1t-text", `${INPUT} min-h-[48px] w-full pl-9 pr-11 text-base`)}
          />
          {searching && (
            <button type="button" onClick={() => setQuery('')} aria-label="Clear search" className={th("absolute right-0 top-1/2 -translate-y-1/2 w-11 h-11 md:w-8 md:h-8 inline-flex items-center justify-center text-un1t-subtle hover:text-un1t-text")}>
              <X size={14} />
            </button>
          )}
        </div>
        <div className={th("grid grid-cols-3 gap-1 mt-2")} role="tablist">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={tab === t.key}
              onClick={() => setTab(t.key)}
              className={th(`min-h-[44px] md:min-h-0 py-1.5 rounded-md text-sm md:text-xs border ${tab === t.key ? 'bg-un1t-surface border-un1t-muted text-un1t-text font-medium' : 'border-un1t-border text-un1t-subtle hover:text-un1t-text'}`, `min-h-[44px] rounded-lg border px-2 text-sm font-semibold tabular-nums ${tab === t.key ? 'border-un1t-accent bg-un1t-accent text-white green:bg-un1t-selected green:text-un1t-text' : 'border-un1t-border bg-un1t-bg text-un1t-subtle hover:border-un1t-muted hover:text-un1t-text'}`)}
            >
              {t.label} {tabCount[t.key]}
            </button>
          ))}
        </div>
      </div>

      {/* Outside the sticky bar: its backdrop blur would trap a fixed child. */}
      {!readOnly && (
        <button
          type="button"
          onClick={toggleScan}
          aria-expanded={scan.on}
          className={th("fixed bottom-[calc(1rem+var(--phone-bar,0px))] right-4 z-30 min-h-[56px] px-5 rounded-full shadow-lg md:static md:mb-3 md:min-h-0 md:px-3 md:py-2 md:rounded-md md:shadow-none inline-flex items-center gap-2 text-base md:text-sm font-medium bg-un1t-text text-un1t-bg", buttonClasses({ size: 'lg', className: 'fixed bottom-[calc(1rem+var(--phone-bar,0px))] right-4 z-30 !min-h-[56px] !rounded-full !px-6 !text-base shadow-lg md:static md:mb-4 md:!rounded-lg md:shadow-none' }))}
        >
          <QrCode size={18} aria-hidden="true" /> {scan.on ? 'Stop scanning' : 'Scan ticket'}
        </button>
      )}

      {readOnly && <p className={th("text-sm text-un1t-subtle mb-3")}>You are viewing as this host: the list is shown, and check-in is switched off.</p>}

      {scan.on && (
        <div className={th("mb-3 rounded-lg overflow-hidden border border-un1t-border bg-un1t-surface", 'mb-4 overflow-hidden rounded-xl bg-un1t-surface')}>
          <video ref={videoRef} playsInline muted autoPlay aria-label="Camera: point it at the ticket QR" className="w-full max-h-[50vh] bg-black object-cover" />
          <p className={th("px-3 py-2 text-xs text-un1t-subtle", 'px-3 py-2 text-sm text-un1t-subtle')}>Point the camera at the QR on the ticket.</p>
        </div>
      )}
      {scan.message && <p role="alert" className={th("text-sm text-amber-800 mb-3", 'mb-4 rounded-lg bg-tone-apricot p-3 text-sm text-tone-apricot-ink')}>{scan.message}</p>}

      {noStorage && !readOnly && (
        <p className={th("text-sm text-amber-800 mb-3", 'mb-4 rounded-lg bg-tone-apricot p-3 text-sm text-tone-apricot-ink')}>This browser will not keep anything for this page, so a check-in made with no connection cannot be saved for later. It will say it failed: tap it again when the signal is back.</p>
      )}

      {split.stale.length > 0 && heldPanel(split.stale, `${split.stale.length} ${split.stale.length === 1 ? 'check-in' : 'check-ins'} from more than a day ago ${split.stale.length === 1 ? 'was' : 'were'} never sent`)}
      {parked.length > 0 && heldPanel(parked, `${parked.length} ${parked.length === 1 ? 'check-in' : 'check-ins'} could not be sent: the server would not take ${parked.length === 1 ? 'it' : 'them'}`)}

      {refusals.length > 0 && (
        <div role="alert" className={th("mb-3 p-3 rounded-lg border border-red-500/40 bg-red-500/10 text-red-800 text-sm", 'mb-4 rounded-lg bg-tone-rose p-3 text-sm text-tone-rose-ink')}>
          <p className="font-medium">
            {refusals.length === 1 ? 'A saved check-in was not accepted' : `${refusals.length} saved check-ins were not accepted`}
          </p>
          <ul className="mt-1 space-y-1">
            {refusals.map((r) => <li key={r.key}>{r.name}: {r.reason}</li>)}
          </ul>
          <button type="button" onClick={() => setRefusals([])} className={th("mt-2 min-h-[44px] md:min-h-0 px-3 md:py-1 rounded-md border border-red-500/40 font-medium")}>OK</button>
        </div>
      )}

      {view.groups.every((g) => g.entries.length === 0) && !view.grouped ? (
        <p className={th("text-sm text-un1t-subtle py-10 text-center")}>
          {searching ? 'No matching attendees.' : tab === 'arrive' ? (!host && all.expected === 0 ? 'Nobody is booked in yet.' : 'Everyone is in.') : tab === 'in' ? 'Nobody is checked in yet.' : 'Nobody is booked.'}
        </p>
      ) : (
        <div className={th("border border-un1t-border rounded-lg overflow-hidden bg-un1t-surface", STAFF_LIST)}>
          {(view.grouped ? all.groups : view.groups).map((g) => {
            const shown = view.groups.find((v) => v.key === g.key)
            const entries = shown?.entries || []
            if (view.grouped && searching && entries.length === 0) return null
            const c = countFor[g.key] || g
            const isOpen = !view.grouped || searching || open.has(g.key)
            const done = c.expected > 0 && c.present === c.expected
            return (
              <section key={g.key} aria-label={view.grouped ? [g.time, g.label].filter(Boolean).join(' · ') || 'No time' : 'Attendees'}>
                {view.grouped && (
                  <button
                    type="button"
                    onClick={() => toggleGroup(g.key)}
                    aria-expanded={isOpen}
                    className={th("w-full min-h-[48px] md:min-h-0 flex items-center justify-between gap-2 px-3 py-2.5 bg-un1t-bg border-b border-un1t-border text-left text-sm", 'flex min-h-[48px] w-full items-center justify-between gap-2 border-b border-un1t-border bg-un1t-surface px-3 py-2 text-left text-base')}
                  >
                    <span className={th(`inline-flex items-center gap-1.5 min-w-0 truncate ${isOpen ? 'font-medium text-un1t-text' : 'text-un1t-subtle'}`)}>
                      {isOpen ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
                      {[g.time, g.label && g.label !== g.time ? g.label : null].filter(Boolean).join(' · ') || 'No time'}
                    </span>
                    <span className={th(`shrink-0 text-xs ${done ? 'text-emerald-700 font-medium' : 'text-un1t-subtle'}`, `shrink-0 text-sm tabular-nums ${done ? 'font-semibold text-tone-mint-ink' : 'text-un1t-subtle'}`)}>
                      {done ? `All ${c.expected} in` : `${c.present} of ${c.expected} in`}
                    </span>
                  </button>
                )}
                {isOpen && entries.length === 0 && view.grouped && (
                  <p className={th("px-3 py-3 text-xs text-un1t-subtle border-b border-un1t-border", 'border-b border-un1t-border px-3 py-3 text-sm text-un1t-subtle')}>
                    {tab === 'arrive' ? 'Everyone in this time is in.' : tab === 'in' ? 'Nobody in this time is checked in yet.' : 'Nobody is booked in this time.'}
                  </p>
                )}
                {isOpen && entries.map(({ reg, members }) => {
                  const everyone = reg.team.team_members
                  const together = everyone.length > 1
                  const allIn = everyone.every((m) => m.checked_in)
                  const lead = everyone[0]?.name
                  return (
                    <div key={reg.id} className={th(`border-b border-un1t-border last:border-b-0 ${together ? 'border-l-[3px] border-l-un1t-muted' : ''}`)}>
                      {together && (
                        <div className={th("flex items-center justify-between gap-2 px-3 pt-2")}>
                          <span className={th("text-xs font-medium text-un1t-text truncate", 'truncate text-sm font-semibold text-un1t-subtle')}>
                            {isRace ? reg.team.name : `Booked together · ${everyone.length}`}
                          </span>
                          {!allIn && !readOnly && (
                            <button
                              type="button"
                              onClick={() => checkInAll(reg)}
                              className={th("shrink-0 min-h-[44px] md:min-h-0 text-xs md:text-[11px] px-3 md:px-2.5 py-1 rounded-md border border-un1t-border text-un1t-subtle hover:text-un1t-text", buttonClasses({ variant: 'secondary', size: 'sm', className: 'min-h-[44px] shrink-0' }))}
                            >
                              {everyone.length === 2 ? 'Check in both' : 'Check in all'}
                            </button>
                          )}
                        </div>
                      )}
                      {members.map((m) => {
                        const waiting = queued.has(memberKey(reg.id, m.id)) && !!m.checked_in
                        const at = m.checked_in && !waiting ? whenText(m.checked_in_at) : null
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => (m.checked_in ? uncheck(reg.id, m) : checkIn(reg.id, m))}
                            disabled={readOnly || !!busy[m.id]}
                            aria-pressed={!!m.checked_in}
                            className={th(`w-full min-h-[56px] md:min-h-0 flex items-center justify-between gap-3 px-3 py-3 md:py-2.5 text-left text-base md:text-sm disabled:opacity-60 ${
                              waiting ? 'bg-amber-500/10 text-amber-800' : m.checked_in ? 'bg-emerald-500/10 text-emerald-800' : 'text-un1t-text hover:bg-un1t-bg'
                            }`)}
                          >
                            <span className={th("min-w-0 truncate")}>
                              {m.name}
                              {together && !isRace && m.name !== lead && lead ? <span className={th("text-xs text-un1t-subtle")}> · with {lead.split(/\s+/)[0]}</span> : null}
                              {m.emailMatch && m.email ? <span className={th("block text-xs text-un1t-subtle truncate")}>{m.email}</span> : null}
                              {waiting ? <span className={th("block text-xs text-amber-800")}>Checked in — waiting to send</span> : null}
                              {at ? <span className={th("block text-xs text-emerald-700")}>In · {at}</span> : null}
                            </span>
                            {m.pay && PAY_LABEL[m.pay] ? (
                              <span className={th(`ml-auto shrink-0 text-[11px] px-2 py-0.5 rounded-full ${CHIP[PAY_TONE[m.pay]] || CHIP.plain}`, `ml-auto shrink-0 ${STAFF_CHIP} ${th(CHIP[PAY_TONE[m.pay]] || CHIP.plain)}`)}>{PAY_LABEL[m.pay]}</span>
                            ) : null}
                            {m.paid_cents > 0 ? (
                              <span className={th(`${m.pay && PAY_LABEL[m.pay] ? '' : 'ml-auto '}shrink-0 text-xs tabular-nums text-un1t-subtle`)} aria-label={`Paid ${formatPaid(m.paid_cents, m.paid_currency)}${m.paid_for > 1 ? ` for ${m.paid_for}` : ''}`}>
                                {formatPaid(m.paid_cents, m.paid_currency)}{m.paid_for > 1 ? ` for ${m.paid_for}` : ''}
                              </span>
                            ) : null}
                            <span
                              className={th(`shrink-0 inline-flex items-center justify-center w-7 h-7 md:w-6 md:h-6 rounded-full border ${
                                waiting ? 'border-amber-500/40 text-amber-800' : m.checked_in ? 'bg-emerald-500 border-emerald-500 text-white' : 'border-un1t-muted'
                              }`)}
                              aria-hidden="true"
                            >
                              {waiting ? <Clock size={14} /> : m.checked_in ? <Check size={14} /> : null}
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  )
                })}
              </section>
            )
          })}
          {view.grouped && searching && view.groups.every((g) => g.entries.length === 0) && (
            <p className={th("text-sm text-un1t-subtle py-10 text-center")}>No matching attendees.</p>
          )}
        </div>
      )}

      {otherMatches.length > 0 && (
        <section aria-label="Not on the door list" className={th("mt-4 border border-un1t-border rounded-lg overflow-hidden bg-un1t-surface", `mt-6 ${STAFF_LIST}`)}>
          <h2 className={th("px-3 py-2 text-xs font-medium text-un1t-subtle bg-un1t-bg border-b border-un1t-border", 'border-b border-un1t-border bg-un1t-surface px-3 py-2 text-base font-semibold text-un1t-text')}>Not on the door list</h2>
          {otherMatches.map(({ reg, member }) => (
            <div key={`${reg.id}:${member.id}`} className={th("min-h-[56px] md:min-h-0 flex items-center justify-between gap-3 px-3 py-3 md:py-2.5 text-base md:text-sm text-un1t-text border-b border-un1t-border last:border-b-0")}>
              <span className={th("min-w-0 truncate")}>
                {member.name}
                {member.email ? <span className={th("block text-xs text-un1t-subtle truncate")}>{member.email}</span> : null}
              </span>
              <span className={th(`shrink-0 text-[11px] px-2 py-0.5 rounded-full ${CHIP.bad}`, `shrink-0 ${STAFF_CHIP} ${th(CHIP.bad)}`)}>
                {reg.status === 'pending_payment' ? PAY_LABEL.pending : reg.refunded ? 'Cancelled · refunded' : PAY_LABEL.cancelled}
              </span>
            </div>
          ))}
        </section>
      )}

      {/* One live region for every answer: words, an icon and a colour. */}
      <div role="status" aria-live="polite" aria-atomic="true" className="sticky bottom-20 md:bottom-4 z-20 mt-4 mx-auto max-w-md">
        {toast && (
          <div className={th(`flex items-start gap-3 px-4 py-3 rounded-lg border shadow-lg bg-un1t-surface`, 'flex items-start gap-3 rounded-xl border border-un1t-border bg-un1t-bg px-4 py-3 shadow-lg')}>
            <span className={th(`shrink-0 inline-flex items-center justify-center w-10 h-10 rounded-full border ${tone.box}`)} aria-hidden="true">
              <tone.Icon size={22} />
            </span>
            <span className="min-w-0 flex-1">
              <span className={th("block text-lg font-semibold leading-snug text-un1t-text")}>{toast.title}</span>
              {toast.detail ? <span className={th("block text-sm text-un1t-subtle")}>{toast.detail}</span> : null}
            </span>
            {toast.undo && (
              <button
                type="button"
                onClick={() => { const u = toast.undo; showToast(null); u() }}
                className={th("shrink-0 min-h-[44px] px-2 font-medium underline underline-offset-2 text-un1t-text")}
              >
                Undo
              </button>
            )}
            {!toast.undo && (
              <button type="button" onClick={() => showToast(null)} aria-label="Dismiss" className={th("shrink-0 w-11 h-11 inline-flex items-center justify-center text-un1t-subtle hover:text-un1t-text")}>
                <X size={16} />
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

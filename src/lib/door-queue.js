// DOORMODE.1 — the door's unsent check-ins. Venues have bad signal: a check-in
// whose request never reached the server is kept here and sent again when the
// connection returns. Pure (storage and the sender are handed in).
//
// What is stored, per event, in localStorage: [{ r, m, t }] — the registration
// id, the team member id and when it was tapped. Nothing else: no name, email,
// phone or ticket code (`cleanItem` drops every other field).
//
// Rules:
//   - only a request that did not get an answer is queued (a thrown fetch, a
//     5xx, 408 or 429); a 4xx is the server's refusal and is never queued
//   - replay is in the order tapped, one at a time, and stops at the first
//     one that still cannot be sent, so the order holds
//   - a replay the server refuses leaves the queue and is handed back to the
//     caller to show; it is never dropped silently
//   - a replay stops for 'network' (the request got no answer) or 'server'
//     (it answered 5xx, 408 or 429): the screen says which
//   - one item the server keeps failing on must not hold the rest back for
//     ever: after MAX_SERVER_FAILURES server errors in a row it is passed
//     over, the items behind it are sent, and it stays in the queue for a
//     person to send or discard (`failures`, kept in memory by the caller)
//   - a 401 stops the replay and keeps everything (sign in again, then send)
//   - a browser that will not give this page storage has no queue at all
//     (doorStorage answers null): a check-in with no answer then fails aloud
//   - an item older than QUEUE_STALE_MS is not sent on its own: a person
//     decides (send or discard)
//   - at most QUEUE_CAP items; a full queue refuses the next one

export const QUEUE_CAP = 200
export const QUEUE_STALE_MS = 24 * 60 * 60 * 1000
export const MAX_SERVER_FAILURES = 3

/**
 * This page's localStorage, or null. Reading the property itself throws where
 * site data is blocked, so every door read of it comes through here.
 */
export function doorStorage(win) {
  try {
    const storage = win?.localStorage
    return storage && typeof storage.getItem === 'function' && typeof storage.setItem === 'function' ? storage : null
  } catch {
    return null
  }
}

export const queueKey = (scope, eventId) => `door-queue:v1:${scope}:${eventId}`
export const itemKey = (item) => `${item.r}:${item.m}`

function cleanItem(item) {
  if (!item || typeof item.r !== 'string' || typeof item.m !== 'string' || !item.r || !item.m) return null
  const t = Number(item.t)
  if (!Number.isFinite(t)) return null
  return { r: item.r, m: item.m, t }
}

/** The stored queue, oldest first; [] for nothing, unreadable storage or bad JSON. */
export function readQueue(storage, key) {
  try {
    const parsed = JSON.parse(storage?.getItem(key) || '[]')
    if (!Array.isArray(parsed)) return []
    return parsed.map(cleanItem).filter(Boolean).slice(0, QUEUE_CAP)
  } catch {
    return []
  }
}

/** @returns {boolean} false when the browser would not keep it (private mode, full storage) */
export function writeQueue(storage, key, items) {
  try {
    const clean = (items || []).map(cleanItem).filter(Boolean)
    if (!storage) return false
    if (clean.length === 0) storage.removeItem(key)
    else storage.setItem(key, JSON.stringify(clean))
    return true
  } catch {
    return false
  }
}

/** @returns {{ items: Array, added: boolean, full: boolean }} */
export function enqueue(items, item, nowMs = Date.now()) {
  const list = Array.isArray(items) ? items : []
  const clean = cleanItem({ ...item, t: item?.t ?? nowMs })
  if (!clean) return { items: list, added: false, full: false }
  if (list.some((i) => itemKey(i) === itemKey(clean))) return { items: list, added: false, full: false }
  if (list.length >= QUEUE_CAP) return { items: list, added: false, full: true }
  return { items: [...list, clean], added: true, full: false }
}

export function dequeue(items, key) {
  return (items || []).filter((i) => itemKey(i) !== key)
}

/** fresh: sent automatically. stale: older than a day, for a person to decide. */
export function splitQueue(items, nowMs = Date.now()) {
  const fresh = []
  const stale = []
  for (const i of items || []) (nowMs - i.t > QUEUE_STALE_MS ? stale : fresh).push(i)
  return { fresh, stale }
}

/** How a response status is treated: 'ok' | 'refused' | 'retry' | 'auth'. */
export function classifyStatus(status) {
  if (status >= 200 && status < 300) return 'ok'
  if (status === 401) return 'auth'
  if (status === 408 || status === 429 || status >= 500) return 'retry'
  return 'refused'
}

/** Has the server failed on this item too often to try it again on its own? */
export const isStuck = (failures, item) => (failures?.get(itemKey(item)) || 0) >= MAX_SERVER_FAILURES

/**
 * Send `items` in order. `send(item)` resolves { status, json }, or
 * { skip: true } for an item that is no longer wanted (taken back while the
 * pass was running), or throws when the request got no answer.
 * `failures` (itemKey → server errors in a row) is the caller's, and is
 * updated here; `force` sends items that are stuck (a person pressed Send).
 * @returns {Promise<{ sent: Array<{ item, json }>, refused: Array<{ item, status, json }>, remaining: Array, stopped: null|'network'|'server'|'auth' }>}
 */
export async function replayQueue(items, send, { failures = new Map(), force = false } = {}) {
  const sent = []
  const refused = []
  const remaining = []
  const list = [...(items || [])]
  let stopped = null
  while (list.length) {
    const item = list[0]
    const key = itemKey(item)
    if (!force && isStuck(failures, item)) { remaining.push(list.shift()); continue }
    let res
    try { res = await send(item) } catch { stopped = 'network'; break }
    if (res?.skip) { list.shift(); continue }
    const kind = res?.json?.success === false && classifyStatus(res.status) === 'ok' ? 'refused' : classifyStatus(res?.status)
    if (kind === 'auth') { stopped = 'auth'; break }
    if (kind === 'retry') {
      failures.set(key, (failures.get(key) || 0) + 1)
      // Stuck now: leave it for a person and send the ones behind it.
      if (isStuck(failures, item)) { remaining.push(list.shift()); continue }
      stopped = 'server'
      break
    }
    failures.delete(key)
    list.shift()
    if (kind === 'ok') sent.push({ item, json: res.json })
    else refused.push({ item, status: res.status, json: res.json })
  }
  return { sent, refused, remaining: [...remaining, ...list], stopped }
}

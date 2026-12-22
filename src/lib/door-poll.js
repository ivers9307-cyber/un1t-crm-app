// DOORMODE.1 — keeping the door list current when another device checks
// someone in. Pure (the loader, the clock and the timers are handed in).
//
// createPoller: one request at a time, every `intervalMs` while the tab is
// visible; a failure doubles the wait (to `maxIntervalMs`) and a success
// resets it. A hidden tab asks nothing; `kick()` (tab shown again, connection
// back) asks at once.
//
// mergeRoster: the server's list wins, except for a check-in this device has
// just made, is still sending or is holding unsent: those keep this device's
// own value, so a slow poll never un-ticks a person who was just let in.

export const POLL_INTERVAL_MS = 12_000
export const POLL_MAX_INTERVAL_MS = 60_000

export function createPoller({
  load, onData, onError = null, visible = () => true,
  intervalMs = POLL_INTERVAL_MS, maxIntervalMs = POLL_MAX_INTERVAL_MS,
  now = () => Date.now(),
  setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (id) => clearTimeout(id),
}) {
  let running = false
  let inFlight = false
  let failures = 0
  let timer = null

  const delay = () => (failures ? Math.min(intervalMs * 2 ** failures, maxIntervalMs) : intervalMs)
  function schedule() {
    if (timer !== null) clearTimer(timer)
    timer = setTimer(() => { timer = null; run() }, delay())
  }
  async function run() {
    if (!running || inFlight) return
    if (!visible()) return // resumed by kick()
    inFlight = true
    const startedAt = now()
    try {
      const data = await load()
      failures = 0
      if (running) onData(data, { startedAt })
    } catch (err) {
      failures += 1
      if (running && onError) onError(err)
    } finally {
      inFlight = false
      if (running && visible()) schedule()
    }
  }
  return {
    start() { if (running) return; running = true; schedule() },
    stop() { running = false; if (timer !== null) clearTimer(timer); timer = null },
    /** Ask now (unless a request is already out). */
    kick() { if (!running) return; if (timer !== null) clearTimer(timer); timer = null; return run() },
    get delayMs() { return delay() },
  }
}

export const memberKey = (registrationId, memberId) => `${registrationId}:${memberId}`

/**
 * @param {Array} local  the rows on screen
 * @param {Array} server the rows the poll brought
 * @param {Map<string, boolean>} hold  memberKey → the checked_in this device stands by
 */
export function mergeRoster(local, server, hold = new Map()) {
  if (!Array.isArray(server)) return local
  if (!hold || hold.size === 0) return server
  const localAt = new Map()
  for (const r of local || []) for (const m of r.team?.team_members || []) localAt.set(memberKey(r.id, m.id), m.checked_in_at ?? null)
  return server.map((r) => ({
    ...r,
    team: {
      ...r.team,
      team_members: (r.team?.team_members || []).map((m) => {
        const key = memberKey(r.id, m.id)
        if (!hold.has(key)) return m
        const checked = hold.get(key)
        return { ...m, checked_in: checked, checked_in_at: checked ? (m.checked_in_at ?? localAt.get(key) ?? null) : null }
      }),
    },
  }))
}

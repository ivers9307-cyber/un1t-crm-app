// LIVECHAT.1 — the parts of a live Messages screen the website and the phone share.

/** The old value when the new one says the same, so an unchanged check redraws nothing. */
export function keepSame(prev, next) {
  return JSON.stringify(prev) === JSON.stringify(next) ? prev : next
}

/**
 * One load at a time, however many reasons arrive: a burst of changes waits
 * `debounceMs` and becomes one load, and a change that lands during a load is
 * followed by one more, so the last word is never missed.
 */
export function createLiveReloader(reload, { debounceMs = 300 } = {}) {
  let timer = null
  let busy = false
  let again = false
  let stopped = false
  async function run() {
    if (stopped) return
    if (busy) { again = true; return }
    busy = true
    try {
      await reload()
    } catch {
      // The next change or check tries again.
    } finally {
      busy = false
      if (again) { again = false; run() }
    }
  }
  return {
    now: run,
    soon() {
      if (stopped || timer) return
      timer = setTimeout(() => { timer = null; run() }, debounceMs)
    },
    stop() {
      stopped = true
      clearTimeout(timer)
      timer = null
    },
  }
}

/** Answers can come back out of order: an older one never replaces a newer. */
export function createNewestOnly() {
  let started = 0
  let shown = 0
  return () => {
    const mine = ++started
    return () => {
      if (mine < shown) return false
      shown = mine
      return true
    }
  }
}

/** Changes when a message is added or one's delivery state moves, and not otherwise. Never
 * empty: the chats hold '' to mean "nothing shown yet", and a chat may have no messages. */
export function chatSignature(messages) {
  return `${messages.length}|${messages.map((m) => `${m.id}:${m.status || ''}`).join()}`
}

/** How far from the end still counts as reading the newest message. */
const NEAR_END = 120
export function isNearEnd({ contentOffset, contentSize, layoutMeasurement }) {
  return contentSize.height - contentOffset.y - layoutMeasurement.height <= NEAR_END
}

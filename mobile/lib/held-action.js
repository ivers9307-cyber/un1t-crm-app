// MSGLIST.1 — Done and Snooze from a swiped row, with an Undo.
//
// The action is HELD for a few seconds and only then sent, so Undo cancels it
// outright. Sending first and reversing would not do: "done" clears who was
// waiting and hands the chat back to Mia, and reopening brings neither back.
// A second action, leaving the screen or the app going to the background sends
// a held one at once (flush), so nothing is lost by walking away.

export const HOLD_MS = 5000

/**
 * @param {{ commit: (action: object) => any, onChange: (action: object|null) => void, ms?: number }} opts
 *   commit sends one action; onChange says which one can still be undone.
 */
export function createHeldAction({ commit, onChange, ms = HOLD_MS }) {
  let held = null
  let timer = null
  const take = () => {
    clearTimeout(timer)
    const action = held
    held = null
    return action
  }
  const flush = () => {
    const action = take()
    if (!action) return
    onChange(null)
    commit(action)
  }
  return {
    hold(action) {
      flush()
      held = action
      onChange(action)
      timer = setTimeout(flush, ms)
    },
    undo() { if (take()) onChange(null) },
    flush,
  }
}

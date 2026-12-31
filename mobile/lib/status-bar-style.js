// EXPO58.1: which colour the clock and battery should be, as the screens that
// are up have asked for it. The newest one wins, as React Native's own
// <StatusBar> does it. See components/AppStatusBar.jsx for why this exists.
import { useSyncExternalStore } from 'react'

/** A list of what each mounted screen asked for; the last one is current. */
export function createStatusBarStack() {
  let entries = []
  const listeners = new Set()
  const tell = () => listeners.forEach((listener) => listener())
  return {
    current: () => entries[entries.length - 1]?.style ?? 'dark',
    /** @returns {() => void} takes this one off again */
    push(style) {
      const entry = { style }
      entries = [...entries, entry]
      tell()
      return () => {
        if (!entries.includes(entry)) return
        entries = entries.filter((other) => other !== entry)
        tell()
      }
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

export const statusBarStack = createStatusBarStack()

/** @returns {'light' | 'dark'} the colour for the root Stack's screens */
export function useStatusBarStyle() {
  return useSyncExternalStore(statusBarStack.subscribe, statusBarStack.current, statusBarStack.current)
}

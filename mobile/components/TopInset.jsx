// APPLOOK.2: who leaves the space under the status bar. The first banner above
// the tabs does; with no banner, the header does. Every staff header asks
// useTopInset() and never reads the inset itself.
import { createContext, useCallback, useContext, useLayoutEffect, useState } from 'react'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { topInset, withBanner } from '../lib/banner-inset'

const NONE = Object.freeze([])
const Shown = createContext(NONE)
const Report = createContext(() => {})

/** Wraps the banners and everything below them. */
export function TopInsetProvider({ children }) {
  const [shown, setShown] = useState(NONE)
  const report = useCallback((id, on) => setShown((list) => withBanner(list, id, on)), [])
  return (
    <Report.Provider value={report}>
      <Shown.Provider value={shown}>{children}</Shown.Provider>
    </Report.Provider>
  )
}

/** A banner calls this on every render, also when it draws nothing. */
export function useReportBanner(id, on) {
  const report = useContext(Report)
  // Before paint, so the header never jumps.
  useLayoutEffect(() => {
    report(id, on)
    return () => report(id, false)
  }, [report, id, on])
}

export function useBannerAbove() {
  return useContext(Shown).length > 0
}

/** The space a header leaves at its top: none under a banner. */
export function useTopInset() {
  const insets = useSafeAreaInsets()
  return topInset(insets.top, useContext(Shown))
}

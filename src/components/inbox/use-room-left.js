'use client'
// The height really left for the inbox inside the page's scrolling area
// (<main>): from the inbox's own top edge down to the bottom, less any padding
// around it. So the page itself never scrolls, however tall the header above
// is. Null until measured, and outside a <main>: the caller's CSS height
// stands until then.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'

const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect
const MIN_HEIGHT = 320 // a phone on its side scrolls rather than crushing the thread

export function useRoomLeft() {
  const ref = useRef(null)
  const [height, setHeight] = useState(null)
  useIsoLayoutEffect(() => {
    const el = ref.current
    const main = el?.closest('main')
    if (!main) return undefined
    const px = (node, prop) => parseFloat(getComputedStyle(node)[prop]) || 0
    const measure = () => {
      const top = el.getBoundingClientRect().top - main.getBoundingClientRect().top + main.scrollTop
      let below = px(el, 'marginBottom')
      for (let node = el.parentElement; node; node = node.parentElement) {
        below += px(node, 'paddingBottom')
        if (node === main) break
      }
      if (main.clientHeight > 0) setHeight(Math.max(MIN_HEIGHT, Math.floor(main.clientHeight - top - below)))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(measure)
    observer.observe(main)
    // The header above can change height too (a tab appears, words wrap).
    for (const sibling of el.parentElement?.children || []) if (sibling !== el) observer.observe(sibling)
    return () => observer.disconnect()
  }, [])
  return [ref, height]
}

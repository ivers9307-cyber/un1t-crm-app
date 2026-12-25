'use client'

// The two measurements the Mail layout needs from the browser: how much height
// is really left under the page header, and whether a third column fits.

import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react'

const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect
const px = (value) => parseFloat(value) || 0

/** What `el` must measure for the page's own scroller to have nothing to scroll. */
export function spaceLeft(el) {
  const scroller = el?.closest('main')
  if (!scroller || !scroller.clientHeight) return null
  const top = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
  let below = 0
  for (let node = el; node; node = node.parentElement) {
    const style = window.getComputedStyle(node)
    below += px(style.paddingBottom) * (node === el ? 0 : 1) + px(style.marginBottom)
    if (node === scroller) break
  }
  return Math.floor(scroller.clientHeight - top - below)
}

/**
 * [callback ref, height in px or null until measured]. Bound to the element, not
 * to every render: a layout effect on each commit makes React run the action
 * queue's effect early, and a failed action's message is gone before it is seen.
 */
export function useSpaceLeft() {
  const [el, setEl] = useState(null)
  const [height, setHeight] = useState(null)
  useIsoLayoutEffect(() => {
    if (!el) return undefined
    const measure = () => setHeight(spaceLeft(el))
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    // What is above it can change height (tabs wrapping, a banner), and so can
    // the scroller itself.
    const observer = new ResizeObserver(measure)
    for (let node = el.parentElement; node; node = node.parentElement) {
      observer.observe(node)
      for (const sibling of node.children) if (!sibling.contains(el)) observer.observe(sibling)
      if (node.tagName === 'MAIN') break
    }
    return () => observer.disconnect()
  }, [el])
  return [setEl, height]
}

const WIDE = '(min-width: 1400px)'
const query = () => (typeof window === 'undefined' ? null : window.matchMedia?.(WIDE)) || null

function subscribe(onChange) {
  const mq = query()
  mq?.addEventListener?.('change', onChange)
  return () => mq?.removeEventListener?.('change', onChange)
}

/** Is there room for the person's details beside the list and the conversation? */
export function useWideMail() {
  return useSyncExternalStore(subscribe, () => !!query()?.matches, () => false)
}

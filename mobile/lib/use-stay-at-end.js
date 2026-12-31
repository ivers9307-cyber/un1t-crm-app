// MAILSWIPE.1 — keeps the newest message of an open chat in view for a reader
// who is at the end of it, and leaves one who has scrolled back up alone.
import { useCallback, useEffect, useRef } from 'react'
import { Keyboard } from 'react-native'

/**
 * The screen gives its ScrollView `ref={scrollRef}`, and `stayAtEnd` as both
 * `onContentSizeChange` (a new message) and `onLayout` (the keyboard, or a
 * taller message box, makes the list shorter and its content no different).
 * It keeps `atEnd.current` true or false as the reader scrolls.
 */
export function useStayAtEnd() {
  const scrollRef = useRef(null)
  const atEnd = useRef(true)
  const stayAtEnd = useCallback(() => {
    if (atEnd.current) scrollRef.current?.scrollToEnd?.({ animated: false })
  }, [])

  // The list shrinks in step with the keyboard, so a scroll made as that
  // starts can stop short. Once more when the keyboard is fully up.
  useEffect(() => {
    const sub = Keyboard.addListener('keyboardDidShow', stayAtEnd)
    return () => sub.remove()
  }, [stayAtEnd])

  return { scrollRef, atEnd, stayAtEnd }
}

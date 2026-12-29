// LIVECHAT.1 — keeps a Messages screen up to date while it is on show.
//
// The database announces each change to a row this person may read (Supabase
// Realtime, the web inbox's own way), and a slower check covers a dropped
// connection. Both stop when the screen is left or the app is in the
// background, and coming back checks at once.
import { useCallback, useEffect, useRef } from 'react'
import { AppState } from 'react-native'
import { useFocusEffect } from 'expo-router'
import { supabase } from './supabase'
import { createLiveReloader } from 'shared/live-rows'

// A channel name is used once: the same chat can be open twice in the stack.
let channelCount = 0

/**
 * @param {() => Promise<void>} reload
 * @param {{ tables: string[], filter: string|null, pollMs: number, debounceMs?: number }} watch
 *   `filter` is the realtime filter for every table; null watches nothing yet
 */
export function useLiveRows(reload, { tables, filter, pollMs, debounceMs }) {
  const latest = useRef(reload)
  useEffect(() => { latest.current = reload }, [reload])
  const shownBefore = useRef(false)
  const watched = tables.join(',')

  useFocusEffect(useCallback(() => {
    if (!filter) return undefined
    const live = createLiveReloader(() => latest.current(), { debounceMs })
    // The screen loads itself the first time.
    if (shownBefore.current) live.now()
    shownBefore.current = true

    const channel = supabase.channel(`live-rows-${++channelCount}`)
    for (const table of watched.split(',')) {
      channel.on('postgres_changes', { event: '*', schema: 'public', table, filter }, live.soon)
    }
    channel.subscribe()

    const poll = setInterval(() => { if (AppState.currentState === 'active') live.now() }, pollMs)
    const app = AppState.addEventListener('change', (state) => { if (state === 'active') live.now() })
    return () => {
      live.stop()
      clearInterval(poll)
      app.remove()
      supabase.removeChannel(channel)
    }
  }, [watched, filter, pollMs, debounceMs]))
}

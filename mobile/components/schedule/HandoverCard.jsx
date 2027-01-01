// HANDOVER.1 — handover notes on Home: what the last people on left for you,
// and, near the end of your last shift at this studio, the question whether
// you have anything to pass on. Draws nothing when there is neither. Keyed by
// person and studio in Home, so one studio's notes never show under another.
import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState, View } from 'react-native'
import { useFocusEffect, useRouter } from 'expo-router'
import * as SecureStore from 'expo-secure-store'
import Button from '../ui/Button'
import Notice from '../ui/Notice'
import SectionTitle from '../ui/SectionTitle'
import { Text } from '../ui/Text'
import HandoverNote from './HandoverNote'
import { handoverPrompt, listHandovers } from '../../lib/handover'

const NOTHING_KEY = 'handover_nothing_v1'
const SHOWN = 3

export default function HandoverCard({ profileId, locationId, studioName, shifts, turn }) {
  const router = useRouter()
  const [data, setData] = useState(null)
  const [failed, setFailed] = useState(false)
  const [nothing, setNothing] = useState(null) // the shift "Nothing" was pressed for; null = not read yet
  const [now, setNow] = useState(() => new Date())
  const latest = useRef(0)
  const turnRead = useRef(turn)

  const load = useCallback(async () => {
    const mine = ++latest.current
    setNow(new Date())
    try {
      const next = await listHandovers(locationId)
      if (mine === latest.current) { setData(next); setFailed(false) }
    } catch {
      if (mine === latest.current) setFailed(true)
    }
  }, [locationId])

  useFocusEffect(useCallback(() => {
    load()
    const clock = setInterval(() => setNow(new Date()), 60_000)
    const app = AppState.addEventListener('change', (state) => { if (state === 'active') load() })
    return () => { latest.current += 1; clearInterval(clock); app.remove() }
  }, [load]))
  useEffect(() => {
    if (turn === turnRead.current) return // the focus effect reads the first time
    turnRead.current = turn
    load()
  }, [turn, load])
  useEffect(() => {
    let alive = true
    SecureStore.getItemAsync(NOTHING_KEY).catch(() => '').then((v) => { if (alive) setNothing((n) => n ?? (v || '')) })
    return () => { alive = false }
  }, [])

  const prompt = handoverPrompt(shifts, locationId, now)
  const promptKey = prompt ? `${profileId}:${prompt.key}` : null
  const asking = prompt && data?.can_write && !data.wrote_today && nothing !== null && nothing !== promptKey
  const notes = data?.notes || []
  const openList = () => router.push({ pathname: '/schedule/handover', params: { loc: locationId } })

  function pressNothing() {
    setNothing(promptKey)
    SecureStore.setItemAsync(NOTHING_KEY, promptKey).catch(() => {}) // a failed write only asks once more
  }

  if (!asking && !notes.length && !failed) return null
  return (
    <View className="mb-5">
      {asking ? (
        <View className="mb-4 rounded-2xl bg-un1t-surface p-4">
          <Text className="text-section font-semibold text-un1t-text">{prompt.finished ? 'Finished' : 'Finishing'} at {prompt.time}</Text>
          <Text className="mt-0.5 text-[15px] text-un1t-text">Anything the next team should know?</Text>
          <View className="mt-3 flex-row flex-wrap gap-2">
            <Button label="Leave a note" size="sm" onPress={() => router.push({ pathname: '/schedule/handover-write', params: { loc: locationId } })} />
            <Button label="Nothing" size="sm" variant="ghost" accessibilityLabel="Nothing to hand over" onPress={pressNothing} />
          </View>
        </View>
      ) : null}
      {failed ? (
        <Notice tone="rose" onAction={load} actionLabel="Try again">
          {notes.length ? 'Could not check for new handover notes.' : 'Could not load the handover notes.'}
        </Notice>
      ) : null}
      {notes.length ? (
        <>
          <SectionTitle className="mt-1">{studioName ? `Handover at ${studioName}` : 'Handover'}</SectionTitle>
          {notes.slice(0, SHOWN).map((note, i) => (
            <HandoverNote key={note.id} note={note} zone={data.timezone} canSort={data.can_sort} first={i === 0} onSorted={load} />
          ))}
          {notes.length > SHOWN ? (
            <Button label={`See all ${notes.length} notes`} size="sm" variant="ghost" className="self-start" onPress={openList} />
          ) : null}
        </>
      ) : null}
    </View>
  )
}

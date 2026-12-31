// PHONEMKT.1 — one read for a report section. `load` is a useCallback that
// answers api()'s envelope, or null when there is nothing to ask for. When it
// changes (another studio, another period) the old answer is dropped at once,
// and an answer that arrives late is ignored, so a figure is never shown under
// the wrong studio or period.
import { useCallback, useEffect, useRef, useState } from 'react'

const FAILED = 'This could not be loaded.'

/** @returns {{ data: any, error: string|null, loading: boolean, reload: () => Promise<void> }} */
export function useReport(load) {
  const [answer, setAnswer] = useState({ of: null, data: null, error: null })
  const turn = useRef(0)

  const reload = useCallback(async () => {
    turn.current += 1
    const mine = turn.current
    if (!load) return
    const res = await load()
    if (mine !== turn.current) return
    setAnswer(res?.success
      ? { of: load, data: res.data ?? null, error: null }
      : { of: load, data: null, error: (typeof res?.error === 'string' && res.error) || FAILED })
  }, [load])

  useEffect(() => {
    reload()
    return () => { turn.current += 1 }
  }, [reload])

  const current = Boolean(load) && answer.of === load
  return { data: current ? answer.data : null, error: current ? answer.error : null, loading: Boolean(load) && !current, reload }
}

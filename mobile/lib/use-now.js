// The time, once a minute, so "3h left to reply" counts down with a screen open.
import { useEffect, useState } from 'react'

export function useNow(everyMs = 60_000) {
  const [nowMs, setNowMs] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), everyMs)
    return () => clearInterval(t)
  }, [everyMs])
  return nowMs
}

'use client'
// The time, ticking once a minute, for words that count down ("22h left to
// reply") or name a day ("Today").
import { useEffect, useState } from 'react'

export function useNow() {
  const [nowMs, setNowMs] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 60000)
    return () => clearInterval(t)
  }, [])
  return nowMs
}

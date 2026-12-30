// HOSTAPP.1 — whose events a person is looking at: the studio's (the `races`
// permission) or their own as a host (their login is linked to one). The screens
// are shared; `?mine=1` on the address says which side one was opened from. It
// only picks what to ask for: the server decides what may be answered.
import { useLocalSearchParams } from 'expo-router'
import { useAuth } from './auth-context'
import { canMobile } from './permissions'
import { eventSides } from './event-sides'

/** @returns {{ mine: boolean, canView: boolean, q: string, sides: string[] }} */
export function useEventSide() {
  const params = useLocalSearchParams()
  const { profile, activeLocation, host } = useAuth()
  const sides = eventSides({ studio: canMobile(profile, 'races', activeLocation), host })
  const mine = params.mine === '1'
  return { mine, canView: sides.includes(mine ? 'mine' : 'studio'), q: mine ? '?mine=1' : '', sides }
}

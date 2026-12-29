// EVENTFORM.APP — a new event, saved as a draft at the active studio, or, from
// "My events" (HOSTAPP.1), as a draft of the host this person is linked to.
import { useCallback, useEffect, useState } from 'react'
import { ActivityIndicator, View } from 'react-native'
import { Stack, useRouter } from 'expo-router'
import { useAuth } from '../../../lib/auth-context'
import { canMobile } from '../../../lib/permissions'
import { studioTodayIso } from '../../../lib/dates'
import { useStudioZone } from '../../../lib/use-studio-zone'
import { blankEventForm } from '../../../lib/event-form'
import Notice from '../../../components/ui/Notice'
import BackHeaderLeft from '../../../components/BackHeaderLeft'
import EventForm from '../../../components/EventForm'
import { useEventSide } from '../../../lib/event-side'
import { listMyEvents } from '../../../lib/event-form-api'
import { colors } from '../../../lib/colors'

export default function NewEvent() {
  return useEventSide().mine ? <NewHostEvent /> : <NewStudioEvent />
}

function NewHostEvent() {
  const router = useRouter()
  const { canView, q } = useEventSide()
  const today = studioTodayIso(useStudioZone())
  const [studios, setStudios] = useState(null)
  const [error, setError] = useState(null)
  const back = `/events${q}`

  const load = useCallback(async () => {
    setError(null)
    const res = await listMyEvents()
    if (res?.success === true) setStudios(res.studios || [])
    else setError(res?.error || 'The studios could not be read.')
  }, [])
  useEffect(() => { if (canView) load() }, [canView, load])

  if (!canView || !studios) {
    return (
      <View className="flex-1 bg-un1t-bg px-4">
        <Stack.Screen options={{ title: 'New event', headerLeft: () => <BackHeaderLeft fallbackHref={back} /> }} />
        {!canView ? <Notice>Your login is not linked to an event host.</Notice>
          : error ? <Notice tone="rose" onAction={load} actionLabel="Try again">{error}</Notice>
          : <View className="items-center py-12"><ActivityIndicator color={colors.accent} /></View>}
      </View>
    )
  }
  return (
    <EventForm
      initial={blankEventForm({ mine: true })}
      today={today}
      studios={studios}
      saveLabel="Save as a draft"
      backHref={back}
      onSaved={(id) => router.replace(`/events/mine/${id}`)}
    />
  )
}

function NewStudioEvent() {
  const router = useRouter()
  const { profile, activeLocation } = useAuth()
  const today = studioTodayIso(useStudioZone())
  // The studio it was opened at: a switch elsewhere never moves a half-typed event.
  const [studio] = useState(activeLocation)

  if (!studio?.id || !canMobile(profile, 'races', studio)) {
    return (
      <View className="flex-1 bg-un1t-bg px-4">
        <Stack.Screen options={{ title: 'New event' }} />
        <Notice>Events are only shown where they are enabled for you.</Notice>
      </View>
    )
  }
  return (
    <EventForm
      initial={blankEventForm()}
      locationId={studio.id}
      today={today}
      saveLabel="Save as a draft"
      backHref="/events"
      onSaved={(id) => router.replace(`/events/${id}`)}
    />
  )
}

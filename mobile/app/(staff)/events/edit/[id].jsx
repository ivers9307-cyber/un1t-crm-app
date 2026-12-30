// EVENTFORM.APP — change a saved event. The form opens on the event as it is
// now and is never read again behind what someone is typing.
import { useCallback, useEffect, useState } from 'react'
import { ActivityIndicator, View } from 'react-native'
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { useAuth } from '../../../../lib/auth-context'
import { useEventSide } from '../../../../lib/event-side'
import { bookedLine, editElsewhere, formFromEvent } from '../../../../lib/event-form'
import { getEventSetup } from '../../../../lib/event-form-api'
import Notice from '../../../../components/ui/Notice'
import BackHeaderLeft from '../../../../components/BackHeaderLeft'
import EventForm from '../../../../components/EventForm'
import { colors } from '../../../../lib/colors'

export default function EditEvent() {
  const { id } = useLocalSearchParams()
  const router = useRouter()
  const { activeLocation } = useAuth()
  const { mine, canView } = useEventSide()
  const [setup, setSetup] = useState(null)
  const [error, setError] = useState(null)
  const locationId = activeLocation?.id
  const back = mine ? `/events/mine/${id}` : `/events/${id}`

  const load = useCallback(async () => {
    setError(null)
    const res = await getEventSetup(id, { locationId, mine })
    if (res?.success === true) setSetup((was) => was || res.data)
    else setError(res?.error || 'The event could not be read.')
  }, [id, locationId, mine])
  useEffect(() => { if (canView) load() }, [canView, load])

  const stop = !canView ? 'Events are only shown where they are enabled for you.' : setup ? editElsewhere(setup) : error
  if (!setup || stop) {
    return (
      <View className="flex-1 bg-un1t-bg px-4">
        <Stack.Screen options={{ title: 'Edit event', headerLeft: () => <BackHeaderLeft fallbackHref={back} /> }} />
        {stop ? <Notice tone={error ? 'rose' : 'neutral'} onAction={error ? load : undefined} actionLabel="Try again">{stop}</Notice>
          : <View className="py-12 items-center"><ActivityIndicator color={colors.accent} /></View>}
      </View>
    )
  }
  return (
    <EventForm
      initial={formFromEvent(setup)}
      id={setup.id}
      locationId={setup.location_id || locationId}
      note={bookedLine(setup)}
      studios={setup.studios}
      studioLocked={setup.studio_locked}
      saveLabel="Save changes"
      backHref={back}
      onSaved={() => (router.canGoBack() ? router.back() : router.replace(back))}
    />
  )
}

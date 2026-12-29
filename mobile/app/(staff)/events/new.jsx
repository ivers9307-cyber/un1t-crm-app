// EVENTFORM.APP — a new event, saved as a draft at the active studio.
import { useState } from 'react'
import { View } from 'react-native'
import { Stack, useRouter } from 'expo-router'
import { useAuth } from '../../../lib/auth-context'
import { canMobile } from '../../../lib/permissions'
import { studioTodayIso } from '../../../lib/dates'
import { useStudioZone } from '../../../lib/use-studio-zone'
import { blankEventForm } from '../../../lib/event-form'
import Notice from '../../../components/ui/Notice'
import EventForm from '../../../components/EventForm'

export default function NewEvent() {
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

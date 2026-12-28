// LEAVEPHONE.1 — the Schedule tab's two leave buttons: "My leave" (left) and
// "Request time off" (right).
//
// APPLOOK.5 — they no longer float over the list, where they covered the last
// row: the pair is a bar under it, so the list ends where the buttons start at
// any text size. One wrapping row, so they can never draw on top of each
// other: when they do not fit side by side the request label shortens
// (lib/leave-form.js leaveFloatingButtons decides, from the window width and
// the user's font scale), and at the largest accessibility text sizes the row
// wraps, the request button going ABOVE (flex-wrap-reverse). Navigation stays
// with the screen (it owns the router); this only draws the pair.
// AVAIL.3 — for a contractor the request button opens My availability.

import { View, useWindowDimensions } from 'react-native'
import Button from './ui/Button'
import { Ionicons } from '@expo/vector-icons'
import { leaveFloatingButtons } from '../lib/leave-form'
import { colors } from '../lib/colors'

export default function LeaveFloatingButtons({ onMyLeave, onRequest, employmentType }) {
  const { width, fontScale } = useWindowDimensions()
  // AVAIL.3 — for a contractor the right-hand button is "My availability".
  // onRequest gets the route to open; the screen owns the router.
  const b = leaveFloatingButtons({ width, fontScale, employmentType })
  return (
    <View className="flex-row flex-wrap-reverse items-center gap-2 border-t border-un1t-border bg-un1t-bg px-4 py-3">
      <Button
        variant="secondary"
        label={b.myLeaveLabel}
        accessibilityLabel={b.myLeaveA11y}
        onPress={onMyLeave}
        icon={<Ionicons name="list-outline" size={20} color={colors.accent} />}
        className="grow"
      />
      <Button
        label={b.requestLabel}
        accessibilityLabel={b.requestA11y}
        onPress={() => onRequest(b.requestTarget)}
        icon={<Ionicons name={b.requestIcon} size={20} color={colors.bg} />}
        className="grow"
      />
    </View>
  )
}

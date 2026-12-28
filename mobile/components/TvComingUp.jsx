// TVDATE.1 — a TV card's "Coming up" list: the dated images queued for this
// TV, today first. Display and a remove button only; the card's owner confirms
// and deletes, then reloads.

import { View, Pressable, Image } from 'react-native'
import { colors } from '../lib/colors'
import { Text } from './ui/Text'
import { Ionicons } from '@expo/vector-icons'
import { comingUpRow } from '../lib/tv-schedule'

/**
 * @param {{ schedule: { today?: string, entries?: object[], error?: string } | undefined,
 *   tvLabel: string, onRemove: (entry: object) => void }} props
 */
export default function TvComingUp({ schedule, tvLabel, onRemove }) {
  const entries = schedule?.entries || []
  return (
    <View className="mt-3">
      <View className="flex-row items-center">
        <Ionicons name="calendar-outline" size={13} color={colors.subtle} />
        <Text className="text-[13px] text-un1t-subtle ml-1.5">Coming up</Text>
      </View>
      {schedule?.error ? (
        <Text className="text-[13px] text-tone-rose-ink mt-1">{schedule.error}</Text>
      ) : !schedule ? (
        <Text className="text-[13px] text-un1t-muted mt-1">Loading…</Text>
      ) : entries.length === 0 ? (
        <Text className="text-[13px] text-un1t-muted mt-1">Nothing scheduled.</Text>
      ) : (
        <View className="mt-1.5 gap-2">
          {entries.map((e) => {
            const row = comingUpRow(e, schedule.today)
            return (
              <View key={e.id} className="flex-row items-center">
                <Image source={{ uri: e.image_url }} resizeMode="cover" className="w-16 h-9 rounded bg-black" />
                <View className="flex-1 mx-3">
                  <Text className="text-[13px] text-un1t-text" numberOfLines={2}>
                    <Text className="font-medium">{row.dayLabel}</Text>
                    {e.label ? <Text className="text-un1t-subtle">{` · ${e.label}`}</Text> : null}
                  </Text>
                  {row.replaced ? (
                    <View className="self-start bg-tone-apricot rounded px-1.5 py-0.5 mt-0.5">
                      <Text className="text-[13px] text-tone-apricot-ink">replaced by a manual push</Text>
                    </View>
                  ) : null}
                </View>
                <Pressable
                  onPress={() => onRemove(e)}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove the image scheduled for ${row.dayLabel} on ${tvLabel}`}
                  className="p-1.5 border border-un1t-border rounded active:opacity-70"
                >
                  <Ionicons name="close" size={14} color={colors.subtle} />
                </Pressable>
              </View>
            )
          })}
        </View>
      )}
    </View>
  )
}

// TVDATE.1 — a TV card's "Coming up" list: the dated images queued for this
// TV, today first. Display and a remove button only; the card's owner confirms
// and deletes, then reloads.

import { View, Pressable, Image } from 'react-native'
import { colors } from '../lib/colors'
import { Text } from './ui/Text'
import Tag from './ui/Tag'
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
      <Text className="text-[15px] font-medium text-un1t-text">Coming up</Text>
      {schedule?.error ? (
        <Text className="text-[15px] text-tone-rose-ink mt-1">{schedule.error}</Text>
      ) : !schedule ? (
        <Text className="text-[15px] text-un1t-subtle mt-1">Loading…</Text>
      ) : entries.length === 0 ? (
        <Text className="text-[15px] text-un1t-subtle mt-1">Nothing scheduled.</Text>
      ) : (
        <View className="mt-1.5 gap-2">
          {entries.map((e) => {
            const row = comingUpRow(e, schedule.today)
            return (
              <View key={e.id} className="flex-row items-center">
                <Image source={{ uri: e.image_url }} resizeMode="cover" className="w-16 h-9 rounded-md bg-un1t-text" />
                <View className="flex-1 mx-3">
                  <Text className="text-[15px] text-un1t-text">
                    <Text className="font-medium">{row.dayLabel}</Text>
                    {e.label ? <Text className="text-un1t-subtle">{` · ${e.label}`}</Text> : null}
                  </Text>
                  {row.replaced ? (
                    <Tag tone="apricot" className="mt-1">Replaced by a manual push</Tag>
                  ) : null}
                </View>
                <Pressable
                  onPress={() => onRemove(e)}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove the image scheduled for ${row.dayLabel} on ${tvLabel}`}
                  className="h-11 w-11 items-center justify-center rounded-[10px] active:bg-un1t-control"
                >
                  <Ionicons name="close" size={20} color={colors.subtle} />
                </Pressable>
              </View>
            )
          })}
        </View>
      )}
    </View>
  )
}

// CHECKLIST.2 — full drill-in for today's checklist. Lists every
// item with a tap-to-tick row + a deadline countdown header. The
// list updates optimistically on tap; the server response confirms
// the new state (and auto-completes if the last item was ticked).

import { useState, useEffect, useCallback } from 'react'
import {
  View, ScrollView, Pressable, ActivityIndicator, RefreshControl,
} from 'react-native'
import { Text } from '../../../components/ui/Text'
import Notice from '../../../components/ui/Notice'
import { Ionicons } from '@expo/vector-icons'
import { useFocusEffect } from 'expo-router'
import {
  getTodayChecklists, tickChecklistItem,
  progressFor, deadlineMinutesLeft,
} from '../../../lib/checklists-api'
import { colors } from '../../../lib/colors'

function fmtDeadline(mins) {
  if (mins == null) return null
  if (mins <= 0) return 'Past deadline'
  if (mins < 60) return `${mins} min until shift ends`
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return m > 0 ? `${h}h ${m}m until shift ends` : `${h}h until shift ends`
}

function ItemRow({ item, checked, busy, onToggle, isLast }) {
  return (
    <Pressable
      onPress={() => onToggle(item.id, !checked)}
      disabled={busy}
      accessibilityRole="checkbox"
      accessibilityLabel={item.label}
      accessibilityState={{ checked, disabled: busy, busy }}
      className={`min-h-[56px] flex-row items-center px-4 py-3 active:bg-un1t-control ${
        !isLast ? 'border-b border-un1t-border' : ''
      }`}
    >
      <View
        className={`w-7 h-7 rounded-md mr-3 items-center justify-center border-2 ${
          checked ? 'bg-un1t-accent border-un1t-accent' : 'border-un1t-subtle bg-un1t-bg'
        }`}
      >
        {busy ? (
          <ActivityIndicator size="small" color={checked ? colors.bg : colors.accent} />
        ) : checked ? (
          <Ionicons name="checkmark" size={18} color={colors.bg} />
        ) : null}
      </View>
      <Text
        className={`flex-1 text-base ${
          checked ? 'text-un1t-subtle line-through' : 'text-un1t-text'
        }`}
      >
        {item.label}
      </Text>
    </Pressable>
  )
}

export default function TodayChecklistScreen() {
  const [instance, setInstance] = useState(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(null)
  const [busyItemId, setBusyItemId] = useState(null)

  const load = useCallback(async () => {
    const r = await getTodayChecklists()
    if (r.success === false) {
      setError(r.error || 'Could not load checklist')
      setInstance(null)
    } else {
      setError(null)
      setInstance(r.data?.instances?.[0] || null)
    }
    setLoading(false)
  }, [])

  useEffect(() => { load() }, [load])
  useFocusEffect(useCallback(() => { load() }, [load]))

  async function onRefresh() {
    setRefreshing(true)
    await load()
    setRefreshing(false)
  }

  async function toggleItem(itemId, checked) {
    if (!instance) return
    // Optimistic update.
    const prev = instance
    const next = {
      ...prev,
      items_checked: { ...prev.items_checked },
    }
    if (checked) {
      next.items_checked[itemId] = { checked_at: new Date().toISOString(), checked_by: 'me' }
    } else {
      delete next.items_checked[itemId]
    }
    setInstance(next)
    setBusyItemId(itemId)

    const r = await tickChecklistItem({ instanceId: instance.id, itemId, checked })
    setBusyItemId(null)
    if (r.success === false) {
      // Roll back on failure.
      setInstance(prev)
      setError(r.error || 'Could not save')
      return
    }
    // Take the server's full row — includes the recomputed status +
    // completed_at.
    setInstance(r.data)
  }

  if (loading) {
    return (
      <View className="flex-1 bg-un1t-bg items-center justify-center">
        <ActivityIndicator color={colors.accent} accessibilityLabel="Loading" />
      </View>
    )
  }

  if (!instance) {
    return (
      <ScrollView
        className="flex-1 bg-un1t-bg"
        contentContainerClassName="px-4 pb-12"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />}
      >
        <View className="items-center py-16 px-6">
          <Ionicons name="checkmark-circle-outline" size={42} color={colors.subtle} />
          <Text className="text-base font-semibold text-un1t-text mt-3 mb-1">Nothing for today</Text>
          <Text className="text-[15px] text-un1t-subtle text-center">
            You don&apos;t have a checklist today. You may not be on shift, or your role may not have one for today.
          </Text>
        </View>
      </ScrollView>
    )
  }

  const { done, total } = progressFor(instance)
  const minsLeft = deadlineMinutesLeft(instance)
  const isComplete = instance.status === 'complete'
  const isOverdue = !isComplete && minsLeft != null && minsLeft <= 0
  const items = [...(instance.items || [])].sort((a, b) => (a.order || 0) - (b.order || 0))
  const checkedIds = new Set(Object.keys(instance.items_checked || {}))

  return (
    <ScrollView
      className="flex-1 bg-un1t-bg"
      contentContainerClassName="px-4 pb-12"
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />}
    >
      {/* Header */}
      <View className="mb-4">
        <View className="flex-row flex-wrap items-end justify-between gap-x-3">
          <Text className="text-3xl font-semibold text-un1t-text" accessibilityLabel={`${done} of ${total} done`}>
            {done} <Text className="text-un1t-subtle text-xl">of {total}</Text>
          </Text>
          {minsLeft != null && !isComplete && (
            <Text className={`text-[15px] font-semibold ${isOverdue ? 'text-tone-apricot-ink' : 'text-un1t-accent-hover'}`}>
              {fmtDeadline(minsLeft)}
            </Text>
          )}
          {isComplete && (
            <Text className="text-[15px] font-semibold text-tone-mint-ink">
              Done. Nice work.
            </Text>
          )}
        </View>
        <View className="mt-3 h-2 bg-un1t-control rounded-full overflow-hidden">
          <View
            className={`h-2 rounded-full ${isComplete ? 'bg-tone-mint-ink' : isOverdue ? 'bg-tone-apricot-ink' : 'bg-un1t-accent'}`}
            style={{ width: total > 0 ? `${Math.round((done / total) * 100)}%` : '0%' }}
          />
        </View>
      </View>

      {error && <Notice tone="rose" className="mb-3">{error}</Notice>}

      {/* Items */}
      <View className="bg-un1t-surface rounded-2xl overflow-hidden">
        {items.length === 0 ? (
          <View className="p-6 items-center">
            <Text className="text-[15px] text-un1t-subtle text-center">
              No items on this template yet.
            </Text>
          </View>
        ) : (
          items.map((it, idx) => (
            <ItemRow
              key={it.id}
              item={it}
              checked={checkedIds.has(it.id)}
              busy={busyItemId === it.id}
              onToggle={toggleItem}
              isLast={idx === items.length - 1}
            />
          ))
        )}
      </View>

      {/* Footer hint */}
      {!isComplete && total > 0 && (
        <Text className="text-[13px] text-un1t-subtle text-center mt-4">
          {done < total
            ? `Tap each item as you finish it. ${total - done} left.`
            : 'Almost there.'}
        </Text>
      )}
    </ScrollView>
  )
}

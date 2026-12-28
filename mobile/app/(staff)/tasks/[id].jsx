// NOTIF.2 — Task detail screen.
//
// Read-only metadata + a primary action button that cycles status
// (todo → in_progress → done). 'Cancel task' lives in a secondary
// destructive action for the rare case the task is no longer needed.
//
// This is the screen push-notification taps land on (via the
// task_id in the notification's data payload — wired in
// _layout.jsx's notification-response listener).

import { useEffect, useState, useCallback } from 'react'
import {
  View, ScrollView, Pressable, ActivityIndicator, Alert,
  RefreshControl, Linking,
} from 'react-native'
import { Text } from '../../../components/ui/Text'
import Button from '../../../components/ui/Button'
import Tag from '../../../components/ui/Tag'
import { useLocalSearchParams, useRouter, Stack } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { getTask, setTaskStatus, statusLabel, nextStatus } from '../../../lib/tasks-api'
import { useAuth } from '../../../lib/auth-context'
import { tasksAccessState } from '../../../lib/tasks-access'
import BackHeaderLeft from '../../../components/BackHeaderLeft'
import TasksUnavailable, { TasksPending } from '../../../components/TasksUnavailable'
import { useStudioZone } from '../../../lib/use-studio-zone'
import { dateOnlyLabel, studioDateTimeLabel } from '../../../lib/studio-zone'
import { colors } from '../../../lib/colors'

export default function TaskDetail() {
  const { id } = useLocalSearchParams()
  const router = useRouter()
  const { activeLocation, profile } = useAuth()
  const zone = useStudioZone()
  // C146 — a task-reminder push lands here directly; at a studio where
  // Contacts is unreadable the status writes are refused (mig 700), so the
  // screen does not offer them. Judged at the ACTIVE studio, the same one
  // the list and the More tile use.
  const access = tasksAccessState(profile, activeLocation)
  const allowed = access === 'allowed'
  const [task, setTask] = useState(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(null)

  const load = useCallback(async () => {
    if (!id || !allowed) return
    setError(null)
    const res = await getTask(String(id))
    if (!res.success) setError(res.error || 'Failed to load task')
    setTask(res.success ? res.data : null)
  }, [id, allowed])

  useEffect(() => {
    setLoading(true)
    load().finally(() => setLoading(false))
  }, [load])

  async function onRefresh() {
    setRefreshing(true)
    await load()
    setRefreshing(false)
  }

  async function cycleStatus() {
    if (!task) return
    setBusy(true)
    const next = nextStatus(task.status)
    const res = await setTaskStatus(task.id, next)
    setBusy(false)
    if (res.success) setTask(res.data)
    else Alert.alert('Update failed', res.error || 'Unknown error')
  }

  async function cancelTask() {
    if (!task) return
    Alert.alert(
      'Cancel this task?',
      'It will move to "cancelled" and drop off the open list.',
      [
        { text: 'Keep it', style: 'cancel' },
        {
          text: 'Cancel task',
          style: 'destructive',
          onPress: async () => {
            setBusy(true)
            const res = await setTaskStatus(task.id, 'cancelled')
            setBusy(false)
            if (res.success) setTask(res.data)
            else Alert.alert('Update failed', res.error || 'Unknown error')
          },
        },
      ]
    )
  }

  // iOS auto-renders back when /tasks (index) is below us in the
  // stack — but a cold-start push notification tap lands here with
  // an empty stack and no chevron. The BackHeaderLeft fallback
  // replaces to /tasks in that case.
  const headerOptions = {
    headerLeft: () => <BackHeaderLeft label="Tasks" fallbackHref="/tasks" />,
  }

  if (access === 'pending') return <TasksPending title="Task" />
  if (!allowed) return <TasksUnavailable title="Task" />

  if (loading) {
    return (
      <View className="flex-1 bg-un1t-bg items-center justify-center">
        <Stack.Screen options={{ ...headerOptions, title: 'Task' }} />
        <ActivityIndicator color={colors.accent} accessibilityLabel="Loading" />
      </View>
    )
  }

  if (error || !task) {
    return (
      <View className="flex-1 bg-un1t-bg items-center justify-center px-6">
        <Stack.Screen options={{ ...headerOptions, title: 'Task' }} />
        <Ionicons name="alert-circle-outline" size={28} color={colors.danger} />
        <Text className="text-base text-un1t-text text-center mt-2">{error || 'Task not found'}</Text>
        <Button variant="secondary" label="Go back" onPress={() => router.back()} className="mt-4" />
      </View>
    )
  }

  const ctaLabel = task.status === 'todo'        ? 'Start task'
                 : task.status === 'in_progress' ? 'Mark done'
                 : task.status === 'done'        ? 'Re-open'
                 :                                  'Restart'

  return (
    <View className="flex-1 bg-un1t-bg">
      <Stack.Screen options={{ ...headerOptions, title: task.subject || 'Task' }} />
      <ScrollView
        className="flex-1"
        contentContainerClassName="px-4 pb-6"
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />
        }
      >
        <Tag tone={task.status === 'in_progress' ? 'mint' : 'neutral'}>{statusLabel(task.status)}</Tag>

        {/* The header has room for two lines. A longer task is written out here. */}
        {(task.subject || '').length > 40 ? <Text className="text-base text-un1t-text mt-3">{task.subject}</Text> : null}

        <View className="mt-4">
          {task.due_date && (
            <View className="flex-row items-center mb-2">
              <Ionicons name="calendar-outline" size={20} color={colors.subtle} />
              <Text className="text-base text-un1t-text ml-2 flex-1">
                Due {dateOnlyLabel(task.due_date)}{task.due_time ? ` · ${String(task.due_time).slice(0,5)}` : ''}
              </Text>
            </View>
          )}
          {task.priority && (
            <View className="flex-row items-center mb-2">
              <Ionicons name="flag-outline" size={20} color={colors.subtle} />
              <Text className="text-base text-un1t-text ml-2 flex-1 capitalize">
                {task.priority} priority
              </Text>
            </View>
          )}
          {task.project && (
            <View className="flex-row items-center mb-2">
              <Ionicons name="pricetag-outline" size={20} color={colors.subtle} />
              <Text className="text-base text-un1t-text ml-2 flex-1">#{task.project}</Text>
            </View>
          )}
          {/* Assignee row removed: mobile tasks are always the signed-in
              user's own (listMyTasks filters assignee_id = self), and the
              `authenticated` role has no SELECT grant on profiles — so the
              old `assignee:profiles` embed 500'd with "permission denied for
              table profiles". The name added nothing here. */}
        </View>

        {task.note && (
          <View className="border-t border-un1t-border pt-4 mt-3">
            <Text className="text-[15px] font-semibold text-un1t-text mb-1">Notes</Text>
            <Text className="text-base text-un1t-text">{task.note}</Text>
          </View>
        )}

        {task.contact && (
          <View className="border-t border-un1t-border pt-4 mt-3">
            <Text className="text-[15px] font-semibold text-un1t-text mb-1">Contact</Text>
            <Text className="text-base text-un1t-text">
              {task.contact.first_name} {task.contact.last_name}
            </Text>
            <View className="flex-row flex-wrap gap-x-5 mt-1">
              {task.contact.phone && (
                <Pressable onPress={() => Linking.openURL(`tel:${task.contact.phone}`)} accessibilityRole="button" accessibilityLabel={`Call ${task.contact.phone}`} className="min-h-[44px] justify-center">
                  <Text className="text-base font-medium text-un1t-accent">{task.contact.phone}</Text>
                </Pressable>
              )}
              {task.contact.email && (
                <Pressable onPress={() => Linking.openURL(`mailto:${task.contact.email}`)} accessibilityRole="button" accessibilityLabel={`Email ${task.contact.email}`} className="min-h-[44px] justify-center">
                  <Text className="text-base font-medium text-un1t-accent">{task.contact.email}</Text>
                </Pressable>
              )}
            </View>
          </View>
        )}

        {task.completed_at && (
          <Text className="text-[13px] text-un1t-subtle mt-4">
            Completed {studioDateTimeLabel(task.completed_at, zone)}
          </Text>
        )}
      </ScrollView>

      <View className="px-4 pb-8 pt-3 bg-un1t-bg border-t border-un1t-border">
        <Button
          size="lg"
          label={busy ? 'Saving…' : ctaLabel}
          onPress={cycleStatus}
          loading={busy}
          icon={<Ionicons name={task.status === 'done' ? 'refresh' : 'checkmark'} size={20} color={colors.bg} />}
        />
        {task.status !== 'cancelled' && task.status !== 'done' && (
          <Button variant="quietDanger" label="Cancel task" onPress={cancelTask} disabled={busy} className="mt-2" />
        )}
      </View>
    </View>
  )
}

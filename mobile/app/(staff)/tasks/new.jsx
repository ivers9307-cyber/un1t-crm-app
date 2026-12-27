// W1 Tasks — create & assign a task from mobile. Any user with the Tasks
// surface can create one (matches the web, where Tasks isn't manager-
// gated). Assign to yourself (default) or a colleague at the active
// studio. Writes via tasks-api.createTask (direct Supabase, the same RLS
// path the web TasksPage uses). On save it lands on the assignee's "Your
// tasks" list; a self-assigned task shows up on yours immediately.
//
// CARDLENS-M.9 — opened from a contact (params contactId, contactName,
// locationId, studioName) it creates a task ABOUT that person at the contact
// screen's acting studio, through POST /api/activities/tasks, which checks
// both the caller and the contact at that studio. The contact screen only
// offers it where the bundle's `task` flag (that route's rule) is true, so the
// active-studio Tasks gate below is not asked again here.
import { useState, useEffect, useCallback } from 'react'
import { View, ScrollView, Pressable } from 'react-native'
import { Text, TextInput } from '../../../components/ui/Text'
import { Stack, useRouter, useLocalSearchParams } from 'expo-router'
import { useAuth } from '../../../lib/auth-context'
import { sdk } from '../../../lib/sdk'
import { createTask, createContactTask } from '../../../lib/tasks-api'
import { tasksAccessState } from '../../../lib/tasks-access'
import TasksUnavailable, { TasksPending } from '../../../components/TasksUnavailable'
import { isoDate, addDays } from '../../../lib/dates'
import { Button } from '../../../components/ui'
import Notice from '../../../components/ui/Notice'
import { choiceClasses, choiceTextClasses } from '../../../lib/ui-styles'
import BackHeaderLeft from '../../../components/BackHeaderLeft'
import { colors } from '../../../lib/colors'

const PRIORITIES = [
  { key: 'low', label: 'Low' },
  { key: 'medium', label: 'Medium' },
  { key: 'high', label: 'High' },
  { key: 'urgent', label: 'Urgent' },
]

function Pills({ options, value, onChange }) {
  return (
    <View className="flex-row flex-wrap gap-2">
      {options.map(opt => {
        const active = value === opt.key
        return (
          <Pressable
            key={opt.key}
            onPress={() => onChange(opt.key)}
            className={choiceClasses({ active })}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
          >
            <Text className={choiceTextClasses({ active })}>{opt.label}</Text>
          </Pressable>
        )
      })}
    </View>
  )
}

export default function TaskNew() {
  const { activeLocation, profile } = useAuth()
  const router = useRouter()
  const params = useLocalSearchParams()
  const one = (v) => (Array.isArray(v) ? v[0] : v) || null
  const contactId = one(params.contactId)
  const contactName = one(params.contactName)
  const studioName = one(params.studioName)
  // The studio the task files at: the contact screen's acting studio, else
  // the active one (the Tasks tab's own new task).
  const taskLocationId = (contactId && one(params.locationId)) || activeLocation?.id || null

  const [subject, setSubject] = useState('')
  const [assigneeId, setAssigneeId] = useState(profile?.id || null)
  const [priority, setPriority] = useState('medium')
  const [hasDue, setHasDue] = useState(false)
  const [dueDate, setDueDate] = useState(isoDate(new Date()))
  const [colleagues, setColleagues] = useState([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)

  // Colleagues at the active studio for the assignee picker. Any role can
  // list the slim roster (GET /api/staff returns names to everyone), so
  // this works for a regular staff member, not just admins. Best-effort —
  // a failure just leaves "Me" as the only option.
  const loadColleagues = useCallback(async () => {
    const res = await sdk.staff.list()
    if (!res.success) return
    const here = (res.data || []).filter(s =>
      s.id !== profile?.id &&
      (s.profile_locations || []).some(pl => pl.location_id === taskLocationId)
    )
    setColleagues(here)
  }, [profile?.id, taskLocationId])

  useEffect(() => { loadColleagues() }, [loadColleagues])

  const assigneeOptions = [
    { key: profile?.id, label: `${profile?.full_name || 'Me'} · me` },
    ...colleagues.map(s => ({ key: s.id, label: s.full_name || s.email || 'Staff' })),
  ]

  const prettyDue = new Date(dueDate + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
  const today = isoDate(new Date())
  const stepDue = (n) => setDueDate(isoDate(addDays(new Date(dueDate + 'T00:00:00'), n)))

  // C146 — since mig 700 the insert is refused where Contacts is unreadable.
  const access = contactId ? 'allowed' : tasksAccessState(profile, activeLocation)
  const allowed = access === 'allowed'
  const canSave = allowed && !!subject.trim() && !!taskLocationId && !saving

  async function save() {
    if (!canSave) return
    setSaving(true)
    setError(null)
    const fields = { subject, assigneeId, priority, dueDate: hasDue ? dueDate : null }
    const res = contactId
      ? await createContactTask({ ...fields, locationId: taskLocationId, contactId })
      : await createTask({ ...fields, locationId: taskLocationId })
    setSaving(false)
    if (!res.success) { setError(res.error || 'Could not create task'); return }
    router.back()
  }

  if (access === 'pending') return <TasksPending title="New task" />
  if (!allowed) return <TasksUnavailable title="New task" />

  return (
    <View className="flex-1 bg-un1t-bg">
      <Stack.Screen options={{
        title: 'New task',
        headerLeft: () => (contactId
          ? <BackHeaderLeft label="Contact" fallbackHref={`/contacts/${contactId}`} />
          : <BackHeaderLeft label="Tasks" fallbackHref="/tasks" />),
      }} />

      <ScrollView contentContainerClassName="px-4 pb-10" keyboardShouldPersistTaps="handled">
        {error && (
          <Notice tone="rose" className="mb-3">{error}</Notice>
        )}

        {contactId && (
          <Text className="text-[15px] text-un1t-subtle mb-3">
            {`For ${contactName || 'this contact'}${studioName ? `, filed at ${studioName}` : ''}.`}
          </Text>
        )}
        <Text className="text-[15px] font-medium text-un1t-text mb-1.5">Task</Text>
        <TextInput
          value={subject}
          onChangeText={setSubject}
          accessibilityLabel="Task"
          placeholder="What needs doing?"
          placeholderTextColor={colors.subtle}
          multiline
          className="min-h-[46px] rounded-[10px] border border-un1t-border bg-white px-3 py-2 text-base text-un1t-text mb-5"
        />

        <Text className="text-[15px] font-medium text-un1t-text mb-1.5">Assign to</Text>
        <View className="mb-5">
          <Pills options={assigneeOptions} value={assigneeId} onChange={setAssigneeId} />
        </View>

        <Text className="text-[15px] font-medium text-un1t-text mb-1.5">Priority</Text>
        <View className="mb-5">
          <Pills options={PRIORITIES} value={priority} onChange={setPriority} />
        </View>

        <View className="flex-row items-center justify-between mb-1">
          <Text className="text-[15px] font-medium text-un1t-text">Due date</Text>
          <Pressable onPress={() => setHasDue(v => !v)} accessibilityRole="button" accessibilityLabel={hasDue ? 'Clear the due date' : 'Add a due date'} className="min-h-[44px] min-w-[44px] items-end justify-center">
            <Text className="text-base font-medium text-un1t-accent">{hasDue ? 'Clear' : 'Add'}</Text>
          </Pressable>
        </View>
        {hasDue && (
          <View className="flex-row items-center justify-between rounded-[10px] border border-un1t-border bg-white mb-5">
            <Pressable onPress={() => stepDue(-1)} disabled={dueDate <= today} accessibilityRole="button" accessibilityLabel="One day earlier" accessibilityState={{ disabled: dueDate <= today }} className="w-[52px] min-h-[46px] items-center justify-center">
              <Text className={`text-xl ${dueDate <= today ? 'text-un1t-disabled-text' : 'text-un1t-accent'}`}>−</Text>
            </Pressable>
            <Text className="flex-1 text-base font-medium text-un1t-text text-center">{prettyDue}</Text>
            <Pressable onPress={() => stepDue(1)} accessibilityRole="button" accessibilityLabel="One day later" className="w-[52px] min-h-[46px] items-center justify-center">
              <Text className="text-xl text-un1t-accent">+</Text>
            </Pressable>
          </View>
        )}

        <View className="mt-3">
          <Button
            label={saving ? 'Creating…' : 'Create task'}
            onPress={save}
            disabled={!canSave}
            loading={saving}
          />
        </View>
      </ScrollView>
    </View>
  )
}

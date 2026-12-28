// Master-only "View as user" picker. Search-as-you-type list of every
// user in the system; tap one (with optional reason) to start an
// impersonation session. The auth-context's startImpersonation() takes
// care of writing the audit row, persisting the target locally, and
// re-fetching /me so the banner appears immediately on return.
//
// Routed from the More tab via router.push('/impersonate'). Auth gate
// happens here too — if a non-master somehow lands on this screen we
// bounce them back rather than rely on the route being hidden.

import { useState, useEffect, useCallback } from 'react'
import {
  View, FlatList, Pressable, ActivityIndicator,
  KeyboardAvoidingView, Platform, Alert,
} from 'react-native'
import { Text, TextInput } from '../../../components/ui/Text'
import { Ionicons } from '@expo/vector-icons'
import { useRouter, Stack } from 'expo-router'
import { useAuth } from '../../../lib/auth-context'
import { formatRole } from '../../../lib/staff-format'
import { api } from '../../../lib/api'
import { Avatar, Field, ListRow, Notice, Tag } from '../../../components/ui'
import BackHeaderLeft from '../../../components/BackHeaderLeft'
import { colors } from '../../../lib/colors'

export default function ImpersonatePicker() {
  const router = useRouter()
  const { profile, impersonatingFrom, startImpersonation } = useAuth()
  // Real master gate — visible role flips when impersonating, so allow
  // the screen if either the visible role is master OR an impersonation
  // is already active (caller is implicitly a master in that case).
  const isMaster = profile?.role === 'master' || profile?.isMaster || !!impersonatingFrom

  const [query, setQuery] = useState('')
  const [users, setUsers] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [reason, setReason] = useState('')
  const [starting, setStarting] = useState(false)

  // Debounced server-side search. We could do client-side filtering on
  // a fixed initial list, but the route already supports ?q= and pages
  // 50-at-a-time, so let the server do the work. ~250ms of latency
  // between keystrokes is fine on a phone.
  useEffect(() => {
    let active = true
    const t = setTimeout(async () => {
      setLoading(true)
      setError(null)
      const path = query
        ? `/api/mobile/impersonate/users?q=${encodeURIComponent(query)}`
        : '/api/mobile/impersonate/users'
      const res = await api(path)
      if (!active) return
      if (res.success) {
        setUsers(res.users || [])
      } else {
        setError(res.error || 'Failed to load users')
      }
      setLoading(false)
    }, query ? 250 : 0)
    return () => {
      active = false
      clearTimeout(t)
    }
  }, [query])

  const handlePick = useCallback(async (target) => {
    if (starting) return
    setStarting(true)
    try {
      const res = await startImpersonation({
        targetUserId: target.id,
        reason: reason.trim() || null,
      })
      if (res.success) {
        // Pop back to More — the banner will be visible immediately.
        router.back()
      } else {
        Alert.alert('Could not start session', res.error || 'Try again.')
      }
    } finally {
      setStarting(false)
    }
  }, [starting, startImpersonation, reason, router])

  if (!isMaster) {
    return (
      <View className="flex-1 bg-un1t-bg items-center justify-center px-6">
        <Stack.Screen options={{ title: 'View as user', headerLeft: () => <BackHeaderLeft label="More" fallbackHref="/(tabs)/more" /> }} />
        <Text className="text-base text-un1t-subtle text-center">
          Only master accounts can switch into another user's view.
        </Text>
      </View>
    )
  }

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <Stack.Screen options={{ title: 'View as user', headerLeft: () => <BackHeaderLeft label="More" fallbackHref="/(tabs)/more" /> }} />
      <View className="flex-1 bg-un1t-bg">
        {/* Search + reason field */}
        <View className="px-4 pb-4">
          <View className="min-h-[46px] flex-row items-center rounded-[10px] bg-un1t-control pl-3">
            <Ionicons name="search" size={18} color={colors.subtle} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              accessibilityLabel="Search by name or email"
              placeholder="Search by name or email"
              placeholderTextColor={colors.subtle}
              autoCapitalize="none"
              autoCorrect={false}
              className="min-h-[44px] flex-1 px-2 py-0 text-[14px] text-un1t-text"
            />
            {query.length > 0 && (
              <Pressable onPress={() => setQuery('')} accessibilityRole="button" accessibilityLabel="Clear search" className="h-[44px] w-[44px] items-center justify-center">
                <Ionicons name="close-circle" size={20} color={colors.subtle} />
              </Pressable>
            )}
          </View>

          <Field label="Reason (optional)" className="mt-3">
            {(controlProps) => (
              <TextInput
                {...controlProps}
                value={reason}
                onChangeText={setReason}
                placeholder="e.g. checking a missing schedule"
                placeholderTextColor={colors.subtle}
                className="min-h-[46px] rounded-[10px] border border-un1t-border bg-un1t-bg px-3 py-2 text-[14px] text-un1t-text"
                maxLength={500}
              />
            )}
          </Field>
        </View>

        {/* Results */}
        {loading ? (
          <View className="flex-1 items-center justify-center">
            <ActivityIndicator color={colors.accent} />
          </View>
        ) : error ? (
          <Notice tone="rose" className="mx-4">{error}</Notice>
        ) : users.length === 0 ? (
          <View className="px-6 py-8 items-center">
            <Text className="text-center text-[15px] text-un1t-subtle">
              {query ? 'No matches' : 'No users to show'}
            </Text>
          </View>
        ) : (
          <FlatList
            data={users}
            keyExtractor={u => u.id}
            renderItem={({ item }) => (
              <ListRow
                onPress={() => handlePick(item)}
                disabled={starting}
                accessibilityLabel={`View as ${item.full_name || item.email}, ${formatRole(item.role)}${item.active ? '' : ', inactive'}`}
                accessibilityState={{ disabled: starting }}
                className="px-4"
                left={<Avatar name={item.full_name || item.email} />}
                title={(
                  <Text className="text-base font-semibold text-un1t-text" numberOfLines={1}>
                    {item.full_name || item.email}
                  </Text>
                )}
                detail={(
                  <>
                    <Text className="mt-0.5 text-[15px] text-un1t-subtle" numberOfLines={1}>{item.email}</Text>
                    <Text className="text-[15px] text-un1t-subtle" numberOfLines={2}>
                      {formatRole(item.role)}
                      {item.locations.length > 0 && ` · ${item.locations.join(', ')}`}
                    </Text>
                  </>
                )}
                tags={item.active ? null : <Tag tone="neutral">Inactive</Tag>}
              />
            )}
          />
        )}

        {starting && (
          <View className="absolute inset-0 bg-black/60 items-center justify-center">
            <ActivityIndicator color={colors.bg} />
            <Text className="mt-2 text-[15px] text-white">Switching view…</Text>
          </View>
        )}
      </View>
    </KeyboardAvoidingView>
  )
}

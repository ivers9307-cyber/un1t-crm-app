// W1 — contacts search + directory (read). Gated by canMobile(contacts).
// Type to search the member directory (name / phone / email); an empty
// query shows the most-recent contacts. Tap a row to open the detail.
import { useState, useCallback, useEffect } from 'react'
import { View, ScrollView, Pressable, ActivityIndicator } from 'react-native'
import { Text, TextInput } from '../../../components/ui/Text'
import { Stack, useRouter } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { useAuth } from '../../../lib/auth-context'
import { canMobile } from '../../../lib/permissions'
import { searchContacts, prettyStage, contactDisplayName } from '../../../lib/contacts-api'
import { Avatar, ListRow, Notice, SectionTitle } from '../../../components/ui'
import BackHeaderLeft from '../../../components/BackHeaderLeft'
import { colors } from '../../../lib/colors'

export default function ContactsIndex() {
  const { profile, activeLocation } = useAuth()
  const router = useRouter()
  const canView = canMobile(profile, 'contacts', activeLocation)

  const [query, setQuery] = useState('')
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  const run = useCallback(async (q) => {
    if (!activeLocation?.id) return
    setError(null)
    const res = await searchContacts({ locationId: activeLocation.id, query: q })
    if (!res.success) { setError(res.error || 'Search failed'); setRows([]); return }
    setRows(res.data)
  }, [activeLocation?.id])

  // Debounce search as the operator types (empty query → recent contacts).
  useEffect(() => {
    if (!canView) { setLoading(false); return }
    setLoading(true)
    const t = setTimeout(() => { run(query).finally(() => setLoading(false)) }, 280)
    return () => clearTimeout(t)
  }, [query, canView, run])

  return (
    <View className="flex-1 bg-un1t-bg">
      <Stack.Screen options={{ title: 'Contacts', headerLeft: () => <BackHeaderLeft label="More" fallbackHref="/(tabs)/more" /> }} />

      {!canView ? (
        <View className="items-center px-6 py-16">
          <Text className="text-base font-semibold text-un1t-text">Not available</Text>
          <Text className="mt-1 text-center text-[15px] text-un1t-subtle">Contacts isn’t enabled for your account here.</Text>
        </View>
      ) : (
        <>
          <View className="px-4 pb-3">
            <View className="min-h-[46px] flex-row items-center rounded-[10px] bg-un1t-control pl-3">
              <Ionicons name="search" size={18} color={colors.subtle} />
              <TextInput
                value={query}
                onChangeText={setQuery}
                placeholder="Search name, phone or email"
                placeholderTextColor={colors.subtle}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="search"
                accessibilityLabel="Search contacts"
                className="min-h-[44px] flex-1 px-2 py-0 text-[14px] text-un1t-text"
              />
              {query.length > 0 && (
                <Pressable onPress={() => setQuery('')} accessibilityRole="button" accessibilityLabel="Clear search" className="h-[44px] w-[44px] items-center justify-center">
                  <Ionicons name="close-circle" size={20} color={colors.subtle} />
                </Pressable>
              )}
            </View>
          </View>

          <ScrollView contentContainerClassName="pb-10" keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
            {error && (
              <Notice tone="rose" className="mx-4 mb-3">{error}</Notice>
            )}

            {loading ? (
              <View className="py-10 items-center"><ActivityIndicator color={colors.accent} /></View>
            ) : rows.length === 0 ? (
              <Text className="px-6 py-10 text-center text-[15px] text-un1t-subtle">
                {query.trim() ? 'No matching contacts.' : 'No contacts at this studio yet.'}
              </Text>
            ) : (
              <>
                {!query.trim() && (
                  <SectionTitle className="mt-1 mb-2 px-4">Recent</SectionTitle>
                )}
                {rows.map(c => (
                  <ListRow
                    key={c.id}
                    onPress={() => router.push(`/contacts/${c.id}`)}
                    className="px-4"
                    left={<Avatar name={contactDisplayName(c)} />}
                    title={<Text className="text-base font-semibold text-un1t-text" numberOfLines={1}>{contactDisplayName(c)}</Text>}
                    detail={(c.phone || c.pipeline_stage_slug) ? (
                      <Text className="mt-0.5 text-[15px] text-un1t-subtle" numberOfLines={1}>
                        {[c.phone, prettyStage(c.pipeline_stage_slug)].filter(Boolean).join(' · ')}
                      </Text>
                    ) : null}
                  />
                ))}
              </>
            )}
          </ScrollView>
        </>
      )}
    </View>
  )
}

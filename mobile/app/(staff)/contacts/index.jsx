// W1 — contacts search + directory. Gated by canMobile(contacts).
// Type to search the member directory (name / phone / email); an empty
// query shows the most-recent contacts. Tap a row to open the detail.
//
// MOBILE-CONTACTS.1 — adding a contact starts here: a + in the header, and
// "Add as a new contact" under a search that found nobody (the term goes with
// it, so the form opens with the name or number already typed). Both show
// only when the SERVER said this person may add a contact at this studio: the
// search answer's `canCreate` is POST /api/contacts's own decision there. The
// screen never works that out from the profile's role.
import { useState, useCallback, useEffect, useRef } from 'react'
import { View, Text, ScrollView, Pressable, TextInput, ActivityIndicator } from 'react-native'
import { Stack, useRouter, useFocusEffect } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { useAuth } from '../../../lib/auth-context'
import { canMobile } from '../../../lib/permissions'
import { searchContacts, prettyStage, contactDisplayName } from '../../../lib/contacts-api'
import BackHeaderLeft from '../../../components/BackHeaderLeft'

export default function ContactsIndex() {
  const { profile, activeLocation } = useAuth()
  const router = useRouter()
  const canView = canMobile(profile, 'contacts', activeLocation)

  const [query, setQuery] = useState('')
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  // MOBILE-CONTACTS.1 — may this person add a contact here? The last search
  // answer says; false until one arrives, and again when the studio changes.
  const [canCreate, setCanCreate] = useState(false)
  useEffect(() => { setCanCreate(false) }, [activeLocation?.id])
  // Each search takes a number, and only the newest one's answer is shown.
  // Without it a slow answer for "ann" could land after the box says "anna"
  // and be drawn as anna's result: harmless for a list, but "nobody found,
  // add them" must be about the term on screen.
  const searchSeq = useRef(0)
  // What the rows on screen answer (studio + term), so coming back to the
  // screen can ask again without blanking a list that is still right.
  const shownFor = useRef(null)
  const [refreshing, setRefreshing] = useState(false)
  // Coming back from the add or edit form, or from a contact, the same search
  // is asked again: the person just added is in the list instead of still
  // being offered as "nobody found", and an edited name shows as saved.
  const [returns, setReturns] = useState(0)
  const firstFocus = useRef(true)
  useFocusEffect(useCallback(() => {
    if (firstFocus.current) { firstFocus.current = false; return }
    setReturns((n) => n + 1)
  }, []))

  // Answers 'shown' (rows drawn), 'failed' (the error is drawn) or 'stale' (a
  // newer search has started; nothing was drawn).
  const run = useCallback(async (q, mine) => {
    if (!activeLocation?.id) return 'failed'
    setError(null)
    const res = await searchContacts({ locationId: activeLocation.id, query: q })
    if (mine !== searchSeq.current) return 'stale'
    if (!res.success) { setError(res.error || 'Search failed'); setRows([]); return 'failed' }
    setRows(res.data)
    setCanCreate(res.canCreate === true)
    return 'shown'
  }, [activeLocation?.id])

  // Debounce search as the operator types (empty query → recent contacts).
  // The spinner stays up until the NEWEST search has answered. A return to
  // the screen with the same term keeps the rows up and refreshes behind them.
  useEffect(() => {
    if (!canView) { setLoading(false); return undefined }
    const asked = `${activeLocation?.id || ''}\n${query}`
    const quiet = shownFor.current === asked
    if (quiet) setRefreshing(true)
    else setLoading(true)
    const mine = ++searchSeq.current
    const settle = (outcome) => {
      if (outcome === 'stale') return
      // Only rows that were really drawn can be refreshed behind; after a
      // failure the next search shows its spinner again.
      shownFor.current = outcome === 'shown' ? asked : null
      setLoading(false)
      setRefreshing(false)
    }
    const t = setTimeout(() => {
      run(query, mine).then(settle).catch(() => settle(mine === searchSeq.current ? 'failed' : 'stale'))
    }, quiet ? 0 : 280)
    return () => clearTimeout(t)
  }, [query, canView, run, returns, activeLocation?.id])

  const term = query.trim()
  // Offered only under a search that really answered "nobody": not while one
  // is running or being asked again, and not when it failed (a failed search
  // has found nothing out).
  const offerAdd = canCreate && !loading && !refreshing && !error && rows.length === 0 && term.length > 0

  return (
    <View className="flex-1 bg-un1t-bg">
      <Stack.Screen
        options={{
          title: 'Contacts',
          headerLeft: () => <BackHeaderLeft label="More" fallbackHref="/(tabs)/more" />,
          headerRight: () => (canView && canCreate ? (
            <Pressable onPress={() => router.push('/contacts/new')} hitSlop={8} accessibilityRole="button" accessibilityLabel="Add a contact">
              <Ionicons name="add" size={26} color="#1E293B" />
            </Pressable>
          ) : null),
        }}
      />

      {!canView ? (
        <View className="py-16 items-center px-6">
          <Text className="text-base font-semibold text-un1t-text mt-3">Not available</Text>
          <Text className="text-xs text-un1t-subtle text-center mt-1">Contacts isn’t enabled for your account here.</Text>
        </View>
      ) : (
        <>
          <View className="px-4 pt-3 pb-2">
            <View className="flex-row items-center rounded-xl border border-un1t-border bg-white px-3">
              <Ionicons name="search" size={16} color="#94A3B8" />
              <TextInput
                value={query}
                onChangeText={setQuery}
                placeholder="Search name, phone or email"
                placeholderTextColor="#94A3B8"
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="search"
                className="flex-1 py-2.5 px-2 text-un1t-text"
              />
              {query.length > 0 && (
                <Pressable onPress={() => setQuery('')} hitSlop={8} accessibilityRole="button" accessibilityLabel="Clear search">
                  <Ionicons name="close-circle" size={16} color="#94A3B8" />
                </Pressable>
              )}
            </View>
          </View>

          <ScrollView contentContainerClassName="px-4 pb-10" keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
            {error && (
              <View className="bg-red-500/10 border border-red-500/30 rounded-xl p-3 mb-3">
                <Text className="text-red-500 text-sm">{error}</Text>
              </View>
            )}

            {loading ? (
              <View className="py-10 items-center"><ActivityIndicator /></View>
            ) : rows.length === 0 ? (
              <>
                <Text className="text-center text-un1t-subtle py-10 px-6 text-sm">
                  {term ? 'No matching contacts.' : 'No contacts at this studio yet.'}
                </Text>
                {offerAdd && (
                  <Pressable
                    onPress={() => router.push({ pathname: '/contacts/new', params: { q: term } })}
                    className="flex-row items-center rounded-2xl border border-un1t-border bg-white px-4 py-3 active:bg-un1t-surface"
                    accessibilityRole="button"
                    accessibilityLabel={`Add ${term} as a new contact`}
                  >
                    <Ionicons name="person-add-outline" size={20} color="#1E293B" />
                    <View className="flex-1 min-w-0 ml-3">
                      <Text className="text-base font-semibold text-un1t-text">Add as a new contact</Text>
                      <Text className="text-xs text-un1t-subtle mt-0.5" numberOfLines={1}>{term}</Text>
                    </View>
                    <Ionicons name="chevron-forward" size={16} color="#94A3B8" />
                  </Pressable>
                )}
              </>
            ) : (
              <>
                {!query.trim() && (
                  <Text className="text-[11px] font-semibold uppercase tracking-wider text-un1t-subtle px-1 mb-2">Recent</Text>
                )}
                {rows.map(c => (
                  <Pressable
                    key={c.id}
                    onPress={() => router.push(`/contacts/${c.id}`)}
                    className="rounded-2xl border border-un1t-border bg-white px-4 py-3 mb-2 active:bg-un1t-surface"
                  >
                    <Text className="text-base font-semibold text-un1t-text" numberOfLines={1}>{contactDisplayName(c)}</Text>
                    {(c.phone || c.pipeline_stage_slug) && (
                      <Text className="text-xs text-un1t-subtle mt-0.5" numberOfLines={1}>
                        {[c.phone, prettyStage(c.pipeline_stage_slug)].filter(Boolean).join(' · ')}
                      </Text>
                    )}
                  </Pressable>
                ))}
              </>
            )}
          </ScrollView>
        </>
      )}
    </View>
  )
}

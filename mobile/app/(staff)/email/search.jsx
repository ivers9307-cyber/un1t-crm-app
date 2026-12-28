// Mail search — the full-screen query surface (MOBILE-MAIL-SEARCH.1,
// mockup §03). Pushed from the inbox's search field; the whole screen IS the
// query: autofocused field + Cancel up top, dense MailRow results below, the
// scope stated in words between them.
//
// THIN BY CONTRACT. Every branchable decision — the 300ms debounce, which
// response may land, what a failure reads as, the scope-line copy, which
// characters of a subject get the ink mark — lives in lib/mail-search.js,
// where vitest + mutation testing can reach it (mobile screens have no render
// harness). This file owns a TextInput, a FlatList, and the wiring.
//
// SCOPE: listMail is called with { q } and NO view param, which makes the
// route scan every view at once — a folder is not a filing cabinet, so
// archived answers surface too, wearing their Archived chip (MailRow renders
// it off row.status; nothing here has to ask). searchPartial arrives when the
// server truncated its scan, and the scope line says so instead of pretending
// completeness.
//
// MAIL-ALLLOC.1: the Mail tab hands its LOCATION scope over as route params.
// All mode fans one listMail({ q }) out per readable studio client-side
// (mail-search.js createFanOutSearch) and renders results grouped by studio
// — a failed studio's section shows the error state, the others still
// render. A studio scope, or absent/broken params (a deep link), is exactly
// today's single-location search.
//
// THE ERROR STATE IS NOT AN EMPTY STATE (mockup §06, the house rule): a
// failed search keeps whatever results were already showing, paints the
// failure as a failure, and offers a retry. "No mail matches" renders only
// when the server actually answered.

import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import {
  View, FlatList, SectionList, Pressable, ActivityIndicator,
} from 'react-native'
import { Text, TextInput } from '../../../components/ui/Text'
import { Stack, useRouter, useLocalSearchParams } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { useAuth } from '../../../lib/auth-context'
import { canMobile } from '../../../lib/permissions'
import { listMail } from '../../../lib/email-api'
import MailRow from '../../../components/MailRow'
import Notice from '../../../components/ui/Notice'
import { useTopInset } from '../../../components/TopInset'
import {
  initialSearchState, createMailSearchController,
  searchScopeLine, noMatchesCopy, SEARCH_ERROR_COPY,
  createFanOutSearch, groupedSearchDisplay, groupedScopeLine, searchSectionHeader,
} from '../../../lib/mail-search'
import { parseScopeParams, sectionUnavailableCopy } from '../../../lib/mail-digest'
import { colors } from '../../../lib/colors'

export default function MailSearch() {
  const { profile, activeLocation } = useAuth()
  const router = useRouter()
  const top = useTopInset()
  const params = useLocalSearchParams()
  // The raw text is the input's own; the controller trims/debounces its copy.
  const [text, setText] = useState('')
  const [state, setState] = useState(initialSearchState())
  const controllerRef = useRef(null)

  // Same re-check as the Mail tab: this route is only pushed from a gated
  // screen, but a stale deep link must read as "not enabled", not as a
  // search box where every request 403s.
  const canEmail = canMobile(profile, 'email_inbox', activeLocation)

  // MAIL-ALLLOC.1 — the Mail tab hands its scope over as route params
  // (mail-digest.js buildScopeParams). All mode fans one listMail({ q }) out
  // per readable studio and groups the results; a studio scope (or no/broken
  // params — the deep-link case) is exactly today's single-location search.
  // Memoised on the raw strings so the controller effect below sees a stable
  // scope object rather than re-arming per render.
  const scopeRaw = typeof params?.scope === 'string' ? params.scope : ''
  const locsRaw = typeof params?.locs === 'string' ? params.locs : ''
  const activeLocationId = activeLocation?.id
  const scope = useMemo(
    () => parseScopeParams({ scope: scopeRaw, locs: locsRaw }, activeLocationId),
    [scopeRaw, locsRaw, activeLocationId],
  )
  const grouped = scope.mode === 'all'
  const locationId = grouped ? null : scope.locationId
  const scopeLocations = scope.locations || null

  useEffect(() => {
    if (!canEmail || (!grouped && !locationId)) return undefined
    const controller = createMailSearchController({
      search: grouped
        ? createFanOutSearch({
            locations: scopeLocations,
            searchOne: (id, q) => listMail(id, { q }),
          })
        : (q) => listMail(locationId, { q }),
      onState: setState,
    })
    controllerRef.current = controller
    return () => {
      controller.dispose()
      controllerRef.current = null
    }
  }, [grouped, locationId, scopeLocations, canEmail])

  const onChangeText = useCallback((t) => {
    setText(t)
    controllerRef.current?.setQuery(t)
  }, [])

  // The keyboard's Search key skips whatever is left of the debounce.
  const onSubmit = useCallback(() => {
    controllerRef.current?.retry()
  }, [])

  // Grouped mode reads state.rows as SECTIONS (the fan-out's data shape);
  // both verdicts come from the lib so the two modes cannot drift.
  const display = grouped ? groupedSearchDisplay(state) : null
  const scopeLine = grouped ? groupedScopeLine(state) : searchScopeLine(state)
  const showEmpty = state.phase === 'results'
    && (grouped ? (display.allEmpty && !display.anyFailed) : state.rows.length === 0)
  const empty = showEmpty ? noMatchesCopy(state.query) : null

  return (
    <View className="flex-1 bg-un1t-bg" style={{ paddingTop: top }}>
      <Stack.Screen options={{ headerShown: false }} />

      {/* The query bar — active field + Cancel, over a hairline. */}
      <View className="flex-row items-center px-4 pb-2 pt-1 border-b border-un1t-border">
        <View className="flex-1 min-h-[46px] flex-row items-center rounded-[10px] bg-un1t-control px-3">
          <Ionicons name="search" size={18} color={colors.subtle} style={{ marginRight: 8 }} />
          <TextInput
            className="flex-1 min-h-[44px] text-[14px] text-un1t-text py-0"
            value={text}
            onChangeText={onChangeText}
            onSubmitEditing={onSubmit}
            placeholder="Search mail"
            placeholderTextColor={colors.subtle}
            autoFocus
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            clearButtonMode="while-editing"
            accessibilityLabel="Search mail"
          />
        </View>
        <Pressable onPress={() => router.back()} hitSlop={8} accessibilityRole="button" className="ml-3 min-h-[44px] justify-center active:opacity-60">
          <Text className="text-base font-medium text-un1t-accent">Cancel</Text>
        </Pressable>
      </View>

      {!canEmail ? (
        <View className="flex-1 items-center justify-center px-8">
          <Ionicons name="mail-outline" size={32} color={colors.subtle} />
          <Text className="text-[15px] text-un1t-subtle mt-2 text-center">
            Mail isn’t enabled for you at this location.
          </Text>
        </View>
      ) : (
        <>
          {/* The scope, stated — "4 conversations · all views", and the
              truncation admission when the scan was partial. */}
          {scopeLine ? (
            <Text className="px-4 py-2 text-[13px] text-un1t-subtle">
              {scopeLine}
            </Text>
          ) : null}

          {/* A failure is a failure — never an empty state. Results already
              on screen stay listed underneath the banner. */}
          {state.phase === 'error' ? (
            <Notice
              tone="rose"
              className="mx-4 my-3"
              title={SEARCH_ERROR_COPY.title}
              onAction={() => controllerRef.current?.retry()}
              actionLabel={SEARCH_ERROR_COPY.retry}
            >
              {SEARCH_ERROR_COPY.body}
            </Notice>
          ) : null}

          {state.phase === 'idle' ? (
            <View className="items-center px-10 pt-16">
              <Ionicons name="search-outline" size={32} color={colors.subtle} />
              <Text className="text-[15px] text-un1t-subtle mt-2 text-center">
                Search names, subjects or any words. Archived mail is included.
              </Text>
            </View>
          ) : state.phase === 'searching' && state.rows.length === 0 ? (
            <View className="items-center pt-16">
              <ActivityIndicator color={colors.accent} />
            </View>
          ) : showEmpty ? (
            <View className="items-center px-10 pt-16">
              <Ionicons name="mail-open-outline" size={32} color={colors.subtle} />
              <Text className="text-base font-semibold text-un1t-text mt-2 text-center">
                {empty.title}
              </Text>
              <Text className="text-[15px] text-un1t-subtle mt-1 text-center">
                {empty.body}
              </Text>
            </View>
          ) : grouped ? (
            /* MAIL-ALLLOC.1 — All-mode results, grouped by studio under the
               same section furniture as the All-mode inbox, uncapped per
               section. A failed studio's section shows the error state (and
               a retry); the others still render. A healthy studio with no
               matches drops out (groupedSearchDisplay) — unlike the inbox
               digest, an empty search section says nothing worth a header. */
            <SectionList
              sections={display.sections.map(s => ({ ...s, key: s.location_id, data: s.rows }))}
              keyExtractor={(row) => String(row.id)}
              stickySectionHeadersEnabled
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              contentContainerClassName="pb-16"
              renderSectionHeader={({ section }) => {
                const header = searchSectionHeader(section)
                return (
                  <View className="bg-un1t-surface border-b border-un1t-border px-4 py-2 flex-row items-center justify-between gap-3">
                    <Text className="flex-1 text-[15px] font-semibold text-un1t-text" numberOfLines={1} accessibilityRole="header">
                      {header.title}
                    </Text>
                    {header.detail ? (
                      <Text className="text-[13px] text-un1t-subtle">{header.detail}</Text>
                    ) : null}
                  </View>
                )
              }}
              renderSectionFooter={({ section }) => {
                if (!section.failed) return null
                const copy = sectionUnavailableCopy(section.name)
                return (
                  <View className="px-4 py-2 border-b border-un1t-border bg-tone-rose flex-row items-center">
                    <Text className="text-[15px] text-tone-rose-ink flex-1">{copy.text}</Text>
                    <Pressable
                      onPress={() => controllerRef.current?.retry()}
                      hitSlop={8}
                      accessibilityRole="button"
                      className="min-h-[44px] justify-center ml-3"
                    >
                      <Text className="text-[15px] font-semibold text-tone-rose-ink underline">{copy.retry}</Text>
                    </Pressable>
                  </View>
                )
              }}
              renderItem={({ item }) => (
                <MailRow
                  row={item}
                  highlight={state.query}
                  onPress={() => router.push(`/email/${item.id}`)}
                />
              )}
            />
          ) : (
            <FlatList
              data={state.rows}
              keyExtractor={(row) => String(row.id)}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              contentContainerClassName="pb-16"
              renderItem={({ item }) => (
                // Bare MailRow — no swipe wrapper here (gestures belong to the
                // inbox); a search result opens the thread exactly like an
                // inbox row. `highlight` carries the query for the subject's
                // ink marks (splitHighlight in lib/mail-search.js).
                <MailRow
                  row={item}
                  highlight={state.query}
                  onPress={() => router.push(`/email/${item.id}`)}
                />
              )}
            />
          )}
        </>
      )}
    </View>
  )
}

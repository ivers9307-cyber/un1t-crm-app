// Pipeline tab — Funnel | Off funnel views (FUNNEL-M.1, web parity).
//
// Web equivalent is the tabbed kanban (src/app/pipeline/page.js +
// PipelineViewSwitcher). On mobile the two views map to a segmented
// Tabs switcher; within a view we render a horizontal stage strip with
// open-deal counts as badges, and the list of open deals for the
// selected stage below it.
//
//   Funnel      — the 5 journey stages in order (new_lead → first_class
//                 → second_class → trial_done → converted).
//   Off funnel  — the parked piles, grouped exactly like web columns:
//                 Member / Class Pack (a first-class group, FUNNEL.3) /
//                 ClassPass / Cold / Dormant.
//
// The split comes from shared/pipeline-classifier's splitStagesByFunnel
// (is_dormant on the non-archived stage rows) — same source of truth as
// the web board. Stage placement stays read-only on mobile (classifier-
// derived); the only pipeline action is the Cold toggle on deal detail.
//
// PIPE3.10 — a studio can run several boards (Stillorgan: Acquisition, €39
// Trial, Programmes). The tab lists them from `pipelines` (listPipelines, the
// web board's tab row) and reads the chosen board's stages
// (listStagesForPipeline); with one board the row is not drawn. A studio whose
// only board is disabled (CCF Autos) keeps today's primary-board read, so its
// screen is unchanged. The Funnel / Off funnel row is drawn only when the board
// has an off-funnel pile: the two claim boards share the acquisition board's.
//
// Tapping a deal opens its detail screen. Pull-to-refresh re-fetches.

import { useState, useEffect, useCallback, useMemo } from 'react'
import {
  View, ScrollView, Pressable, RefreshControl,
  ActivityIndicator, useWindowDimensions,
} from 'react-native'
import { Text } from '../../../components/ui/Text'
import { useRouter, useFocusEffect } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { useAuth } from '../../../lib/auth-context'
import { listStages, listPipelines, listStagesForPipeline, listDealsByStage, countOpenDealsForStage } from '../../../lib/pipeline-api'
import { splitStagesByFunnel } from 'shared/pipeline-classifier'
import { prettyStage } from '../../../lib/contacts-api'
import { stageTone } from '../../../lib/stage-tone'
import { Avatar, Notice, Tabs, TAG_TONES } from '../../../components/ui'
import TabletConstrained from '../../../components/TabletConstrained'
import { colors } from '../../../lib/colors'

// One stage of the board: its open cards and its name. The chosen one has a
// ring, and says so to a screen reader.
function StageTile({ stage, count, tone, selected, fills, onPress }) {
  const look = TAG_TONES[tone]
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="tab"
      accessibilityLabel={`${stage.name}, ${count.toLocaleString()} open`}
      accessibilityState={{ selected }}
      className={`min-h-[60px] items-center justify-center rounded-xl py-2 active:opacity-70 ${fills ? 'px-1' : 'min-w-[102px] px-3'} ${look.box}`}
      style={{
        borderWidth: 2,
        borderColor: selected ? colors.tone[tone].ink : colors.tone[tone].bg,
        ...(fills ? { flexGrow: 1, flexShrink: 1 } : null),
      }}
    >
      <Text className={`text-xl font-bold ${look.text}`} style={{ fontVariant: ['tabular-nums'] }}>{count.toLocaleString()}</Text>
      <Text className={`text-center text-[13px] font-semibold ${look.text}`}>{stage.name}</Text>
    </Pressable>
  )
}

function ViewSwitch({ tabs, value, onChange }) {
  return (
    <View className="mx-4 mb-3 flex-row gap-[3px] rounded-xl bg-un1t-control p-[3px]" accessibilityRole="tablist">
      {tabs.map((t) => {
        const active = t.key === value
        return (
          <Pressable
            key={t.key}
            onPress={() => onChange(t.key)}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            className={`min-h-[44px] flex-1 items-center justify-center rounded-[9px] px-2 py-1 ${active ? 'bg-un1t-bg' : ''}`}
          >
            <Text className={`text-center text-[15px] ${active ? 'font-semibold text-un1t-text' : 'font-medium text-un1t-subtle'}`}>{t.label}</Text>
          </Pressable>
        )
      })}
    </View>
  )
}

function DealRow({ deal, onPress }) {
  const c = deal.contacts
  const name = c?.name || [c?.first_name, c?.last_name].filter(Boolean).join(' ') || 'Unknown'
  const sub = prettyStage(c?.pipeline_stage_slug) || c?.email || c?.phone || ''
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      className="min-h-[64px] flex-row items-center gap-3 border-t border-un1t-border px-4 py-3 active:bg-un1t-surface"
    >
      <Avatar name={name} />
      <View className="flex-1">
        <Text className="text-base font-semibold text-un1t-text" numberOfLines={2}>{deal.title}</Text>
        {/* A card is usually titled with the person's name: say it once. */}
        <Text className="mt-0.5 text-[15px] text-un1t-subtle" numberOfLines={1}>
          {[name === deal.title ? null : name, sub].filter(Boolean).join(' · ')}
        </Text>
      </View>
      {deal.value > 0 && (
        <Text className="text-base font-semibold text-un1t-text" style={{ fontVariant: ['tabular-nums'] }}>€{deal.value}</Text>
      )}
      <Ionicons name="chevron-forward" size={18} color={colors.subtle} />
    </Pressable>
  )
}

export default function Pipeline() {
  const { activeLocation } = useAuth()
  const router = useRouter()
  const { width, fontScale } = useWindowDimensions()
  const [boards, setBoards] = useState([])
  const [boardId, setBoardId] = useState(null)
  const [stages, setStages] = useState([])
  const [counts, setCounts] = useState({})
  const [view, setView] = useState('funnel')          // 'funnel' | 'off_funnel'
  const [selectedId, setSelectedId] = useState(null)
  const [deals, setDeals] = useState([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(null)

  // Same split the web board renders as its two tabs.
  const { funnel, offFunnel } = useMemo(() => splitStagesByFunnel(stages), [stages])
  const viewStages = view === 'off_funnel' ? offFunnel : funnel

  // Keep the selected stage inside the active view — on first load and
  // whenever the view flips, fall back to the view's first stage.
  useEffect(() => {
    if (viewStages.length === 0) {
      if (selectedId !== null) setSelectedId(null)
      return
    }
    if (!viewStages.some((s) => s.id === selectedId)) {
      setSelectedId(viewStages[0].id)
    }
  }, [viewStages, selectedId])

  // Load stages + per-stage open-deal counts. Counts are HEAD count
  // queries (no rows) — the off-funnel piles hold thousands of deals
  // and a full select is silently capped at 1,000, so fetching lists
  // just to .length them was both heavy and wrong.
  // PIPE3.10 — the studio's enabled boards; the first (display_order) is the
  // default, and a board the user already picked is kept while it still exists.
  const fetchBoards = useCallback(async () => {
    if (!activeLocation) return []
    const res = await listPipelines(activeLocation.id)
    const list = res.success && Array.isArray(res.data) ? res.data : []
    setBoards(list)
    setBoardId((cur) => (list.some((p) => p.id === cur) ? cur : (list[0]?.id ?? null)))
    return list
  }, [activeLocation])

  const fetchStages = useCallback(async () => {
    if (!activeLocation) return
    setError(null)
    // PIPE3.10 — a chosen board reads its own stages; no board (the pipelines
    // read failed, or the studio's only board is disabled) keeps the
    // primary-board read, exactly today's screen.
    const res = boardId ? await listStagesForPipeline(boardId) : await listStages(activeLocation.id)
    if (!res.success) {
      setError(res.error || 'Failed to load stages')
      return
    }
    const all = res.data || []
    setStages(all)

    const countResults = await Promise.all(
      all.map((s) => countOpenDealsForStage(s.id, activeLocation.id))
    )
    const cMap = {}
    countResults.forEach((r, i) => {
      cMap[all[i].id] = r.success ? r.count : 0
    })
    setCounts(cMap)
  }, [activeLocation, boardId])

  const fetchDealsForStage = useCallback(async () => {
    if (!selectedId || !activeLocation) {
      setDeals([])
      return
    }
    const res = await listDealsByStage(selectedId, activeLocation.id)
    setDeals(res.success ? res.data || [] : [])
  }, [selectedId, activeLocation])

  useEffect(() => {
    fetchBoards()
  }, [fetchBoards])

  useEffect(() => {
    setLoading(true)
    fetchStages().finally(() => setLoading(false))
  }, [fetchStages])

  // PIPE3.10 — switching board resets the view and the selected stage.
  function pickBoard(id) {
    if (id === boardId) return
    setBoardId(id)
    setView('funnel')
    setSelectedId(null)
  }

  useEffect(() => {
    fetchDealsForStage()
  }, [fetchDealsForStage])

  // Re-fetch on tab focus so stage counts + the open-deal list reflect
  // changes made elsewhere (web kanban, or a "View as user" switch) without
  // a manual pull-to-refresh.
  useFocusEffect(useCallback(() => {
    fetchBoards()
    fetchStages()
    fetchDealsForStage()
  }, [fetchBoards, fetchStages, fetchDealsForStage]))

  async function onRefresh() {
    setRefreshing(true)
    await Promise.all([fetchBoards(), fetchStages(), fetchDealsForStage()])
    setRefreshing(false)
  }

  // View badges mirror the web tab counts: total open deals per pile.
  const sumCounts = (list) => list.reduce((n, s) => n + (counts[s.id] || 0), 0)
  const viewTabs = [
    { key: 'funnel', label: `Funnel (${sumCounts(funnel).toLocaleString()})` },
    { key: 'off_funnel', label: `Off funnel (${sumCounts(offFunnel).toLocaleString()})` },
  ]

  const fills = viewStages.length <= 4 && width / fontScale >= 340
  const stageTiles = viewStages.map((s, i) => (
    <StageTile
      key={s.id}
      stage={s}
      count={counts[s.id] || 0}
      tone={stageTone(i, viewStages.length)}
      selected={selectedId === s.id}
      fills={fills}
      onPress={() => setSelectedId(s.id)}
    />
  ))

  if (loading) {
    return (
      <View className="flex-1 bg-un1t-bg items-center justify-center">
        <ActivityIndicator color={colors.accent} />
      </View>
    )
  }

  return (
    <TabletConstrained className="flex-1 bg-un1t-bg">
      <ScrollView
        contentContainerClassName="pb-24"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />}
      >
        {error ? (
          <Notice tone="rose" className="mx-4 mb-3">{error}</Notice>
        ) : null}

        {/* PIPE3.10 — board row (web PipelineViewSwitcher parity): only when the studio runs more than one board */}
        {boards.length > 1 ? (
          <View className="mb-3 px-2">
            <Tabs tabs={boards.map((p) => ({ key: p.id, label: p.name }))} value={boardId} onChange={pickBoard} />
          </View>
        ) : null}

        {/* Funnel | Off funnel switcher (web PipelineViewSwitcher parity); a board with no off-funnel pile has one view */}
        {offFunnel.length > 0 ? (
          <ViewSwitch tabs={viewTabs} value={view} onChange={setView} />
        ) : null}

        {/* Stage strip: only the active view's stages. Up to four fill the
            width; more, or large text on a small phone, scroll sideways. */}
        {fills ? (
          <View className="flex-row gap-1.5 px-4 pb-3">{stageTiles}</View>
        ) : (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerClassName="flex-row gap-1.5 px-4 pb-3"
          >
            {stageTiles}
          </ScrollView>
        )}

        {viewStages.length === 0 ? (
          <View className="items-center px-6 py-16">
            <Ionicons name="folder-open-outline" size={32} color={colors.subtle} />
            <Text className="mt-2 text-center text-[15px] text-un1t-subtle">
              No {view === 'off_funnel' ? 'off-funnel' : 'funnel'} stages for this location.
            </Text>
          </View>
        ) : deals.length === 0 ? (
          <View className="items-center px-6 py-16">
            <Ionicons name="folder-open-outline" size={32} color={colors.subtle} />
            <Text className="mt-2 text-center text-[15px] text-un1t-subtle">
              No open deals in this {view === 'off_funnel' ? 'group' : 'stage'}.
            </Text>
          </View>
        ) : (
          deals.map(d => (
            <DealRow
              key={d.id}
              deal={d}
              onPress={() => router.push(`/pipeline/${d.id}`)}
            />
          ))
        )}
      </ScrollView>
    </TabletConstrained>
  )
}

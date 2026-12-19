// MOBILE-RADAR — the phone's radar: a glance for everyone who may open it,
// and the at-risk members with their actions for the people who may act.
//
// THE GLANCE. Headline numbers of the churn radar, reached from the More tab:
// the summary counts, the week-over-week trend (once the weekly snapshot crons
// have run), and the outreach effectiveness line. It renders for a user with
// the MOBILE churn_radar permission; the More-tab row that routes here is
// gated on the same key. CONTACTLOG.2 retired the Lead Radar half (the web
// board's "Not contacted" filter replaces it).
//
// THE MEMBERS (MOBILE-RADAR.2). Acting from the phone needs exactly what
// acting on the web needs: the WEB churn_radar permission at the active
// studio. The server says which: GET /api/mobile/radar answers `canAct`, and
// only when it is true does this screen read the member list and offer
// actions. A person with only the mobile key keeps the glance and sees no
// member name and no action. The flag is a hint for what to draw, never the
// gate: the list, the templates and every action go to the web radar's own
// routes, which judge each call.
//
// Per member: send an approved WhatsApp utility template (picked, previewed,
// then confirmed), mark contacted, create a follow-up task, snooze 14 days,
// send a payment reminder (confirmed) on the rows the web offers one, and open
// the contact. Which row gets which action is decided in lib/radar-view.js,
// which mirrors the web radar; this file renders.
//
// Not on the phone, on purpose: the free-text win-back, the permanent "not a
// member" dismissal, the quarantine, win-back and overdue tabs, the Glofox
// re-pull and every setting. They stay on the web radar.

import { useState, useEffect, useCallback, useRef } from 'react'
import {
  View, Text, ScrollView, RefreshControl, ActivityIndicator, Pressable, Alert,
} from 'react-native'
import { Stack, useRouter } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { useAuth } from '../../../lib/auth-context'
import { canMobile } from '../../../lib/permissions'
import {
  fetchRadarGlance, fetchRadarList, fetchOutreachTemplates, postRadarAction,
} from '../../../lib/radar-api'
import {
  atRiskRowView, paymentFailedRowView, rowAccessibilityLabel, reasonLines, membershipLine,
  radarRowActions, radarActionConfirm, radarActionOutcome, capRows, moreLine, snoozedLine,
  sendableTemplates, templatePreview,
  RADAR_ACTION_LABELS, NO_NUMBER_NOTE, NO_TEMPLATES_NOTE, ACTION_FAILED_TITLE,
} from '../../../lib/radar-view'
import { createInFlightGuard } from '../../../lib/in-flight-guard'
import { overdueValueNote, overdueValueText } from '../../../lib/arrears-estimate-label'
import BackHeaderLeft from '../../../components/BackHeaderLeft'

// Whole euros — the glance never needs cent precision.
function fmtMoney(cents) {
  return `€${Math.round((Number(cents) || 0) / 100).toLocaleString('en-IE')}`
}

function fmtCount(n) {
  return String(Number(n) || 0)
}

// One metric row spec: how to read + colour each line.
//   goodDir: 'up' | 'down' | null — which delta direction is "good"
//   money:   format the value + delta as euros
const CHURN_ROWS = [
  { label: 'Active base',     key: 'activeBase',         goodDir: 'up'   },
  { label: 'At risk',        key: 'atRisk',             goodDir: 'down' },
  { label: 'High risk',      key: 'highRisk',           goodDir: 'down' },
  { label: 'Overdue',        key: 'overdue',            goodDir: 'down' },
  { label: 'Paused',         key: 'paused',             goodDir: null   },
  { label: 'Quarantine',     key: 'quarantine',         goodDir: 'down' },
  { label: 'Revenue at risk', key: 'revenueAtRiskCents', goodDir: 'down', money: true },
  { label: 'Overdue value',  key: 'overdueValueCents',  goodDir: 'down', money: true },
]

// ▲ / ▼ delta vs last week. Green when the move is in the good
// direction, red when bad, grey when the metric has no good direction
// or hasn't moved. Null trend (no snapshot yet) renders nothing.
function TrendDelta({ delta, goodDir, money }) {
  if (delta == null || !Number.isFinite(delta)) return null
  if (delta === 0) {
    return <Text className="text-[11px] text-un1t-muted mt-0.5">— no change</Text>
  }
  const up = delta > 0
  const good = goodDir && ((up && goodDir === 'up') || (!up && goodDir === 'down'))
  const bad = goodDir && !good
  const color = good ? 'text-emerald-600' : bad ? 'text-red-500' : 'text-un1t-muted'
  const mag = money ? fmtMoney(Math.abs(delta)) : Math.abs(delta)
  return (
    <Text className={`text-[11px] mt-0.5 ${color}`}>
      {up ? '▲' : '▼'} {mag} vs last wk
    </Text>
  )
}

function StatRow({ label, value, delta, goodDir, money, isLast }) {
  return (
    <View
      className={`flex-row items-center justify-between px-4 py-3 ${
        !isLast ? 'border-b border-un1t-border' : ''
      }`}
    >
      <Text className="text-sm text-un1t-subtle flex-1">{label}</Text>
      <View className="items-end">
        <Text className="text-base font-semibold text-un1t-text">{value}</Text>
        <TrendDelta delta={delta} goodDir={goodDir} money={money} />
      </View>
    </View>
  )
}

function RadarCard({ icon, title, subtitle, children }) {
  return (
    <View className="mb-6">
      <View className="flex-row items-center px-1 mb-2">
        <Ionicons name={icon} size={16} color="#94A3B8" style={{ marginRight: 6 }} />
        <Text className="text-xs font-semibold uppercase tracking-wider text-un1t-subtle">
          {title}
        </Text>
      </View>
      {subtitle && (
        <Text className="text-xs text-un1t-muted px-1 mb-2">{subtitle}</Text>
      )}
      <View className="bg-un1t-surface border border-un1t-border rounded-2xl overflow-hidden">
        {children}
      </View>
    </View>
  )
}

function EffectivenessLine({ text }) {
  return (
    <View className="px-4 py-3 border-t border-un1t-border bg-un1t-border/20">
      <Text className="text-xs text-un1t-subtle">{text}</Text>
    </View>
  )
}

// ── MOBILE-RADAR.2 — the member rows and their action sheet ─────────

// Status chips: the house recipe, bg-<c>-500/10 + text-<c>-700. Written out as
// whole literal class names — NativeWind only compiles classes it can see.
const TONE = {
  red: { bg: 'bg-red-500/10', text: 'text-red-700' },
  amber: { bg: 'bg-amber-500/10', text: 'text-amber-700' },
  slate: { bg: 'bg-slate-500/10', text: 'text-slate-700' },
}

const ACTION_ICONS = {
  outreach_sent: 'logo-whatsapp',
  contacted: 'call-outline',
  task_assigned: 'clipboard-outline',
  payment_reminder: 'card-outline',
  snoozed: 'notifications-off-outline',
  open_contact: 'person-outline',
}

function TierChip({ tier }) {
  const tone = TONE[tier.tone] || TONE.slate
  return (
    <View className={`rounded-full px-2 py-0.5 ${tone.bg}`}>
      <Text className={`text-[10px] font-semibold uppercase ${tone.text}`}>{tier.label}</Text>
    </View>
  )
}

// One member. The whole row is the button; it opens the action sheet.
function MemberRow({ view, onPress, isLast, disabled }) {
  const meta = [view.attended, view.contacted].filter(Boolean).join(' · ')
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={rowAccessibilityLabel(view)}
      accessibilityState={{ disabled: !!disabled }}
      className={`px-4 py-3 active:opacity-70 ${!isLast ? 'border-b border-un1t-border' : ''}`}
    >
      <View className="flex-row items-center">
        <Text className="text-sm font-semibold text-un1t-text flex-1 mr-2" numberOfLines={1}>
          {view.name}
        </Text>
        {view.kind === 'at_risk' && <TierChip tier={view.tier} />}
        <Ionicons name="chevron-forward" size={16} color="#94A3B8" style={{ marginLeft: 6 }} />
      </View>
      {view.kind === 'at_risk' && view.reasons.length > 0 && (
        <Text className="text-xs text-un1t-subtle mt-1">
          {view.reasons.join(' · ')}
          {view.moreReasons > 0 ? ` · +${view.moreReasons} more` : ''}
        </Text>
      )}
      {view.kind === 'payment_failed' && (
        <Text className="text-xs text-red-700 mt-1">
          {view.owed}
          {view.overdue ? ` · ${view.overdue}` : ''}
        </Text>
      )}
      {!!meta && <Text className="text-xs text-un1t-muted mt-0.5">{meta}</Text>}
    </Pressable>
  )
}

function ListFootnote({ text }) {
  if (!text) return null
  return (
    <View className="px-4 py-3 border-t border-un1t-border bg-un1t-border/20">
      <Text className="text-xs text-un1t-subtle">{text}</Text>
    </View>
  )
}

function SheetAction({ actionKey, name, disabled, onPress }) {
  const label = RADAR_ACTION_LABELS[actionKey]
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={`${label} for ${name}`}
      accessibilityState={{ disabled: !!disabled }}
      className={`flex-row items-center bg-un1t-surface border border-un1t-border rounded-xl px-3 py-3 mb-2 ${
        disabled ? 'opacity-50' : 'active:opacity-70'
      }`}
    >
      <Ionicons name={ACTION_ICONS[actionKey]} size={18} color="#111827" style={{ marginRight: 10 }} />
      <Text className="text-sm font-medium text-un1t-text flex-1">{label}</Text>
      <Ionicons name="chevron-forward" size={16} color="#94A3B8" />
    </Pressable>
  )
}

export default function RadarGlance() {
  const { activeLocation, profile } = useAuth()
  const router = useRouter()
  const locationId = activeLocation?.id || null
  const canChurn = !!profile && canMobile(profile, 'churn_radar', activeLocation)
  const canOpenContact = !!profile && canMobile(profile, 'contacts', activeLocation)

  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(null)

  // MOBILE-RADAR.2 — the member list, read only when the glance said canAct.
  const [list, setList] = useState(null)
  const [listLoading, setListLoading] = useState(false)
  const [listError, setListError] = useState(null)
  // The open action sheet: { kind, row } or null. `picking` is its template
  // step, `chosen` the template being previewed.
  const [sheet, setSheet] = useState(null)
  const [picking, setPicking] = useState(false)
  const [chosen, setChosen] = useState(null)
  // The outreach templates, with the studio they were read for:
  // { locationId, status: 'loading' | 'ready' | 'failed', rows?, error? }
  const [templates, setTemplates] = useState(null)
  const [acting, setActing] = useState(false)
  const [notice, setNotice] = useState(null)

  // One action at a time: a second tap, on this row or another, posts nothing
  // (and no other member's sheet opens while one is in flight).
  const actGuard = useRef(null)
  if (actGuard.current === null) actGuard.current = createInFlightGuard()
  // Each load takes a number; an answer for an older load (the studio was
  // switched while it was in flight) is dropped, so one studio's members are
  // never drawn under another's name.
  const loadSeq = useRef(0)
  const noticeTimer = useRef(null)

  useEffect(() => () => clearTimeout(noticeTimer.current), [])

  function showNotice(text) {
    clearTimeout(noticeTimer.current)
    setNotice(text)
    noticeTimer.current = setTimeout(() => setNotice(null), 6000)
  }

  const closeSheet = useCallback(() => {
    setSheet(null)
    setPicking(false)
    setChosen(null)
  }, [])

  const loadList = useCallback(async (studioId, seq) => {
    setListLoading(true)
    const res = await fetchRadarList({ locationId: studioId })
    if (loadSeq.current !== seq) return
    setListLoading(false)
    if (!res.success) {
      setListError(res.error)
      // Refused (the permission went since the glance was read): the names
      // come off the screen. Any other failure keeps the last list up.
      if (res.status === 403) setList(null)
      return
    }
    setListError(null)
    setList(res.data)
  }, [])

  const load = useCallback(async () => {
    if (!activeLocation) return
    const seq = ++loadSeq.current
    setError(null)
    const res = await fetchRadarGlance({ locationId: activeLocation.id })
    if (loadSeq.current !== seq) return
    if (!res.success) {
      setError(res.error || 'Failed to load the radar')
      setData(null)
      setList(null)
      setListError(null)
      setListLoading(false)
      return
    }
    const glance = res.data || { churn: null }
    setData(glance)
    // The glance is in: draw it while the member list loads under it.
    setLoading(false)
    // Only the server's own true, and only where there is a radar to list.
    if (glance.canAct === true && glance.churn) {
      await loadList(activeLocation.id, seq)
    } else {
      setList(null)
      setListError(null)
      setListLoading(false)
    }
  }, [activeLocation, loadList])

  // Another studio: nothing of the last one stays up. Keyed on the studio's id,
  // not the object, which the auth context replaces on every profile refresh:
  // an open sheet must not close because a token was renewed.
  useEffect(() => {
    setList(null)
    setListError(null)
    setTemplates(null)
    closeSheet()
  }, [locationId, closeSheet])

  useEffect(() => {
    setLoading(true)
    load().finally(() => setLoading(false))
  }, [load])

  async function onRefresh() {
    setRefreshing(true)
    await load()
    setRefreshing(false)
  }

  // Post one action. Everything that awaits sits inside the guard, so a double
  // tap (or a tap on another row while this one is in flight) sends nothing.
  function perform(row, action, extra = {}) {
    return actGuard.current.run(async () => {
      setActing(true)
      try {
        const res = await postRadarAction({ contactId: row.contactId, action, locationId, ...extra })
        const outcome = radarActionOutcome(action, res)
        if (!outcome.ok) {
          // The server's own words.
          Alert.alert(ACTION_FAILED_TITLE, outcome.message)
          return
        }
        closeSheet()
        showNotice(outcome.message)
        // The list is what the server now holds (a snoozed member is gone, a
        // contacted one says so).
        if (locationId) await loadList(locationId, loadSeq.current)
      } finally {
        setActing(false)
      }
    })
  }

  // An action that sends the member something is asked about first.
  function confirmThenPerform(row, action, name, extra = {}) {
    const confirm = radarActionConfirm(action, { name, ...extra })
    if (!confirm) {
      perform(row, action, extra)
      return
    }
    Alert.alert(confirm.title, confirm.message, [
      { text: 'Cancel', style: 'cancel' },
      { text: confirm.confirm, onPress: () => perform(row, action, extra) },
    ])
  }

  // Read once per studio; a failed read is tried again the next time the
  // picker is opened. An answer for a studio that is no longer the one on
  // screen is dropped.
  async function openTemplates() {
    setPicking(true)
    setChosen(null)
    if (templates?.locationId === locationId && templates.status !== 'failed') return
    const studio = locationId
    setTemplates({ locationId: studio, status: 'loading' })
    const res = await fetchOutreachTemplates({ locationId: studio })
    setTemplates((cur) => {
      if (cur?.locationId !== studio) return cur
      return res.success
        ? { locationId: studio, status: 'ready', rows: res.data }
        : { locationId: studio, status: 'failed', error: res.error }
    })
  }

  function onSheetAction(actionKey, name) {
    if (!sheet) return
    if (actionKey === 'open_contact') {
      const id = sheet.row.contactId
      closeSheet()
      router.push(`/contacts/${id}`)
      return
    }
    if (actionKey === 'outreach_sent') {
      openTemplates()
      return
    }
    confirmThenPerform(sheet.row, actionKey, name)
  }

  const churn = data?.churn || null
  // The member list and its actions: only on the server's own word.
  const canAct = data?.canAct === true
  const showMembers = canAct && !!churn

  const nowMs = Date.now()
  const pinned = capRows(list?.pinned)
  const atRisk = capRows(list?.radar)

  const sheetView = sheet
    ? (sheet.kind === 'payment_failed' ? paymentFailedRowView(sheet.row, nowMs) : atRiskRowView(sheet.row, nowMs))
    : null
  const sheetActions = sheet
    ? radarRowActions({
      kind: sheet.kind,
      row: sheet.row,
      source: list?.source ?? null,
      outreachAvailable: list?.outreachAvailable !== false,
      canOpenContact,
    })
    : []
  const sheetReasons = sheet?.kind === 'at_risk' ? reasonLines(sheet.row) : []
  const sheetMembership = sheet?.kind === 'at_risk' ? membershipLine(sheet.row) : ''
  const sheetMeta = sheetView ? [sheetView.attended, sheetView.contacted].filter(Boolean).join(' · ') : ''
  const studioTemplates = templates?.locationId === locationId ? templates : null
  const templatesLoading = studioTemplates?.status === 'loading'
  const templatesError = studioTemplates?.status === 'failed' ? studioTemplates.error : null
  const pickable = sendableTemplates(studioTemplates?.rows)
  const preview = chosen ? templatePreview(chosen) : null

  return (
    <View className="flex-1 bg-un1t-bg">
      {/* radar/ is a single-screen sub-stack pushed from /more, so
          iOS won't auto-render a back chevron — opt in. */}
      <Stack.Screen
        options={{
          title: 'Radar',
          headerLeft: () => <BackHeaderLeft label="More" fallbackHref="/(tabs)/more" />,
        }}
      />

      {/* What the last action did. Above the scroll, so it is seen wherever
          the list is scrolled to. */}
      {notice && (
        <Pressable
          onPress={() => setNotice(null)}
          accessibilityRole="button"
          accessibilityLabel={`${notice.replace(/\.$/, '')}. Dismiss`}
          accessibilityLiveRegion="polite"
          className="mx-4 mt-3 bg-emerald-500/10 border border-emerald-500/30 rounded-xl p-3"
        >
          <Text className="text-emerald-700 text-sm">{notice}</Text>
        </Pressable>
      )}

      <ScrollView
        contentContainerClassName="px-4 pt-4 pb-10"
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#111827" />
        }
      >
        {error && (
          <View className="bg-red-500/10 border border-red-500/30 rounded-xl p-3 mb-3">
            <Text className="text-red-500 text-sm">{error}</Text>
          </View>
        )}

        {loading ? (
          <View className="py-16 items-center">
            <ActivityIndicator />
          </View>
        ) : (
          <>
            {churn && (
              <RadarCard
                icon="pulse-outline"
                title="Churn radar"
                subtitle="At-risk members across the active base."
              >
                {CHURN_ROWS.map((r, i) => (
                  <StatRow
                    key={r.key}
                    label={r.label}
                    value={r.key === 'overdueValueCents' ? overdueValueText(churn, fmtMoney) : r.money ? fmtMoney(churn[r.key]) : fmtCount(churn[r.key])}
                    delta={churn.trend?.deltas?.[r.key]}
                    goodDir={r.goodDir}
                    money={r.money}
                    isLast={i === CHURN_ROWS.length - 1 && !churn.recovery?.contacted}
                  />
                ))}
                {overdueValueNote(churn) && (
                  <Text className="text-xs text-un1t-subtle px-4 py-2">Overdue value {overdueValueNote(churn)}</Text>
                )}
                {churn.recovery?.contacted > 0 && (
                  <EffectivenessLine
                    text={`Outreach: ${churn.recovery.recovered} of ${churn.recovery.contacted} members contacted in the last 90 days came back training (${Math.round((churn.recovery.recoveryRate || 0) * 100)}%).`}
                  />
                )}
              </RadarCard>
            )}

            {data?.churnError && canChurn && (
              <View className="bg-amber-500/10 border border-amber-500/30 rounded-xl p-3 mb-6">
                <Text className="text-amber-700 text-xs">
                  Churn radar could not be loaded right now. Pull down to retry.
                </Text>
              </View>
            )}

            {!churn && !error && (
              <View className="py-16 items-center px-6">
                <Ionicons name="radio-outline" size={32} color="#94A3B8" />
                <Text className="text-base font-semibold text-un1t-text mt-3">
                  Nothing to show
                </Text>
                <Text className="text-xs text-un1t-subtle text-center mt-1">
                  The radar has no data for this location yet.
                </Text>
              </View>
            )}

            {/* MOBILE-RADAR.2 — the members, for a person who may act. */}
            {showMembers && listError && (
              <View className="bg-amber-500/10 border border-amber-500/30 rounded-xl p-3 mb-6">
                <Text className="text-amber-700 text-xs">{listError}</Text>
              </View>
            )}

            {showMembers && !list && listLoading && (
              <View className="py-8 items-center">
                <ActivityIndicator />
                <Text className="text-xs text-un1t-muted mt-2">Loading members</Text>
              </View>
            )}

            {showMembers && list?.available && pinned.shown.length > 0 && (
              <RadarCard
                icon="card-outline"
                title="Payment failed"
                subtitle="Members whose membership payment failed. Tap a member to act."
              >
                {pinned.shown.map((row, i) => (
                  <MemberRow
                    key={row.contactId}
                    view={paymentFailedRowView(row, nowMs)}
                    isLast={i === pinned.shown.length - 1}
                    disabled={acting}
                    onPress={() => setSheet({ kind: 'payment_failed', row })}
                  />
                ))}
                <ListFootnote text={moreLine(pinned.more, 'payment_failed')} />
              </RadarCard>
            )}

            {showMembers && list?.available && (
              <RadarCard
                icon="people-outline"
                title="At risk"
                subtitle={atRisk.shown.length > 0 ? 'Highest risk first. Tap a member to act.' : null}
              >
                {atRisk.shown.length === 0 && (
                  <View className="px-4 py-6 items-center">
                    <Text className="text-sm font-semibold text-un1t-text">Nobody at risk right now</Text>
                  </View>
                )}
                {atRisk.shown.map((row, i) => (
                  <MemberRow
                    key={row.contactId}
                    view={atRiskRowView(row, nowMs)}
                    isLast={i === atRisk.shown.length - 1}
                    disabled={acting}
                    onPress={() => setSheet({ kind: 'at_risk', row })}
                  />
                ))}
                <ListFootnote text={moreLine(atRisk.more)} />
                <ListFootnote text={snoozedLine(list.snoozed)} />
              </RadarCard>
            )}

            {churn && (
              <Text className="text-xs text-un1t-muted text-center mt-1 px-4">
                {canAct
                  ? 'Win-backs, the overdue list, quarantine and settings are on the web radar.'
                  : 'Read-only glance. Open the radar on the web to contact members or run win-backs.'}
              </Text>
            )}
          </>
        )}
      </ScrollView>

      {/* MOBILE-RADAR.2 — the action sheet. The backdrop and the panel are
          siblings (the panel is drawn over it), so a tap inside the panel
          never reaches the backdrop and each control stays its own
          accessibility element. accessibilityViewIsModal keeps VoiceOver
          off the list behind it. */}
      {sheet && sheetView && (
        <View className="absolute inset-0" accessibilityViewIsModal>
          <Pressable
            onPress={closeSheet}
            accessibilityRole="button"
            accessibilityLabel="Close member actions"
            className="absolute inset-0 bg-black/40"
          />
          <View className="mt-auto w-full max-h-[85%] bg-un1t-bg border-t border-un1t-border rounded-t-3xl p-4 pb-8">
            <View className="flex-row items-center justify-between mb-3">
              {picking ? (
                <Pressable
                  onPress={() => (chosen ? setChosen(null) : setPicking(false))}
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel={chosen ? 'Back to templates' : 'Back to actions'}
                  className="flex-row items-center flex-1 mr-2"
                >
                  <Ionicons name="chevron-back" size={20} color="#111827" />
                  <Text className="text-base font-semibold text-un1t-text flex-1" numberOfLines={1}>
                    {chosen ? 'Templates' : sheetView.name}
                  </Text>
                </Pressable>
              ) : (
                <Text className="text-base font-semibold text-un1t-text flex-1 mr-2" numberOfLines={1}>
                  {sheetView.name}
                </Text>
              )}
              {acting && <ActivityIndicator style={{ marginRight: 10 }} />}
              <Pressable onPress={closeSheet} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close">
                <Ionicons name="close" size={22} color="#111827" />
              </Pressable>
            </View>

            {!picking && (
              <ScrollView>
                {sheetView.kind === 'at_risk' ? (
                  <View className="flex-row items-center mb-2">
                    <TierChip tier={sheetView.tier} />
                    {!!sheetMembership && (
                      <Text className="text-xs text-un1t-subtle ml-2 flex-1">{sheetMembership}</Text>
                    )}
                  </View>
                ) : (
                  <Text className="text-xs text-red-700 mb-2">
                    {sheetView.owed}
                    {sheetView.overdue ? ` · ${sheetView.overdue}` : ''}
                  </Text>
                )}
                {sheetReasons.map((r) => (
                  <Text key={r.key} className={`text-xs mb-1 ${r.critical ? 'text-red-700' : 'text-amber-700'}`}>
                    {r.detail ? `${r.label}: ${r.detail}` : r.label}
                  </Text>
                ))}
                {!!sheetMeta && <Text className="text-xs text-un1t-muted mb-3">{sheetMeta}</Text>}

                {sheetActions.map((actionKey) => (
                  <SheetAction
                    key={actionKey}
                    actionKey={actionKey}
                    name={sheetView.name}
                    disabled={acting}
                    onPress={() => onSheetAction(actionKey, sheetView.name)}
                  />
                ))}
                {list?.outreachAvailable === false && (
                  <Text className="text-xs text-un1t-muted mt-1">{NO_NUMBER_NOTE}</Text>
                )}
              </ScrollView>
            )}

            {picking && !chosen && (
              <ScrollView>
                <Text className="text-sm font-semibold text-un1t-text mb-1">Send WhatsApp</Text>
                <Text className="text-xs text-un1t-subtle mb-3">
                  Pick a template to preview. Nothing is sent until you confirm.
                </Text>
                {templatesLoading && (
                  <View className="py-6 items-center">
                    <ActivityIndicator />
                  </View>
                )}
                {!!templatesError && (
                  <Text className="text-sm text-red-500 py-4">{templatesError}</Text>
                )}
                {studioTemplates?.status === 'ready' && pickable.length === 0 && (
                  <Text className="text-sm text-un1t-subtle py-4">{NO_TEMPLATES_NOTE}</Text>
                )}
                {pickable.map((t) => (
                  <Pressable
                    key={`${t.name}:${t.language}`}
                    onPress={() => setChosen(t)}
                    accessibilityRole="button"
                    accessibilityLabel={`Preview template ${t.name}`}
                    className="bg-un1t-surface border border-un1t-border rounded-xl p-3 mb-2 active:opacity-70"
                  >
                    <Text className="text-sm font-semibold text-un1t-text">{t.name}</Text>
                    {!!t.bodyText && (
                      <Text className="text-xs text-un1t-subtle mt-1" numberOfLines={2}>{t.bodyText}</Text>
                    )}
                  </Pressable>
                ))}
              </ScrollView>
            )}

            {picking && chosen && preview && (
              <ScrollView>
                <Text className="text-sm font-semibold text-un1t-text mb-2">{preview.name}</Text>
                <View className="bg-un1t-surface border border-un1t-border rounded-xl p-3 mb-2">
                  <Text className="text-sm text-un1t-text">{preview.body}</Text>
                </View>
                {!!preview.note && <Text className="text-xs text-un1t-subtle mb-2">{preview.note}</Text>}
                <Text className="text-xs text-un1t-muted mb-3">A utility message, sent once. Not marketing.</Text>
                <Pressable
                  onPress={() => confirmThenPerform(sheet.row, 'outreach_sent', sheetView.name, { templateName: chosen.name })}
                  disabled={acting}
                  accessibilityRole="button"
                  accessibilityLabel={`Send ${preview.name} to ${sheetView.name}`}
                  accessibilityState={{ disabled: acting }}
                  className={`py-3 rounded-xl items-center ${acting ? 'bg-un1t-border' : 'bg-un1t-accent'}`}
                >
                  <Text className={`font-semibold text-sm ${acting ? 'text-un1t-subtle' : 'text-white'}`}>
                    {`Send to ${sheetView.name}`}
                  </Text>
                </Pressable>
              </ScrollView>
            )}
          </View>
        </View>
      )}
    </View>
  )
}

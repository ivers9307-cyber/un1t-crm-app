// Manager Approvals inbox — APPROVALS-STUDIO.1: two tabs.
//   Customers        agent requests (Mia bookings, funnel reviews, pauses,
//                    cancellations, memberships, events) — urgency-sorted,
//                    default tab; approving executes via the same atomic
//                    PATCH as web (Glofox booking + in-thread confirmation),
//                    declining messages the customer (never silence).
//   Everything else  time-off / swaps / expenses / invoices decide cards,
//                    plus nav tiles into the categories with their own
//                    screens (receipts, issues, hyrox, rosters).
// Reached from the More tab. No client-side role logic — the aggregator
// role-scopes server-side.
import { useState, useCallback, useRef } from 'react'
import { View, ScrollView, RefreshControl, ActivityIndicator, Alert } from 'react-native'
import { Text } from '../../components/ui/Text'
import ListRow from '../../components/ui/ListRow'
import Notice from '../../components/ui/Notice'
import SectionTitle from '../../components/ui/SectionTitle'
import Tabs from '../../components/ui/Tabs'
import Tag from '../../components/ui/Tag'
import { Stack, useFocusEffect, useLocalSearchParams, router } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { useAuth } from '../../lib/auth-context'
import BackHeaderLeft from '../../components/BackHeaderLeft'
import { getPendingApprovals, reviewHostEvent } from '../../lib/approvals-api'
import {
  mobileApprovalSections, customerQueue, failedQueue, teamNavTiles,
  customerBadgeCount, teamBadgeCount, APPROVAL_WORDS,
} from '../../lib/approvals'
import { respondToTimeOff, respondToSwap, unassignLeaveClashes } from '../../lib/schedule-api'
import { leaveClashPrompt } from 'shared/time-off'
import { swapConflictPrompt } from '../../lib/swap-conflicts'
import { approveExpenseClaim, declineExpenseClaim } from '../../lib/expenses-api'
import { approveInvoice, declineInvoice } from '../../lib/invoices-api'
import { answerLocationExcuse } from '../../lib/location-api'
import { decideApproval } from '../../lib/inbox-approvals-api'
import ApprovalCard from '../../components/approvals/ApprovalCard'
import CustomerApprovalCard from '../../components/approvals/CustomerApprovalCard'
import DeclineSheet from '../../components/approvals/DeclineSheet'
import { InvoiceRosterCheck } from '../../components/invoices/RosterComparison'
import { approveFailureAlert } from '../../lib/approval-outcome'
import { clearWarns, isAlreadyDecided } from '../../lib/approval-clear'
import { colors } from '../../lib/colors'

const REASON_REQUIRED = new Set(['fte_expenses', 'contractor_invoices', 'host_events'])

const withCount = (label, count) => (count > 0 ? `${label} ${count}` : label)

export default function ApprovalsInbox() {
  const { activeLocation } = useAuth()
  const locationId = activeLocation?.id
  // NOTIF.4 — optional `?focus=<id>` deep-link param; `?tab=customers|team`
  // picks the landing tab (agent_request pushes send tab=customers).
  const { focus, tab: tabParam } = useLocalSearchParams()
  const [tab, setTab] = useState(tabParam === 'team' ? 'team' : 'customers')
  const [providers, setProviders] = useState([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(null)
  const [busyId, setBusyId] = useState(null)
  const [declineFor, setDeclineFor] = useState(null) // { key, id } — key 'agent_requests' = customer decline
  // APPROVALSQ.2 — { id, warn } while the quiet-clear sheet is open; `clearing`
  // refuses a second confirm before the first answers (one request per confirm).
  const [clearFor, setClearFor] = useState(null)
  const clearing = useRef(false)
  // SWAPOVERRIDE.1 — ids with an approve request in flight. busyId disables
  // the card's buttons only after a re-render; this ref refuses a second tap
  // that lands before it (and a second "Approve anyway").
  const approving = useRef(new Set())

  const load = useCallback(async () => {
    if (!locationId) return
    setError(null)
    const res = await getPendingApprovals({ locationId })
    if (!res.success) { setError(res.error || 'Failed to load approvals'); setProviders([]); return }
    setProviders(res.data?.providers || [])
  }, [locationId])

  useFocusEffect(useCallback(() => {
    setLoading(true)
    load().finally(() => setLoading(false))
  }, [load]))

  async function onRefresh() { setRefreshing(true); await load(); setRefreshing(false) }

  const customers = customerQueue(providers)
  // AGENT-RETRY.2 — failed executions the server offers for retry.
  const failed = failedQueue(providers)
  const teamSections = mobileApprovalSections(providers)
  const navTiles = teamNavTiles(providers)

  function approveFn(key, id) {
    switch (key) {
      case 'time_off': return respondToTimeOff(id, 'approved', null, locationId)
      case 'location_excuses': return answerLocationExcuse(id, 'excuse')
      case 'shift_swaps': return respondToSwap(id, 'approved', null, locationId)
      case 'fte_expenses': return approveExpenseClaim(id)
      case 'contractor_invoices': return approveInvoice(id)
      case 'host_events': return reviewHostEvent(id, 'approve')
      default: return Promise.resolve({ success: false, error: 'Unknown category' })
    }
  }
  function declineFn(key, id, reason) {
    switch (key) {
      case 'time_off': return respondToTimeOff(id, 'rejected', reason, locationId)
      case 'location_excuses': return answerLocationExcuse(id, 'close')
      case 'shift_swaps': return respondToSwap(id, 'rejected', reason, locationId)
      case 'fte_expenses': return declineExpenseClaim(id, reason)
      case 'contractor_invoices': return declineInvoice(id, reason)
      case 'host_events': return reviewHostEvent(id, 'reject', reason)
      default: return Promise.resolve({ success: false, error: 'Unknown category' })
    }
  }

  async function onApprove(key, item) {
    if (approving.current.has(item.id)) return
    approving.current.add(item.id)
    setBusyId(item.id)
    let res
    try {
      res = await approveFn(key, item.id)
    } finally {
      approving.current.delete(item.id)
      setBusyId(null)
    }
    if (!res.success) {
      // SWAPOVERRIDE.1 — a swap refused for leave / a same-day clash (409
      // swap_conflicts) is the manager's call, not a dead end: list the
      // conflicts and offer to approve anyway, as the web Swaps page does.
      // Every other failure keeps the plain alert.
      const conflict = key === 'shift_swaps' ? swapConflictPrompt(res) : null
      if (conflict) {
        Alert.alert(conflict.title, conflict.message, [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Approve anyway', onPress: () => approveSwapAnyway(item) },
        ])
        return
      }
      Alert.alert('Could not approve', res.error || 'Unknown error')
      return
    }
    afterApproved(key, item, res)
  }

  // SWAPOVERRIDE.1 — the same approval, re-sent with confirm_conflicts: true.
  async function approveSwapAnyway(item) {
    if (approving.current.has(item.id)) return
    approving.current.add(item.id)
    setBusyId(item.id)
    let res
    try {
      res = await respondToSwap(item.id, 'approved', null, locationId, { confirmConflicts: true })
    } finally {
      approving.current.delete(item.id)
      setBusyId(null)
    }
    if (!res.success) { Alert.alert('Could not approve', res.error || 'Unknown error'); return }
    afterApproved('shift_swaps', item, res)
  }

  function afterApproved(key, item, res) {
    // LEAVE.1 — approved leave the person is still rostered over. Ask; never
    // unassign on the approver's behalf.
    const clash = key === 'time_off' ? leaveClashPrompt(res.clashes) : null
    if (clash) {
      Alert.alert(clash.title, clash.message, [
        { text: 'Keep them', style: 'cancel' },
        { text: 'Unassign them', style: 'destructive', onPress: () => unassignClashes(item.id, clash.assignmentIds) },
      ])
      load()
      return
    }
    const warn = res.warning || (Array.isArray(res.warnings) && res.warnings.length ? res.warnings.join('\n') : null)
    if (warn) Alert.alert('Approved, with a note', warn)
    load()
  }

  async function unassignClashes(id, assignmentIds) {
    setBusyId(id)
    const res = await unassignLeaveClashes(id, { assignmentIds, locationId })
    setBusyId(null)
    const skipped = res.data?.skipped?.length || 0
    if (!res.success) {
      Alert.alert('Could not unassign', res.error || 'Unknown error')
    } else if (skipped > 0) {
      Alert.alert('Partly done', `${skipped} shift${skipped === 1 ? ' is' : 's are'} at a studio you don't manage, so ${skipped === 1 ? 'it was' : 'they were'} left on the roster.`)
    }
    load()
  }

  // Customer approvals execute server-side (Glofox booking etc.) — surface an
  // execution failure honestly instead of a silent green tick.
  async function onApproveCustomer(item) {
    setBusyId(item.id)
    const res = await decideApproval(item.id, 'approved')
    setBusyId(null)
    if (!res.success) { Alert.alert('Could not approve', res.error || 'Unknown error'); return }
    // C85 (c) — the operator sentence for the code (and what to fix), never
    // the bare code: shared/agent-request-failure.js via approveFailureAlert.
    const failed = approveFailureAlert(res)
    if (failed) Alert.alert(failed.title, failed.message)
    load()
  }

  // A category with its own question is asked in words, not for a reason.
  function askDecline(key, item) {
    const confirm = APPROVAL_WORDS[key]?.confirm
    if (!confirm) { setDeclineFor({ key, id: item.id }); return }
    Alert.alert(confirm[0], confirm[1], [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Yes', onPress: () => sendDecline({ key, id: item.id }, null) },
    ])
  }

  function submitDecline(reason) {
    const target = declineFor
    setDeclineFor(null)
    if (target) sendDecline(target, reason)
  }

  async function sendDecline(target, reason) {
    setBusyId(target.id)
    const res = target.key === 'agent_requests'
      ? await decideApproval(target.id, 'declined', reason || null)
      : await declineFn(target.key, target.id, reason || null)
    setBusyId(null)
    if (!res.success) { Alert.alert('Could not decline', res.error || 'Unknown error'); return }
    load()
  }

  // APPROVALSQ.2 — close a Mia request without messaging the customer. Only
  // reached from the sheet's confirm, never from a single tap on the card.
  async function submitClear(note) {
    const target = clearFor
    if (!target || clearing.current) return
    clearing.current = true
    setClearFor(null)
    setBusyId(target.id)
    try {
      const res = await decideApproval(target.id, 'declined', note || null, { silent: true })
      if (!res.success) {
        if (isAlreadyDecided(res)) Alert.alert('Already decided', 'A colleague has already decided this request.')
        else Alert.alert('Could not clear', res.error || 'Unknown error')
        if (isAlreadyDecided(res)) load()
        return
      }
      load()
    } finally {
      clearing.current = false
      setBusyId(null)
    }
  }

  return (
    <View className="flex-1 bg-un1t-bg">
      <Stack.Screen options={{ title: 'Approvals', headerLeft: () => <BackHeaderLeft label="More" fallbackHref="/(tabs)/more" /> }} />
      <ScrollView
        contentContainerClassName="pb-10"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />}
      >
        <View className="px-2 mb-3">
          <Tabs
            value={tab}
            onChange={setTab}
            tabs={[
              { key: 'customers', label: withCount('Customers', customerBadgeCount(providers)) },
              { key: 'team', label: withCount('Everything else', teamBadgeCount(providers)) },
            ]}
          />
        </View>

        {error ? <Notice tone="rose" className="mx-4 mb-3">{error}</Notice> : null}

        {loading ? (
          <View className="py-12 items-center"><ActivityIndicator color={colors.accent} /></View>
        ) : tab === 'customers' ? (
          customers.length === 0 && failed.length === 0 ? (
            <View className="py-16 items-center">
              <Ionicons name="checkmark-done-outline" size={30} color={colors.subtle} />
              <Text className="text-[15px] text-un1t-subtle mt-2">No customers waiting.</Text>
            </View>
          ) : (
            <>
              {/* AGENT-RETRY.2 — failed executions first: that customer has
                  been waiting longest and was told nothing. The card offers
                  only retry (fix in Glofox first); onApproveCustomer already
                  surfaces a repeat failure honestly via its Alert. */}
              {failed.length > 0 ? (
                <SectionTitle className="px-4 mt-2 mb-2">Failed, fix and retry</SectionTitle>
              ) : null}
              {failed.map((item) => (
                <CustomerApprovalCard
                  key={item.id}
                  item={item}
                  highlight={typeof focus === 'string' && focus === item.id}
                  busy={busyId === item.id}
                  onApprove={() => onApproveCustomer(item)}
                  onClear={() => setClearFor({ id: item.id, warn: clearWarns(item) })}
                />
              ))}
              {failed.length > 0 && customers.length > 0 ? (
                <SectionTitle className="border-t border-un1t-border px-4 pt-5 mb-2">Waiting for review</SectionTitle>
              ) : null}
              {customers.map((item) => (
                <CustomerApprovalCard
                  key={item.id}
                  item={item}
                  highlight={typeof focus === 'string' && focus === item.id}
                  busy={busyId === item.id}
                  onApprove={() => onApproveCustomer(item)}
                  onDecline={() => setDeclineFor({ key: 'agent_requests', id: item.id })}
                  onClear={() => setClearFor({ id: item.id, warn: clearWarns(item) })}
                />
              ))}
            </>
          )
        ) : (
          teamSections.length === 0 && navTiles.length === 0 ? (
            <View className="py-16 items-center">
              <Ionicons name="checkmark-done-outline" size={30} color={colors.subtle} />
              <Text className="text-[15px] text-un1t-subtle mt-2">No pending approvals.</Text>
            </View>
          ) : (
            <>
              {teamSections.map((sec) => (
                <View key={sec.key} className="mb-5">
                  <SectionTitle className="px-4 mt-2 mb-2">{sec.label} ({sec.count})</SectionTitle>
                  {sec.items.map((item) => (
                    <ApprovalCard
                      key={item.id}
                      item={item}
                      highlight={typeof focus === 'string' && focus === item.id}
                      busy={busyId === item.id}
                      onApprove={() => onApprove(sec.key, item)}
                      onDecline={() => askDecline(sec.key, item)}
                      words={APPROVAL_WORDS[sec.key]}
                      metaIcon={sec.key === 'location_excuses' ? 'time-outline' : undefined}
                    >
                      {/* INVOICEREVIEW.2 — roster vs invoice before Approve,
                          via GET /api/invoices/[id] (same route as web). */}
                      {sec.key === 'contractor_invoices' ? <InvoiceRosterCheck invoiceId={item.id} /> : null}
                    </ApprovalCard>
                  ))}
                </View>
              ))}
              {navTiles.map((tile) => (
                <ListRow
                  key={tile.key}
                  title={tile.label}
                  right={(
                    <View className="flex-row items-center gap-2">
                      <Tag tone="apricot">{tile.count}</Tag>
                      <Ionicons name="chevron-forward" size={18} color={colors.subtle} />
                    </View>
                  )}
                  onPress={() => router.push(tile.route)}
                  className="px-4"
                />
              ))}
            </>
          )
        )}
      </ScrollView>

      <DeclineSheet
        visible={!!declineFor}
        requireReason={declineFor ? REASON_REQUIRED.has(declineFor.key) : false}
        onConfirm={submitDecline}
        onClose={() => setDeclineFor(null)}
      />
      <DeclineSheet
        mode="clear"
        visible={!!clearFor}
        warn={!!clearFor?.warn}
        onConfirm={submitClear}
        onClose={() => setClearFor(null)}
      />
    </View>
  )
}

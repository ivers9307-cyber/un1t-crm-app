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
import { View, ScrollView, RefreshControl, ActivityIndicator, Alert, Pressable } from 'react-native'
import { Text } from '../../components/ui/Text'
import { Stack, useFocusEffect, useLocalSearchParams, router } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { useAuth } from '../../lib/auth-context'
import BackHeaderLeft from '../../components/BackHeaderLeft'
import { getPendingApprovals, reviewHostEvent } from '../../lib/approvals-api'
import {
  mobileApprovalSections, customerQueue, failedQueue, teamNavTiles,
  customerBadgeCount, teamBadgeCount,
} from '../../lib/approvals'
import { respondToTimeOff, respondToSwap, unassignLeaveClashes } from '../../lib/schedule-api'
import { leaveClashPrompt } from 'shared/time-off'
import { swapConflictPrompt } from '../../lib/swap-conflicts'
import { approveExpenseClaim, declineExpenseClaim } from '../../lib/expenses-api'
import { approveInvoice, declineInvoice } from '../../lib/invoices-api'
import { decideApproval } from '../../lib/inbox-approvals-api'
import ApprovalCard from '../../components/approvals/ApprovalCard'
import CustomerApprovalCard from '../../components/approvals/CustomerApprovalCard'
import DeclineSheet from '../../components/approvals/DeclineSheet'
import { InvoiceRosterCheck } from '../../components/invoices/RosterComparison'
import { approveFailureAlert } from '../../lib/approval-outcome'
import { clearWarns, isAlreadyDecided } from '../../lib/approval-clear'
import { colors } from '../../lib/colors'

const REASON_REQUIRED = new Set(['fte_expenses', 'contractor_invoices', 'host_events'])

function TabPill({ label, count, active, onPress }) {
  return (
    <Pressable onPress={onPress}
      className={`flex-1 flex-row items-center justify-center py-2 rounded-xl ${active ? 'bg-un1t-accent' : 'border border-un1t-border'}`}>
      <Text className={`text-sm font-semibold ${active ? 'text-white' : 'text-un1t-subtle'}`}>{label}</Text>
      {count > 0 ? (
        <View className={`ml-1.5 rounded-full px-1.5 ${active ? 'bg-white/20' : 'bg-un1t-bg'}`}>
          <Text className={`text-[13px] font-semibold ${active ? 'text-white' : 'text-un1t-subtle'}`}>{count}</Text>
        </View>
      ) : null}
    </Pressable>
  )
}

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
    if (warn) Alert.alert('Approved — note', warn)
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

  async function submitDecline(reason) {
    const target = declineFor
    setDeclineFor(null)
    if (!target) return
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
        contentContainerClassName="p-4 pb-10"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.text} />}
      >
        <View className="flex-row gap-2 mb-4">
          <TabPill label="Customers" count={customerBadgeCount(providers)} active={tab === 'customers'} onPress={() => setTab('customers')} />
          <TabPill label="Everything else" count={teamBadgeCount(providers)} active={tab === 'team'} onPress={() => setTab('team')} />
        </View>

        {error ? (
          <View className="bg-tone-rose border border-tone-rose rounded-xl p-3 mb-3">
            <Text className="text-tone-rose-ink text-sm">{error}</Text>
          </View>
        ) : null}

        {loading ? (
          <View className="py-12 items-center"><ActivityIndicator /></View>
        ) : tab === 'customers' ? (
          customers.length === 0 && failed.length === 0 ? (
            <View className="py-16 items-center">
              <Ionicons name="checkmark-done-outline" size={30} color={colors.subtle} />
              <Text className="text-sm text-un1t-subtle mt-2">No customers waiting.</Text>
            </View>
          ) : (
            <>
              {/* AGENT-RETRY.2 — failed executions first: that customer has
                  been waiting longest and was told nothing. The card offers
                  only retry (fix in Glofox first); onApproveCustomer already
                  surfaces a repeat failure honestly via its Alert. */}
              {failed.length > 0 ? (
                <Text className="text-[13px] text-tone-rose-ink mb-2 px-1">Failed — fix &amp; retry</Text>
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
                <Text className="text-[13px] text-un1t-subtle mb-2 mt-2 px-1">Waiting for review</Text>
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
              <Text className="text-sm text-un1t-subtle mt-2">No pending approvals.</Text>
            </View>
          ) : (
            <>
              {teamSections.map((sec) => (
                <View key={sec.key} className="mb-5">
                  <Text className="text-[13px] text-un1t-subtle mb-2 px-1">{sec.label} ({sec.count})</Text>
                  {sec.items.map((item) => (
                    <ApprovalCard
                      key={item.id}
                      item={item}
                      highlight={typeof focus === 'string' && focus === item.id}
                      busy={busyId === item.id}
                      onApprove={() => onApprove(sec.key, item)}
                      onDecline={() => setDeclineFor({ key: sec.key, id: item.id })}
                    >
                      {/* INVOICEREVIEW.2 — roster vs invoice before Approve,
                          via GET /api/invoices/[id] (same route as web). */}
                      {sec.key === 'contractor_invoices' ? <InvoiceRosterCheck invoiceId={item.id} /> : null}
                    </ApprovalCard>
                  ))}
                </View>
              ))}
              {navTiles.map((tile) => (
                <Pressable key={tile.key} onPress={() => router.push(tile.route)}
                  className="bg-un1t-surface border border-un1t-border rounded-2xl p-3.5 mb-2 flex-row items-center justify-between active:opacity-70">
                  <View className="flex-row items-center">
                    <Text className="text-sm font-semibold text-un1t-text">{tile.label}</Text>
                    <View className="bg-tone-apricot rounded-full px-2 py-0.5 ml-2">
                      <Text className="text-[13px] font-semibold text-tone-apricot-ink">{tile.count}</Text>
                    </View>
                  </View>
                  <Ionicons name="chevron-forward" size={16} color={colors.subtle} />
                </Pressable>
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

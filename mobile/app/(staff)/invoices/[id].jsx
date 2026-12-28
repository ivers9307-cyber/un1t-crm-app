// Invoice detail — status, audit timeline, View attachment (the PDF or
// receipt photo, opened in the external browser via expo-web-browser),
// Revoke button when applicable. Resubmission goes through the standard
// /invoices/new route.

import { useState, useEffect, useCallback } from 'react'
import {
  View, ScrollView, Pressable, ActivityIndicator,
  Alert, RefreshControl, 
} from 'react-native'
import { Text, TextInput } from '../../../components/ui/Text'
import { useLocalSearchParams, useRouter, Stack } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import * as WebBrowser from 'expo-web-browser'
import { getInvoice, getInvoicePdfUrl, revokeInvoice, approveInvoice, declineInvoice, periodLabel } from '../../../lib/invoices-api'
import BackHeaderLeft from '../../../components/BackHeaderLeft'
import { RosterComparison, RosterUnreadable } from '../../../components/invoices/RosterComparison'
import { invoiceStatusBadge, reviewComparisonView, rosterUnreadableNotice } from '../../../lib/invoice-review'
import { useLocationZoneResolver } from '../../../lib/use-studio-zone'
import { colors } from '../../../lib/colors'

export default function InvoiceDetailScreen() {
  const { id } = useLocalSearchParams()
  const router = useRouter()
  const [data, setData] = useState(null)
  // TZ.14 (D3) — the approval day reads on the invoice studio's calendar.
  const zoneOf = useLocationZoneResolver()
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(null)
  const [pdfLoading, setPdfLoading] = useState(false)
  const [declining, setDeclining] = useState(false)
  const [reason, setReason] = useState('')
  const [actionError, setActionError] = useState(null)

  const fetch = useCallback(async () => {
    setError(null)
    const r = await getInvoice(id)
    if (r.success === false) {
      setError(r.error || 'Failed to load')
    } else {
      setData(r.data)
    }
  }, [id])

  useEffect(() => {
    setLoading(true)
    fetch().finally(() => setLoading(false))
  }, [fetch])

  async function onRefresh() {
    setRefreshing(true)
    await fetch()
    setRefreshing(false)
  }

  async function handleViewPdf() {
    setPdfLoading(true)
    try {
      const r = await getInvoicePdfUrl(id)
      if (r.success && r.url) {
        await WebBrowser.openBrowserAsync(r.url)
      } else {
        Alert.alert('PDF unavailable', r.error || 'Unknown error')
      }
    } finally {
      setPdfLoading(false)
    }
  }

  function confirmRevoke() {
    Alert.alert(
      'Revoke this submission?',
      'It stays in your history (and the approver\'s audit trail) but is no longer in the review queue. You can submit a fresh invoice for the same month afterwards.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Revoke', style: 'destructive', onPress: doRevoke },
      ]
    )
  }

  async function doRevoke() {
    setBusy('revoke')
    const r = await revokeInvoice(id)
    setBusy(null)
    if (r.success) {
      await fetch()
    } else {
      Alert.alert('Revoke failed', r.error || 'Unknown error')
    }
  }

  // Approver actions (owner/master). The routes enforce owner-at-location
  // / master independently of this UI.
  async function doApprove() {
    setBusy('approve'); setActionError(null)
    const r = await approveInvoice(id)
    setBusy(null)
    if (r.success === false) { setActionError(r.error || 'Could not approve'); return }
    await fetch()
  }
  async function doDecline() {
    if (!reason.trim()) { setActionError('Add a reason so the contractor can fix it.'); return }
    setBusy('decline'); setActionError(null)
    const r = await declineInvoice(id, reason.trim())
    setBusy(null)
    if (r.success === false) { setActionError(r.error || 'Could not decline'); return }
    setDeclining(false); setReason('')
    await fetch()
  }

  if (loading) {
    return (
      <View className="flex-1 bg-un1t-bg items-center justify-center">
        <ActivityIndicator color={colors.subtle} />
      </View>
    )
  }
  if (error || !data) {
    return (
      <View className="flex-1 bg-un1t-bg items-center justify-center p-6">
        <Text className="text-sm text-tone-rose-ink">{error || 'Not found'}</Text>
        <Pressable onPress={() => router.back()} className="mt-4">
          <Text className="text-sm text-un1t-accent-hover">Back</Text>
        </Pressable>
      </View>
    )
  }

  // INVOICEREVIEW.2 — honest lifecycle label (queued / sent to Xero / paid)
  // and the roster comparison, both computed server-side.
  const status = invoiceStatusBadge(data)
  const comparison = reviewComparisonView(data, zoneOf(data.location_id))
  // D4 UINITS.1 — no comparison because the roster could not be read: say so.
  const rosterNotice = rosterUnreadableNotice(data)

  return (
    <>
      <Stack.Screen
        options={{
          title: periodLabel(data.period_start),
          // invoices/[id] is the only screen in its sub-stack and is
          // pushed from (tabs)/invoices — iOS won't auto-render a
          // back chevron across the navigator boundary. Opt in.
          headerLeft: () => <BackHeaderLeft label="Invoices" fallbackHref="/(tabs)/invoices" />,
        }}
      />
      <ScrollView
        className="flex-1 bg-un1t-bg"
        contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.subtle} />}
      >
        {/* Header */}
        <View className="bg-un1t-surface border border-un1t-border rounded-2xl p-5 mb-4">
          <Text className="text-[13px] font-semibold text-un1t-subtle mb-1">Period</Text>
          <Text className="text-xl font-bold text-un1t-text mb-3">{periodLabel(data.period_start)}</Text>

          <Text className="text-[13px] font-semibold text-un1t-subtle mb-1">Amount</Text>
          <Text className="text-2xl font-bold text-un1t-text mb-3">
            €{Number(data.invoice_amount).toFixed(2)}
          </Text>

          {data.invoice_number ? (
            <>
              <Text className="text-[13px] font-semibold text-un1t-subtle mb-1">Your reference</Text>
              <Text className="text-sm text-un1t-text mb-3">{data.invoice_number}</Text>
            </>
          ) : null}

          <View className={`px-2 py-1 rounded-full flex-row items-center self-start ${status.bg}`}>
            <Ionicons name={status.icon} size={12} color={status.tint} />
            <Text className={`text-[13px] font-medium ml-1 ${status.text}`}>
              {status.label}
            </Text>
          </View>
        </View>

        {/* Decline reason banner */}
        {data.status === 'declined' && data.decline_reason && (
          <View className="bg-tone-apricot border-l-4 border-tone-apricot-ink p-4 mb-4 rounded-r-2xl">
            <Text className="text-[13px] font-semibold text-tone-apricot-ink mb-1">Reason for decline</Text>
            <Text className="text-sm text-un1t-text">{data.decline_reason}</Text>
            <Pressable
              onPress={() => router.push({ pathname: '/invoices/new', params: { resubmitMonth: monthKeyFromPeriod(data.period_start) } })}
              className="mt-3 bg-un1t-accent active:opacity-80 px-4 py-2.5 rounded-xl items-center"
            >
              <Text className="text-sm font-semibold text-white">Resubmit a corrected invoice</Text>
            </Pressable>
          </View>
        )}

        {/* PDF view */}
        <Pressable
          onPress={handleViewPdf}
          disabled={pdfLoading}
          className="bg-un1t-surface border border-un1t-border rounded-2xl p-4 mb-4 flex-row items-center active:opacity-70"
        >
          <View className="w-10 h-10 rounded-full bg-un1t-selected items-center justify-center">
            {pdfLoading
              ? <ActivityIndicator color={colors.accent} />
              : <Ionicons name="document-text" size={20} color={colors.accent} />}
          </View>
          <View className="flex-1 ml-3">
            <Text className="text-sm font-semibold text-un1t-text">View attachment</Text>
            <Text className="text-[13px] text-un1t-subtle">Opens in your browser</Text>
          </View>
          <Ionicons name="open-outline" size={18} color={colors.subtle} />
        </Pressable>

        {/* Roster vs invoice — reviewer only (the API sends it only to
            owner/master). Snapshot as approved once approved. */}
        <RosterComparison view={comparison} />
        <RosterUnreadable text={rosterNotice} />

        {/* Approver actions — owner/master reviewing a submitted invoice.
            The approve/decline routes enforce owner-at-location / master. */}
        {(data.viewer_role === 'owner' || data.viewer_role === 'master') && data.status === 'submitted' && (
          <View className="mb-4">
            {data.contractor?.full_name && (
              <Text className="text-[13px] text-un1t-subtle mb-2 px-1">Submitted by {data.contractor.full_name}</Text>
            )}
            {actionError && (
              <View className="bg-tone-rose border border-tone-rose rounded-xl p-3 mb-3">
                <Text className="text-un1t-danger text-sm">{actionError}</Text>
              </View>
            )}
            {!declining ? (
              <View className="flex-row gap-2">
                <Pressable onPress={doApprove} disabled={!!busy} className="flex-1 bg-un1t-accent active:opacity-80 px-4 py-3 rounded-xl items-center flex-row justify-center">
                  {busy === 'approve' ? <ActivityIndicator color={colors.bg} /> : <Ionicons name="checkmark" size={16} color={colors.bg} />}
                  <Text className="text-sm font-semibold text-white ml-2">Approve</Text>
                </Pressable>
                <Pressable onPress={() => { setDeclining(true); setActionError(null) }} disabled={!!busy} className="flex-1 bg-tone-rose border border-tone-rose active:opacity-70 px-4 py-3 rounded-xl items-center flex-row justify-center">
                  <Ionicons name="close" size={16} color={colors.danger} />
                  <Text className="text-sm font-semibold text-tone-rose-ink ml-2">Decline</Text>
                </Pressable>
              </View>
            ) : (
              <View>
                <TextInput
                  value={reason}
                  onChangeText={setReason}
                  placeholder="Why is this declined? (sent to the contractor)"
                  placeholderTextColor={colors.subtle}
                  multiline
                  className="rounded-xl border border-un1t-border bg-white px-3 py-2 text-un1t-text mb-2"
                  style={{ minHeight: 64 }}
                />
                <Pressable onPress={doDecline} disabled={!!busy || !reason.trim()} className={`px-4 py-3 rounded-xl items-center flex-row justify-center ${!reason.trim() ? 'bg-un1t-control' : 'bg-un1t-danger active:opacity-80'}`}>
                  {busy === 'decline' ? <ActivityIndicator color={colors.bg} /> : <Ionicons name="close-circle" size={16} color={reason.trim() ? colors.bg : colors.disabledText} />}
                  <Text className={`text-sm font-semibold ml-2 ${reason.trim() ? 'text-white' : 'text-un1t-disabled-text'}`}>Confirm decline</Text>
                </Pressable>
                <Pressable onPress={() => { setDeclining(false); setReason(''); setActionError(null) }} className="items-center mt-2" hitSlop={8}>
                  <Text className="text-sm text-un1t-subtle">Cancel</Text>
                </Pressable>
              </View>
            )}
          </View>
        )}

        {/* Audit timeline */}
        <View className="bg-un1t-surface border border-un1t-border rounded-2xl p-4 mb-4">
          <Text className="text-[13px] font-semibold text-un1t-subtle mb-3">Audit trail</Text>
          <Timeline data={data} />
        </View>

        {data.notes ? (
          <View className="bg-un1t-surface border border-un1t-border rounded-2xl p-4 mb-4">
            <Text className="text-[13px] font-semibold text-un1t-subtle mb-1">Your notes</Text>
            <Text className="text-sm text-un1t-text">{data.notes}</Text>
          </View>
        ) : null}

        {/* Revoke action — contractor only, submitted only */}
        {data.status === 'submitted' && data.viewer_role === 'self' && (
          <Pressable
            onPress={confirmRevoke}
            disabled={busy === 'revoke'}
            className="bg-tone-rose border border-tone-rose active:opacity-70 px-4 py-3 rounded-xl items-center flex-row justify-center"
          >
            {busy === 'revoke'
              ? <ActivityIndicator color={colors.danger} />
              : <Ionicons name="arrow-undo-outline" size={16} color={colors.danger} />}
            <Text className="text-sm font-semibold text-tone-rose-ink ml-2">Revoke this submission</Text>
          </Pressable>
        )}
      </ScrollView>
    </>
  )
}

function Timeline({ data }) {
  const events = []
  if (data.submitted_at) events.push({ ts: data.submitted_at, label: 'Submitted', tone: 'amber' })
  if (data.revoked_at) events.push({ ts: data.revoked_at, label: 'Revoked by you', sub: 'Submission pulled back. You can submit a fresh one for the same month.', tone: 'slate' })
  if (data.reviewed_at && data.status === 'declined') {
    events.push({ ts: data.reviewed_at, label: 'Declined', sub: data.reviewer?.full_name ? `by ${data.reviewer.full_name}` : null, tone: 'red' })
  }
  if (data.reviewed_at && (data.status === 'approved' || data.status === 'awaiting_accountant_review')) {
    events.push({ ts: data.reviewed_at, label: 'Approved', sub: data.reviewer?.full_name ? `by ${data.reviewer.full_name}` : null, tone: 'green' })
  }
  // Legacy direct-to-Xero forward (pre invoices_queue).
  if (data.xero_synced_at) events.push({ ts: data.xero_synced_at, label: 'Sent to Xero', tone: 'green' })
  events.sort((a, b) => new Date(a.ts) - new Date(b.ts))

  return (
    <View className="space-y-3">
      {events.map((e, i) => (
        <View key={i} className="flex-row gap-3">
          <View className={`w-2 h-2 rounded-full mt-2 ${dotColor(e.tone)}`} />
          <View className="flex-1">
            <Text className="text-sm font-medium text-un1t-text">{e.label}</Text>
            {e.sub ? <Text className="text-[13px] text-un1t-subtle mt-0.5">{e.sub}</Text> : null}
            <Text className="text-[13px] text-un1t-subtle mt-0.5">{formatTs(e.ts)}</Text>
          </View>
        </View>
      ))}
    </View>
  )
}

function dotColor(tone) {
  if (tone === 'green') return 'bg-un1t-accent'
  if (tone === 'red') return 'bg-un1t-danger'
  if (tone === 'amber') return 'bg-tone-apricot-ink'
  return 'bg-un1t-disabled-text'
}
function formatTs(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  return d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}
function monthKeyFromPeriod(periodStart) {
  return (periodStart || '').slice(0, 7)
}

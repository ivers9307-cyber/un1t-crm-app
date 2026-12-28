// INVOICEREVIEW.2 — roster vs invoice on the phone. Renders the model from
// lib/invoice-review.js reviewComparisonView(); all decisions (snapshot vs
// live, the "matches roster" tolerance, colours) live there, tested.
//
// RosterComparison        — renders a view you already have (invoice detail).
// InvoiceRosterCheck      — fetches GET /api/invoices/[id] (the same route
//                           the web review panel uses) and renders it; used
//                           on the Approvals inbox card so an approver sees
//                           the comparison BEFORE tapping Approve.
import { useEffect, useState } from 'react'
import { View, ActivityIndicator } from 'react-native'
import { Text } from '../ui/Text'
import { Ionicons } from '@expo/vector-icons'
import { getInvoice } from '../../lib/invoices-api'
import { reviewComparisonView, rosterUnreadableNotice } from '../../lib/invoice-review'
import { useLocationZoneResolver } from '../../lib/use-studio-zone'
import { colors } from '../../lib/colors'

function Rows({ rows }) {
  return rows.map((r) => (
    <View key={r.label} className="flex-row items-baseline justify-between py-0.5">
      <Text className="text-[13px] text-un1t-subtle">{r.label}</Text>
      <Text className={`text-sm ${r.emphasize ? 'font-semibold' : ''} ${r.warn ? 'text-tone-apricot-ink' : 'text-un1t-text'}`}>
        {r.value}{r.sub ? <Text className="text-[13px] text-un1t-subtle">{`  (${r.sub})`}</Text> : null}
      </Text>
    </View>
  ))
}

export function RosterComparison({ view, compact = false }) {
  if (!view) return null
  return (
    <View className={compact ? 'mt-2' : 'bg-un1t-surface border border-un1t-border rounded-2xl p-4 mb-4'}>
      <Text className="text-[13px] font-semibold text-un1t-subtle mb-1.5">{view.heading}</Text>
      <Rows rows={view.rows} />
      <View className="flex-row items-baseline justify-between py-0.5 mt-1 pt-1.5 border-t border-un1t-border">
        <Text className="text-[13px] text-un1t-subtle">Invoiced</Text>
        <Text className="text-sm font-semibold text-un1t-text">{view.invoiced}</Text>
      </View>
      <View className={`flex-row items-center self-start rounded-full px-2 py-1 mt-1.5 ${view.verdict.bg}`}>
        <Ionicons
          name={view.verdict.tone === 'green' ? 'checkmark-circle-outline' : 'alert-circle-outline'}
          size={12}
          color={view.verdict.tint}
        />
        <Text className={`text-[13px] font-semibold ml-1 ${view.verdict.text}`}>{view.verdict.summary}</Text>
      </View>
      {view.note ? <Text className="text-[13px] text-un1t-subtle mt-1.5">{view.note}</Text> : null}
      {view.current ? (
        <View className="mt-2 pt-2 border-t border-dashed border-un1t-border">
          <Text className="text-[13px] font-semibold text-un1t-subtle mb-1">{view.current.heading}</Text>
          <Rows rows={view.current.rows} />
          <Text className="text-[13px] text-un1t-subtle mt-0.5">{view.current.summary}</Text>
        </View>
      ) : null}
    </View>
  )
}

// D4 UINITS.1 — the roster could not be read and there is no comparison to
// show (rosterUnreadableNotice decides, tested). Said plainly, not blank.
export function RosterUnreadable({ text, compact = false }) {
  if (!text) return null
  return (
    <View className={`flex-row items-start rounded-xl bg-tone-apricot border border-tone-apricot ${compact ? 'mt-2 p-2' : 'p-3 mb-4'}`}>
      <Ionicons name="alert-circle-outline" size={14} color={colors.tone.apricot.ink} style={{ marginTop: 1 }} />
      <Text className="text-[13px] text-tone-apricot-ink ml-1.5 flex-1">{text}</Text>
    </View>
  )
}

export function InvoiceRosterCheck({ invoiceId }) {
  // TZ.14 (D3) — the approval day reads on the invoice studio's calendar.
  const zoneOf = useLocationZoneResolver()
  const [state, setState] = useState({ loading: true, data: null, error: null, notice: null })

  useEffect(() => {
    let alive = true
    getInvoice(invoiceId)
      .then((r) => {
        if (!alive) return
        if (r?.success === false || !r?.data) {
          // Don't echo the server text: the detail route 404s a caller who
          // holds the approvals permission without being owner/master.
          setState({ loading: false, data: null, error: 'Roster check unavailable.', notice: null })
        } else {
          setState({ loading: false, data: r.data, error: null, notice: rosterUnreadableNotice(r.data) })
        }
      }, () => {
        if (alive) setState({ loading: false, data: null, error: 'Roster check unavailable.', notice: null })
      })
    return () => { alive = false }
  }, [invoiceId])

  const view = state.data ? reviewComparisonView(state.data, zoneOf(state.data.location_id)) : null

  if (state.loading) {
    return (
      <View className="flex-row items-center mt-2">
        <ActivityIndicator size="small" color={colors.subtle} />
        <Text className="text-[13px] text-un1t-subtle ml-2">Checking roster…</Text>
      </View>
    )
  }
  if (!view && state.notice) return <RosterUnreadable text={state.notice} compact />
  if (!view) {
    return <Text className="text-[13px] text-un1t-subtle mt-2">{state.error || 'No roster comparison available.'}</Text>
  }
  return <RosterComparison view={view} compact />
}

// INV-M.1 — mobile bookkeeper queue. Lean counterpart of the web
// /invoices inbox for the two things worth doing from a phone:
//
//   • Multi-select + "Extract selected" — tap rows that have not been
//     read to select them, then queue them all to be read via
//     /bulk-queue-analysis, as the web does (INVMOBILE.1). Invoices are
//     read on arrival, so this is only for a row the reader stopped on.
//   • A red "Not in Xero" chip (XERO-CONTACT-RED.1 parity) on rows
//     whose Xero supplier contact is unresolved — read-only here;
//     matching/creating the supplier stays a web-inbox job.
//
// Everything else (PDF review, field edits, send-to-Xero) stays on
// the web inbox by design. Gated by the cross-platform `bookkeeper`
// permission — the same key the bulk routes enforce server-side.
import { useState, useCallback, useMemo, useEffect } from 'react'
import { View, ScrollView, Pressable, RefreshControl, ActivityIndicator } from 'react-native'
import { Text } from '../../../components/ui/Text'
import Button from '../../../components/ui/Button'
import Notice from '../../../components/ui/Notice'
import Tag from '../../../components/ui/Tag'
import { Stack, useFocusEffect } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { useAuth } from '../../../lib/auth-context'
import { canMobile } from '../../../lib/permissions'
import { listInvoicesQueue, bulkQueueAnalysis } from '../../../lib/invoices-queue-api'
import {
  isExtractable,
  xeroSupplierUnresolved,
  queueCounts,
  queueStatusMeta,
  SOURCE_LABEL,
} from '../../../lib/invoices-queue'
import BackHeaderLeft from '../../../components/BackHeaderLeft'
import { colors } from '../../../lib/colors'

// The queue's tone names, as the look's tag tones. The words say the stage.
const TONES = { amber: 'apricot', blue: 'apricot', purple: 'plum', slate: 'neutral' }

const SUMMARY_LABEL = { extracted: 'extracted', failed: 'failed', skipped: 'skipped', queued: 'queued' }

function formatReceivedAt(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}

function amountLabel(fields) {
  const total = Number(fields?.total)
  if (!Number.isFinite(total)) return null
  const cur = fields?.currency
  return !cur || cur === 'EUR' ? `€${total.toFixed(2)}` : `${cur} ${total.toFixed(2)}`
}

export default function BookkeeperQueue() {
  const { profile, activeLocation } = useAuth()
  // Same key the bulk routes enforce server-side (top-level web
  // permission, resolved cross-platform via canDashboard).
  const canView = canMobile(profile, 'bookkeeper', activeLocation)

  const [rows, setRows] = useState([])
  const [selected, setSelected] = useState(() => new Set())
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [summary, setSummary] = useState(null)

  const load = useCallback(async () => {
    const r = await listInvoicesQueue({ locationId: activeLocation?.id })
    if (r.success === false) { setError(r.error || 'Failed to load'); setRows([]); return }
    setError(null)
    setRows(Array.isArray(r.data) ? r.data : [])
  }, [activeLocation?.id])

  useFocusEffect(useCallback(() => {
    if (!canView) { setLoading(false); return }
    load().finally(() => setLoading(false))
  }, [canView, load]))

  // INV-BULK.3 parity — while any visible row is queued or mid-analysis,
  // silently re-fetch every 5s so the queue visibly drains.
  const queueActive = useMemo(
    () => rows.some((r) => r.analysis_queued_at && ['received', 'quality_approved'].includes(r.status)),
    [rows],
  )
  useEffect(() => {
    if (!queueActive) return undefined
    const t = setInterval(() => { load() }, 5000)
    return () => clearInterval(t)
  }, [queueActive, load])

  const extractableRows = useMemo(() => rows.filter(isExtractable), [rows])
  const selectedExtractableIds = useMemo(
    () => extractableRows.filter((r) => selected.has(r.id)).map((r) => r.id),
    [extractableRows, selected],
  )
  const allSelected = extractableRows.length > 0 && extractableRows.every((r) => selected.has(r.id))
  const anyUnresolved = useMemo(() => rows.some(xeroSupplierUnresolved), [rows])

  function toggle(id) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }
  function toggleAll() {
    setSelected(allSelected ? new Set() : new Set(extractableRows.map((r) => r.id)))
  }

  async function onRefresh() { setRefreshing(true); await load(); setRefreshing(false) }

  async function extractSelected() {
    const ids = selectedExtractableIds
    if (!ids.length || busy) return
    setBusy(true)
    setError(null)
    setSummary(null)
    try {
      const qr = await bulkQueueAnalysis(ids)
      if (qr.success === false) throw new Error(qr.error || 'Queue failed')
      setSummary(queueCounts(qr.data))
      setSelected(new Set()) // never re-send the same rows
      await load()
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <View className="flex-1 bg-un1t-bg">
      <Stack.Screen options={{ title: 'Bookkeeper queue', headerLeft: () => <BackHeaderLeft label="Accounting" fallbackHref="/accounting" /> }} />

      {!canView ? (
        <View className="py-16 items-center px-6">
          <Text className="text-base font-semibold text-un1t-text mt-3">Not available</Text>
          <Text className="text-[15px] text-un1t-subtle text-center mt-1">
            The bookkeeper queue needs the bookkeeper permission. Ask a master to grant it.
          </Text>
        </View>
      ) : (
        <>
          <View className="flex-row items-center justify-between px-4 pb-1">
            <Text className="flex-1 text-[15px] text-un1t-subtle">
              {loading ? 'Loading…' : `${rows.length} awaiting action`}
            </Text>
            {extractableRows.length > 0 && (
              <Pressable onPress={toggleAll} accessibilityRole="button" className="min-h-[44px] justify-center pl-3 active:opacity-60">
                <Text className="text-base font-medium text-un1t-accent">
                  {allSelected ? 'Clear selection' : `Select all (${extractableRows.length})`}
                </Text>
              </Pressable>
            )}
          </View>

          <ScrollView
            contentContainerClassName={`px-4 ${selected.size > 0 ? 'pb-28' : 'pb-10'}`}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />}
          >
            {error && <Notice tone="rose" className="mb-3">{error}</Notice>}
            {summary && (
              <View className="bg-un1t-surface rounded-2xl p-4 mb-3">
                <Text className="text-[15px] text-un1t-text">
                  Extract result: {Object.entries(summary).map(([k, v]) => `${v} ${SUMMARY_LABEL[k] || k}`).join(' · ') || 'nothing to do'}
                </Text>
              </View>
            )}

            {loading ? (
              <View className="py-12 items-center"><ActivityIndicator color={colors.accent} /></View>
            ) : rows.length === 0 ? (
              <View className="py-16 items-center px-6">
                <Ionicons name="file-tray-outline" size={30} color={colors.subtle} />
                <Text className="text-base font-semibold text-un1t-text mt-3">Queue is clear</Text>
                <Text className="text-[15px] text-un1t-subtle text-center mt-1">
                  Supplier invoices awaiting bookkeeper action at {activeLocation?.name || 'this studio'} show up here.
                </Text>
              </View>
            ) : (
              <>
                {rows.map((inv, i) => {
                  const f = inv.extracted_fields || {}
                  const meta = queueStatusMeta(inv)
                  const extractable = isExtractable(inv)
                  const checked = selected.has(inv.id)
                  const unresolved = xeroSupplierUnresolved(inv)
                  const amount = amountLabel(f)
                  return (
                    <Pressable
                      key={inv.id}
                      onPress={extractable ? () => toggle(inv.id) : undefined}
                      disabled={!extractable}
                      accessibilityRole={extractable ? 'checkbox' : undefined}
                      accessibilityState={extractable ? { checked } : undefined}
                      className={`-mx-4 min-h-[56px] px-4 py-3 flex-row items-center ${i > 0 ? 'border-t border-un1t-border' : ''} ${checked ? 'bg-un1t-selected' : ''} ${extractable ? 'active:bg-un1t-surface' : ''}`}
                    >
                      {extractable && (
                        <Ionicons
                          name={checked ? 'checkmark-circle' : 'ellipse-outline'}
                          size={24}
                          color={checked ? colors.accent : colors.subtle}
                          style={{ marginRight: 10 }}
                        />
                      )}
                      <View className="flex-1">
                        <View className="flex-row items-start justify-between mb-0.5">
                          <Text className="text-base font-medium text-un1t-text flex-1" numberOfLines={2}>
                            {f.supplier_name || inv.sender_email || inv.attachment_filename || '(no sender)'}
                          </Text>
                          {amount && <Text className="text-base font-semibold text-un1t-text ml-2">{amount}</Text>}
                        </View>
                        <Text className="text-[15px] text-un1t-subtle mb-1.5" numberOfLines={2}>
                          {SOURCE_LABEL[inv.source_type] || 'Invoice'} · {formatReceivedAt(inv.received_at)}
                          {inv.subject ? ` · ${inv.subject}` : ''}
                        </Text>
                        <View className="flex-row items-center gap-1.5 flex-wrap">
                          <Tag tone={TONES[meta.tone] || 'neutral'}>{meta.label}</Tag>
                          {unresolved && <Tag tone="rose">Not in Xero</Tag>}
                        </View>
                      </View>
                    </Pressable>
                  )
                })}
                {anyUnresolved && (
                  <Text className="text-[15px] text-un1t-subtle border-t border-un1t-border pt-3">
                    “Not in Xero” means the supplier isn’t matched to an existing Xero contact. Match or create it in the web invoices inbox before sending.
                  </Text>
                )}
              </>
            )}
          </ScrollView>

          {selected.size > 0 && (
            <View className="absolute inset-x-0 bottom-0 bg-white border-t border-un1t-border px-4 pt-3 pb-8 flex-row items-center">
              <Text className="text-base text-un1t-text font-medium flex-1">{selectedExtractableIds.length} selected</Text>
              <Button label="Clear" variant="ghost" onPress={() => setSelected(new Set())} disabled={busy} className="mr-1" />
              <Button
                label={busy ? 'Extracting…' : `Extract selected (${selectedExtractableIds.length})`}
                onPress={extractSelected}
                disabled={busy || selectedExtractableIds.length === 0}
                className="shrink"
              />
            </View>
          )}
        </>
      )}
    </View>
  )
}

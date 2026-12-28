// FTE-EXPENSES.2 (mobile) — claim detail + line item management.
//
// Surfaces:
//   - Period + status + totals at the top
//   - Items list (read-only for non-drafts)
//   - "Add item" inline form (draft only) with camera/photo/PDF
//     receipt capture
//   - Submit-for-approval button (draft, ≥1 item)
//   - Revoke button (submitted, submitter only)
//   - Delete-draft button (draft, no items required)
//   - Decline reason banner when status === 'declined'
//
// The add-item form uses expo-image-picker for camera + photo
// library and expo-document-picker for PDFs — same approach as the
// contractor invoice flow, just with the photo path added because
// receipt photos are the dominant input here (staff don't typically
// have PDF receipts for €4 of parking).

import { useState, useEffect, useCallback } from 'react'
import {
  View, ScrollView, Pressable, ActivityIndicator,
  Alert, Linking, RefreshControl,
} from 'react-native'
import { Text, TextInput } from '../../../components/ui/Text'
import Button from '../../../components/ui/Button'
import Notice from '../../../components/ui/Notice'
import SectionTitle from '../../../components/ui/SectionTitle'
import Tag from '../../../components/ui/Tag'
import { useLocalSearchParams, useRouter, useFocusEffect } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import * as ImagePicker from 'expo-image-picker'
import * as DocumentPicker from 'expo-document-picker'
import {
  getExpenseClaim, addExpenseItem, deleteExpenseItem,
  submitExpenseClaim, revokeExpenseClaim, deleteExpenseClaim,
  getReceiptUrl, periodLabel,
  EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LABELS,
} from '../../../lib/expenses-api'
// EXPENSELIFE.1 — badge from the server's honest lifecycle label. The old
// status map had no 'awaiting_accountant_review' entry, so opening an
// approved claim read `.bg` off undefined.
import { expenseStatusBadge } from '../../../lib/expense-review'
import AttachButton from '../../../components/invoices/AttachButton'
import { choiceClasses, choiceTextClasses } from '../../../lib/ui-styles'
import { dateOnlyLabel } from '../../../lib/studio-zone'
import { colors } from '../../../lib/colors'

export default function ExpenseClaimDetailScreen() {
  const { id } = useLocalSearchParams()
  const router = useRouter()
  const [claim, setClaim] = useState(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [addingItem, setAddingItem] = useState(false)

  const fetchDetail = useCallback(async () => {
    setError(null)
    const r = await getExpenseClaim(id)
    if (r.success === false) {
      setError(r.error || 'Failed to load')
      setClaim(null)
    } else {
      setClaim(r.data)
    }
  }, [id])

  useEffect(() => { setLoading(true); fetchDetail().finally(() => setLoading(false)) }, [fetchDetail])
  useFocusEffect(useCallback(() => { fetchDetail() }, [fetchDetail]))

  async function onRefresh() { setRefreshing(true); await fetchDetail(); setRefreshing(false) }

  async function doSubmit() {
    if (!claim) return
    if (claim.item_count === 0) {
      Alert.alert('Add an item first', 'You need at least one expense item before submitting.')
      return
    }
    Alert.alert(
      'Submit for approval?',
      `${claim.item_count} item${claim.item_count === 1 ? '' : 's'} totalling €${Number(claim.total_amount).toFixed(2)} will be sent for review. You won't be able to edit after this until the approver responds.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Submit', onPress: async () => {
          setBusy(true)
          const r = await submitExpenseClaim(id)
          setBusy(false)
          if (r.success === false) { Alert.alert('Failed', r.error || 'Could not submit'); return }
          fetchDetail()
        }},
      ]
    )
  }

  async function doRevoke() {
    Alert.alert(
      'Revoke this claim?',
      'You can edit and resubmit afterwards. This just pulls it back before the approver looks.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Revoke', style: 'destructive', onPress: async () => {
          setBusy(true)
          const r = await revokeExpenseClaim(id)
          setBusy(false)
          if (r.success === false) { Alert.alert('Failed', r.error || 'Could not revoke'); return }
          fetchDetail()
        }},
      ]
    )
  }

  async function doDelete() {
    Alert.alert(
      'Delete this draft?',
      'This removes the draft and any uploaded receipts. Cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: async () => {
          setBusy(true)
          const r = await deleteExpenseClaim(id)
          setBusy(false)
          if (r.success === false) { Alert.alert('Failed', r.error || 'Could not delete'); return }
          router.back()
        }},
      ]
    )
  }

  async function deleteItem(itemId) {
    Alert.alert('Remove this item?', '', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: async () => {
        setBusy(true)
        const r = await deleteExpenseItem(id, itemId)
        setBusy(false)
        if (r.success === false) { Alert.alert('Failed', r.error || 'Could not remove'); return }
        fetchDetail()
      }},
    ])
  }

  async function openReceipt(itemId) {
    const r = await getReceiptUrl(id, itemId)
    if (r.success === false || !r.url) { Alert.alert('Could not open receipt', r.error || 'No URL returned'); return }
    Linking.openURL(r.url)
  }

  if (loading) {
    return (
      <View className="flex-1 bg-un1t-bg items-center justify-center">
        <ActivityIndicator color={colors.accent} />
      </View>
    )
  }
  if (error || !claim) {
    return (
      <View className="flex-1 bg-un1t-bg p-6 items-center justify-center">
        <Ionicons name="alert-circle" size={32} color={colors.danger} />
        <Text className="text-[15px] text-tone-rose-ink mt-2 text-center">{error || 'Claim not found'}</Text>
      </View>
    )
  }

  const isMine = claim.viewer_role === 'self'
  const isDraft = claim.status === 'draft'
  const isSubmitted = claim.status === 'submitted'
  const statusStyle = expenseStatusBadge(claim)

  return (
    <View className="flex-1 bg-un1t-bg">
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 48 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />}
      >
        {/* Header card */}
        <View className="bg-un1t-surface rounded-2xl p-4 mb-3">
          <Text className="text-lg font-semibold text-un1t-text" accessibilityRole="header">{periodLabel(claim.period_start)}</Text>
          <Tag tone={statusStyle.tag} className="mt-1.5 mb-2">{statusStyle.label}</Tag>
          <Text className="text-[15px] text-un1t-subtle mb-3">
            {claim.profile?.full_name} · {claim.location?.name}
          </Text>
          <View className="flex-row flex-wrap items-end justify-between gap-2">
            <View>
              <Text className="text-[13px] text-un1t-subtle">Total</Text>
              <Text className="text-[28px] leading-[34px] font-semibold text-un1t-text">€{Number(claim.total_amount).toFixed(2)}</Text>
            </View>
            <View className="items-end">
              <Text className="text-[15px] text-un1t-subtle">
                {claim.item_count} item{claim.item_count === 1 ? '' : 's'}
              </Text>
              <Text className="text-[15px] text-un1t-subtle">
                incl. €{Number(claim.total_vat_amount).toFixed(2)} VAT
              </Text>
            </View>
          </View>
          {claim.notes && (
            <Text className="text-[15px] text-un1t-text mt-3">{claim.notes}</Text>
          )}
          {statusStyle.detail && (
            <Text className="text-[15px] text-un1t-subtle mt-2">Items: {statusStyle.detail}</Text>
          )}
        </View>

        {/* Decline reason callout */}
        {claim.status === 'declined' && claim.decline_reason && (
          <View className="bg-tone-rose rounded-2xl p-4 mb-3">
            <Text className="text-base text-tone-rose-ink font-semibold mb-1" accessibilityRole="header">Decline reason</Text>
            <Text className="text-[15px] leading-[21px] text-tone-rose-ink">{claim.decline_reason}</Text>
            <Text className="text-[15px] text-tone-rose-ink mt-2">
              You can start a new claim for the same month from the Expenses tab.
            </Text>
          </View>
        )}

        {/* Items list */}
        <View className="mb-4">
          <SectionTitle className="mt-3 mb-1" right={<Text className="text-[15px] text-un1t-subtle">{claim.items?.length || 0}</Text>}>Items</SectionTitle>
          {(!claim.items || claim.items.length === 0) ? (
            <View className="py-4">
              <Text className="text-[15px] text-un1t-subtle">
                {isDraft && isMine
                  ? 'No items yet. Tap "Add item" below to capture your first receipt.'
                  : 'No items.'}
              </Text>
            </View>
          ) : (
            claim.items.map((it, i) => (
              <View key={it.id} className={`min-h-[56px] py-3 flex-row items-center ${i > 0 ? 'border-t border-un1t-border' : ''}`}>
                <View className="flex-1 mr-3">
                  <View className="flex-row flex-wrap items-baseline gap-x-2 mb-0.5">
                    <Text className="text-base text-un1t-text font-semibold">€{Number(it.amount).toFixed(2)}</Text>
                    <Text className="text-[15px] text-un1t-text">{EXPENSE_CATEGORY_LABELS[it.category]}</Text>
                  </View>
                  <Text className="text-[15px] text-un1t-subtle">
                    {dateOnlyLabel(it.expense_date)}{it.vendor ? ` · ${it.vendor}` : ''}
                  </Text>
                  {it.description && (
                    <Text className="text-[15px] text-un1t-subtle mt-0.5" numberOfLines={2}>{it.description}</Text>
                  )}
                </View>
                <View className="flex-row items-center -mr-2">
                  {it.receipt_path && (
                    <Pressable onPress={() => openReceipt(it.id)} accessibilityRole="button" accessibilityLabel="Open the receipt" className="w-[44px] h-[44px] items-center justify-center active:opacity-60">
                      <Ionicons name="document-text-outline" size={22} color={colors.accent} />
                    </Pressable>
                  )}
                  {isDraft && isMine && (
                    <Pressable onPress={() => deleteItem(it.id)} accessibilityRole="button" accessibilityLabel="Remove this item" className="w-[44px] h-[44px] items-center justify-center active:opacity-60">
                      <Ionicons name="trash-outline" size={20} color={colors.danger} />
                    </Pressable>
                  )}
                </View>
              </View>
            ))
          )}
        </View>

        {/* Add-item form (draft only, submitter only) */}
        {isDraft && isMine && (
          addingItem ? (
            <AddItemForm
              claimId={id}
              busy={busy}
              setBusy={setBusy}
              onCancel={() => setAddingItem(false)}
              onSaved={() => { setAddingItem(false); fetchDetail() }}
            />
          ) : (
            <Button
              label="Add item"
              variant={claim.item_count > 0 ? 'secondary' : 'primary'}
              onPress={() => setAddingItem(true)}
              icon={<Ionicons name="add" size={20} color={claim.item_count > 0 ? colors.text : colors.bg} />}
              className="mb-2"
            />
          )
        )}

        {/* Action buttons */}
        {isDraft && isMine && claim.item_count > 0 && !addingItem && (
          <Button label="Submit for approval" onPress={doSubmit} disabled={busy} loading={busy} className="mb-2" />
        )}

        {isSubmitted && isMine && (
          <Button label="Revoke claim" variant="quietDanger" onPress={doRevoke} disabled={busy} className="mb-2" />
        )}

        {isDraft && isMine && !addingItem && (
          <Button label="Delete draft" variant="quietDanger" onPress={doDelete} disabled={busy} />
        )}
      </ScrollView>
    </View>
  )
}

// -------------------------------------------------------------------
// Add-item inline form. Same field set as the web version but
// optimised for one-thumb data entry — category as chips, big VAT
// stepper buttons might come in a follow-up.
// -------------------------------------------------------------------
function AddItemForm({ claimId, busy, setBusy, onCancel, onSaved }) {
  const today = new Date().toISOString().slice(0, 10)
  const [form, setForm] = useState({
    expense_date: today,
    category: 'travel',
    amount: '',
    vat_amount: '',
    vendor: '',
    description: '',
    receipt: null,
  })
  const [error, setError] = useState(null)

  // INVOICES-QUEUE.1 PR 3 — Claude Vision OCR removed from this
  // surface. The submitter just attaches the receipt; OCR runs
  // later from the bookkeeper's Analyse action inside /invoices.

  function attachReceipt(receipt) {
    setForm((f) => ({ ...f, receipt }))
  }

  async function captureFromCamera() {
    setError(null)
    const perm = await ImagePicker.requestCameraPermissionsAsync()
    if (perm.status !== 'granted') { setError('Camera permission denied. Grant it in Settings.'); return }
    const r = await ImagePicker.launchCameraAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      quality: 0.85,
      base64: false,
    })
    if (r.canceled || !r.assets?.[0]) return
    const a = r.assets[0]
    attachReceipt({
      uri: a.uri,
      name: a.fileName || `receipt-${Date.now()}.jpg`,
      mimeType: a.mimeType || 'image/jpeg',
    })
  }

  async function pickFromLibrary() {
    setError(null)
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync()
    if (perm.status !== 'granted') { setError('Photo library permission denied. Grant it in Settings.'); return }
    const r = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      quality: 0.85,
      base64: false,
    })
    if (r.canceled || !r.assets?.[0]) return
    const a = r.assets[0]
    attachReceipt({
      uri: a.uri,
      name: a.fileName || `receipt-${Date.now()}.jpg`,
      mimeType: a.mimeType || 'image/jpeg',
    })
  }

  async function pickPdf() {
    setError(null)
    const r = await DocumentPicker.getDocumentAsync({
      type: ['application/pdf', 'image/*'],
      multiple: false,
      copyToCacheDirectory: true,
    })
    if (r.canceled || !r.assets?.[0]) return
    const a = r.assets[0]
    attachReceipt({
      uri: a.uri,
      name: a.name || `receipt-${Date.now()}.pdf`,
      mimeType: a.mimeType || 'application/pdf',
    })
  }

  async function submit() {
    setError(null)
    if (!form.amount || Number(form.amount) <= 0) { setError('Amount must be greater than zero.'); return }
    setBusy(true)
    // MOBILE-UPLOAD.1 — cleared in a `finally`, always. This used to await
    // bare: a rejection left the button spinning with nothing on screen to
    // say why, the same defect that hid the broken receipt upload for weeks.
    try {
      const r = await addExpenseItem({
        claimId,
        expenseDate: form.expense_date,
        category: form.category,
        amount: form.amount,
        vatAmount: form.vat_amount || 0,
        vendor: form.vendor || null,
        description: form.description || null,
        receipt: form.receipt,
      })
      if (!r || r.success === false) { setError(r?.error || 'Could not add item'); return }
      onSaved()
    } catch (err) {
      setError(`Could not add item: ${err?.message || err}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <View className="bg-un1t-surface rounded-2xl p-4 mb-3">
      <Text className="text-lg font-semibold text-un1t-text mb-3" accessibilityRole="header">Add expense item</Text>

      {/* Receipt capture */}
      <Text className="text-[15px] font-medium text-un1t-text mb-1">Receipt</Text>
      {form.receipt ? (
        <>
          <View className="flex-row items-center justify-between bg-un1t-bg border border-un1t-border rounded-[10px] pl-3 mb-3">
            <View className="flex-row items-center gap-2 flex-1 min-w-0">
              <Ionicons name="document-attach" size={18} color={colors.accent} />
              <Text className="text-[15px] text-un1t-text flex-1" numberOfLines={1}>{form.receipt.name}</Text>
            </View>
            <Pressable
              onPress={() => {
                setForm({ ...form, receipt: null })
              }}
              accessibilityRole="button"
              accessibilityLabel="Remove the receipt"
              className="w-[44px] min-h-[46px] items-center justify-center active:opacity-60"
            >
              <Ionicons name="close" size={18} color={colors.danger} />
            </Pressable>
          </View>

          {/* INVOICES-QUEUE.1 PR 3 — OCR banner removed. Claude
              Vision runs from the bookkeeper's queue, not here. */}
        </>
      ) : (
        <View className="flex-row gap-2 mb-3">
          <AttachButton icon="camera-outline" label="Camera" onPress={captureFromCamera} />
          <AttachButton icon="images-outline" label="Photos" onPress={pickFromLibrary} />
          <AttachButton icon="document-outline" label="File" onPress={pickPdf} />
        </View>
      )}

      {/* Category */}
      <Text className="text-[15px] font-medium text-un1t-text mb-1">Category</Text>
      <View className="flex-row flex-wrap gap-2 mb-3">
        {EXPENSE_CATEGORIES.map((c) => (
          <Pressable
            key={c}
            onPress={() => setForm({ ...form, category: c })}
            accessibilityRole="button"
            accessibilityState={{ selected: form.category === c }}
            className={choiceClasses({ active: form.category === c })}
          >
            <Text className={choiceTextClasses({ active: form.category === c })}>
              {EXPENSE_CATEGORY_LABELS[c]}
            </Text>
          </Pressable>
        ))}
      </View>

      {/* Amount + VAT */}
      <View className="flex-row gap-2 mb-3">
        <View className="flex-1">
          <Text className="text-[15px] font-medium text-un1t-text mb-1">Amount (€)</Text>
          <TextInput
            value={form.amount}
            accessibilityLabel="Amount in euro"
            onChangeText={(v) => setForm({ ...form, amount: v })}
            keyboardType="decimal-pad"
            placeholder="0.00"
            placeholderTextColor={colors.subtle}
            className="min-h-[46px] rounded-[10px] border border-un1t-border bg-white px-3 py-2 text-base text-un1t-text"
          />
        </View>
        <View className="flex-1">
          <Text className="text-[15px] font-medium text-un1t-text mb-1">VAT (€)</Text>
          <TextInput
            value={form.vat_amount}
            accessibilityLabel="VAT in euro"
            onChangeText={(v) => setForm({ ...form, vat_amount: v })}
            keyboardType="decimal-pad"
            placeholder="0.00"
            placeholderTextColor={colors.subtle}
            className="min-h-[46px] rounded-[10px] border border-un1t-border bg-white px-3 py-2 text-base text-un1t-text"
          />
        </View>
      </View>

      {/* Date */}
      <Text className="text-[15px] font-medium text-un1t-text mb-1">Date</Text>
      <TextInput
        value={form.expense_date}
        accessibilityLabel="Date, year month day"
        onChangeText={(v) => setForm({ ...form, expense_date: v })}
        placeholder="YYYY-MM-DD"
        placeholderTextColor={colors.subtle}
        className="min-h-[46px] rounded-[10px] border border-un1t-border bg-white px-3 py-2 text-base text-un1t-text mb-3"
      />

      {/* Vendor + description (optional) */}
      <Text className="text-[15px] font-medium text-un1t-text mb-1">Vendor (optional)</Text>
      <TextInput
        value={form.vendor}
        accessibilityLabel="Vendor, optional"
        onChangeText={(v) => setForm({ ...form, vendor: v })}
        placeholder="e.g. Irish Rail"
        placeholderTextColor={colors.subtle}
        maxLength={200}
        className="min-h-[46px] rounded-[10px] border border-un1t-border bg-white px-3 py-2 text-base text-un1t-text mb-3"
      />

      <Text className="text-[15px] font-medium text-un1t-text mb-1">Description (optional)</Text>
      <TextInput
        value={form.description}
        accessibilityLabel="Description, optional"
        onChangeText={(v) => setForm({ ...form, description: v })}
        placeholder="What was this for?"
        placeholderTextColor={colors.subtle}
        maxLength={500}
        className="min-h-[46px] rounded-[10px] border border-un1t-border bg-white px-3 py-2 text-base text-un1t-text mb-3"
      />

      {error && <Notice tone="rose" className="mb-3">{error}</Notice>}

      <View className="flex-row gap-2">
        <Button label="Cancel" variant="secondary" onPress={onCancel} className="flex-1" />
        <Button label="Save item" onPress={submit} disabled={busy || !form.amount} loading={busy} className="flex-1" />
      </View>
    </View>
  )
}

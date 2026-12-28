// FTE-EXPENSES.2 (mobile) — create a new draft expense claim.
//
// Modal screen presented from the Expenses tab's FAB. Picks a month
// + location, creates the draft via POST /api/expenses, then
// routes straight to /expenses/[id] so the operator can start
// adding line items.
//
// Mirrors mobile/app/invoices/new.jsx but doesn't take an amount /
// PDF here — the claim is just a header; receipts are added inside
// the detail screen.

import { useState, useMemo } from 'react'
import {
  ScrollView,
  KeyboardAvoidingView, Platform,
} from 'react-native'
import { Text, TextInput } from '../../../components/ui/Text'
import Button from '../../../components/ui/Button'
import Field from '../../../components/ui/Field'
import Notice from '../../../components/ui/Notice'
import { useRouter } from 'expo-router'
import { useAuth } from '../../../lib/auth-context'
import {
  createExpenseClaim, recentMonthOptions, defaultMonthKey,
} from '../../../lib/expenses-api'
import ChoiceChips from '../../../components/ChoiceChips'
import { colors } from '../../../lib/colors'

export default function NewExpenseClaimScreen() {
  const router = useRouter()
  const { activeLocation, profile } = useAuth()

  const months = useMemo(() => recentMonthOptions(new Date(), 6), [])
  const [monthKey, setMonthKey] = useState(defaultMonthKey())
  const [locationId, setLocationId] = useState(
    activeLocation?.id || profile?.locations?.[0]?.id || ''
  )
  const [notes, setNotes] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState(null)

  const availableLocations = profile?.locations || (activeLocation ? [activeLocation] : [])

  async function submit() {
    if (!locationId) { setError('Pick a location.'); return }
    setSubmitting(true); setError(null)
    const r = await createExpenseClaim({
      monthKey,
      locationId,
      notes: notes.trim() || null,
    })
    setSubmitting(false)
    if (r.success === false) {
      setError(r.error || 'Could not create claim')
      return
    }
    // Replace so back-button from detail goes to the tab, not back
    // to the new-claim modal.
    router.replace(`/expenses/${r.data.id}`)
  }

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} className="flex-1 bg-un1t-bg">
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 48 }}>
        <Text className="text-[15px] text-un1t-subtle mb-5">
          One claim per month per studio. Add receipts as you capture them, then submit at month-end.
        </Text>

        <Field label="Month" className="mb-5">
          <ChoiceChips options={months} value={monthKey} onChange={setMonthKey} />
        </Field>

        {availableLocations.length > 1 && (
          <Field label="Studio" className="mb-5">
            <ChoiceChips options={availableLocations.map((l) => ({ key: l.id, label: l.name }))} value={locationId} onChange={setLocationId} />
          </Field>
        )}

        <Field label="Notes (optional)" className="mb-5">
          <TextInput
            value={notes}
            onChangeText={setNotes}
            placeholder="e.g. Berlin trip + office supplies for studio reset"
            placeholderTextColor={colors.subtle}
            multiline
            numberOfLines={3}
            maxLength={2000}
            accessibilityLabel="Notes, optional"
            className="rounded-[10px] border border-un1t-border bg-white px-3 py-2 text-base text-un1t-text"
            style={{ minHeight: 80, textAlignVertical: 'top' }}
          />
        </Field>

        {error && <Notice tone="rose" className="mb-4">{error}</Notice>}

        <Button
          label="Create draft"
          onPress={submit}
          disabled={submitting || !locationId}
          loading={submitting}
        />
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

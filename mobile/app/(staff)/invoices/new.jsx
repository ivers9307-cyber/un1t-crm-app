// Submit a new invoice. Modal-presented from the Invoices tab.
// The attachment is a PDF (expo-document-picker) OR a photo of a paper
// receipt taken / chosen on the phone (expo-image-picker, SPEND.P1);
// it uploads direct-to-storage via submitInvoice().
//
// `resubmitMonth` query param pre-selects the month and is set by
// the "Resubmit a corrected invoice" button on a declined detail
// page. Otherwise default = previous calendar month.

import { useState, useMemo, useEffect } from 'react'
import {
  View, Pressable, ScrollView,
  Alert, KeyboardAvoidingView, Platform,
} from 'react-native'
import { Text, TextInput } from '../../../components/ui/Text'
import Button from '../../../components/ui/Button'
import Field from '../../../components/ui/Field'
import Notice from '../../../components/ui/Notice'
import { useRouter, useLocalSearchParams, Stack } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import * as DocumentPicker from 'expo-document-picker'
import * as ImagePicker from 'expo-image-picker'
import { useAuth } from '../../../lib/auth-context'
import {
  submitInvoice, recentMonthOptions, defaultMonthKey,
} from '../../../lib/invoices-api'
import AttachButton from '../../../components/invoices/AttachButton'
import { choiceClasses, choiceTextClasses } from '../../../lib/ui-styles'
import { colors } from '../../../lib/colors'

const MAX_BYTES = 10 * 1024 * 1024 // 10 MB — matches the server cap

// expo-image-picker re-encodes captures to JPEG in practice; synthesise
// the stored filename's extension from the asset's real MIME so the
// extension always matches the bytes (an iPhone may report a stale .HEIC
// name on a re-encoded JPEG).
function extFromMime(mime) {
  switch (mime) {
    case 'image/png': return 'png'
    case 'image/webp': return 'webp'
    case 'image/heic': return 'heic'
    case 'image/heif': return 'heif'
    case 'application/pdf': return 'pdf'
    default: return 'jpg'
  }
}

export default function NewInvoiceScreen() {
  const { activeLocation } = useAuth()
  const router = useRouter()
  const params = useLocalSearchParams()

  const months = useMemo(() => recentMonthOptions(new Date(), 6), [])
  const [month, setMonth] = useState(
    typeof params.resubmitMonth === 'string' ? params.resubmitMonth : defaultMonthKey()
  )
  const [amount, setAmount] = useState('')
  const [invoiceNumber, setInvoiceNumber] = useState('')
  const [notes, setNotes] = useState('')
  const [file, setFile] = useState(null) // { uri, name, mimeType, size }
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => {
    // If the URL had a resubmitMonth and the user navigates away then
    // back without a fresh param, don't clobber their selection.
    if (typeof params.resubmitMonth === 'string' && params.resubmitMonth !== month) {
      setMonth(params.resubmitMonth)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.resubmitMonth])

  async function pickPdf() {
    setError(null)
    const r = await DocumentPicker.getDocumentAsync({
      type: 'application/pdf',
      multiple: false,
      copyToCacheDirectory: true,
    })
    if (r.canceled) return
    const asset = r.assets?.[0]
    if (!asset) return
    if (asset.size && asset.size > MAX_BYTES) {
      setError('PDF must be 10 MB or less.')
      return
    }
    setFile({
      uri: asset.uri,
      name: asset.name || 'invoice.pdf',
      mimeType: asset.mimeType || 'application/pdf',
      size: asset.size,
    })
  }

  function applyImageAsset(asset) {
    if (asset.fileSize && asset.fileSize > MAX_BYTES) {
      setError('Photo must be 10 MB or less.')
      return
    }
    const mime = asset.mimeType || 'image/jpeg'
    setFile({
      uri: asset.uri,
      name: `receipt-${Date.now()}.${extFromMime(mime)}`,
      mimeType: mime,
      size: asset.fileSize || 0,
    })
  }

  async function pickFromCamera() {
    setError(null)
    const perm = await ImagePicker.requestCameraPermissionsAsync()
    if (!perm.granted) {
      Alert.alert('Camera permission', 'Allow camera access to photograph a receipt.')
      return
    }
    const r = await ImagePicker.launchCameraAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      quality: 0.7,
      allowsEditing: false,
    })
    if (r.canceled || !r.assets?.[0]) return
    applyImageAsset(r.assets[0])
  }

  async function pickFromLibrary() {
    setError(null)
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync()
    if (!perm.granted) {
      Alert.alert('Photos permission', 'Allow photo library access to attach a receipt.')
      return
    }
    const r = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      quality: 0.7,
      allowsEditing: false,
      selectionLimit: 1,
    })
    if (r.canceled || !r.assets?.[0]) return
    applyImageAsset(r.assets[0])
  }

  async function handleSubmit() {
    setError(null)
    if (!file) {
      setError('Please attach a receipt or invoice.')
      return
    }
    const amt = Number(amount)
    if (!Number.isFinite(amt) || amt <= 0) {
      setError('Amount must be a positive number.')
      return
    }
    if (!activeLocation?.id) {
      setError('No active location — pick a studio in the side menu before submitting.')
      return
    }
    setSubmitting(true)
    try {
      const r = await submitInvoice({
        monthKey: month,
        amount: amt,
        invoiceNumber: invoiceNumber.trim() || null,
        notes: notes.trim() || null,
        locationId: activeLocation.id,
        file,
      })
      if (!r.success) {
        setError(r.error || 'Submit failed')
        setSubmitting(false)
        return
      }
      // Done — pop back to the list. The list re-fetches on focus.
      router.back()
    } catch (e) {
      setError(e?.message || 'Submit failed')
      setSubmitting(false)
    }
  }

  return (
    <>
      <Stack.Screen options={{ title: 'New invoice' }} />
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        className="flex-1 bg-un1t-bg"
      >
        <ScrollView
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 48 }}
          keyboardShouldPersistTaps="handled"
        >
          <Text className="text-[15px] text-un1t-subtle mb-5">
            One invoice per calendar month. PDF or photo, max 10 MB.
            {activeLocation?.name ? ` Submitting for ${activeLocation.name}. To change it, switch studio first.` : ''}
          </Text>

          {/* Period chips */}
          <Field className="mb-4" label="Period">
            <View className="flex-row flex-wrap gap-2">
              {months.map((m) => {
                const selected = m.key === month
                return (
                  <Pressable
                    key={m.key}
                    onPress={() => setMonth(m.key)}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    className={choiceClasses({ active: selected })}
                  >
                    <Text className={choiceTextClasses({ active: selected })}>
                      {m.label}
                    </Text>
                  </Pressable>
                )
              })}
            </View>
          </Field>

          <Field className="mb-4" label="Amount (€)">
            <TextInput
              keyboardType="decimal-pad"
              accessibilityLabel="Amount in euro"
              value={amount}
              onChangeText={setAmount}
              placeholder="e.g. 1250.00"
              placeholderTextColor={colors.subtle}
              className="min-h-[46px] rounded-[10px] border border-un1t-border bg-white px-3 py-2 text-base text-un1t-text"
            />
          </Field>

          <Field className="mb-4" label="Your invoice reference (optional)">
            <TextInput
              value={invoiceNumber}
              accessibilityLabel="Your invoice reference, optional"
              onChangeText={setInvoiceNumber}
              placeholder="e.g. INV-2026-04"
              placeholderTextColor={colors.subtle}
              maxLength={50}
              className="min-h-[46px] rounded-[10px] border border-un1t-border bg-white px-3 py-2 text-base text-un1t-text"
            />
          </Field>

          <Field className="mb-4" label="Notes (optional)">
            <TextInput
              value={notes}
              accessibilityLabel="Notes, optional"
              onChangeText={setNotes}
              multiline
              numberOfLines={3}
              maxLength={500}
              placeholder="Anything the approver should know"
              placeholderTextColor={colors.subtle}
              className="min-h-[46px] rounded-[10px] border border-un1t-border bg-white px-3 py-2 text-base text-un1t-text"
              style={{ minHeight: 80, textAlignVertical: 'top' }}
            />
          </Field>

          <Field className="mb-4" label="Receipt or invoice">
            {file ? (
              <View className="bg-un1t-surface rounded-2xl pl-4 mb-3 flex-row items-center">
                <Ionicons
                  name={file.mimeType === 'application/pdf' ? 'document-text' : 'image'}
                  size={20}
                  color={colors.accent}
                />
                <View className="flex-1 ml-3 py-3">
                  <Text className="text-base font-medium text-un1t-text" numberOfLines={1}>
                    {file.name}
                  </Text>
                  <Text className="text-[13px] text-un1t-subtle mt-0.5">
                    {file.size ? `${(file.size / 1024 / 1024).toFixed(2)} MB · ` : ''}Attached
                  </Text>
                </View>
                <Pressable onPress={() => setFile(null)} accessibilityRole="button" accessibilityLabel="Remove the attachment" className="w-[48px] min-h-[48px] items-center justify-center active:opacity-60">
                  <Ionicons name="close-circle" size={22} color={colors.subtle} />
                </Pressable>
              </View>
            ) : null}
            <View className="flex-row gap-2">
              <AttachButton icon="camera-outline" label="Take photo" onPress={pickFromCamera} />
              <AttachButton icon="image-outline" label="Photo" onPress={pickFromLibrary} />
              <AttachButton icon="document-text-outline" label="PDF" onPress={pickPdf} />
            </View>
            <Text className="text-[13px] text-un1t-subtle mt-2">
              {file ? 'Pick again to replace.' : 'Photograph a paper receipt or attach a PDF.'}
            </Text>
          </Field>

          {error && <Notice tone="rose" className="mb-4">{error}</Notice>}

          <Button
            label={submitting ? 'Submitting…' : 'Submit invoice'}
            onPress={handleSubmit}
            disabled={submitting}
            loading={submitting}
            icon={<Ionicons name="cloud-upload-outline" size={18} color={colors.bg} />}
            className="mt-2"
          />
        </ScrollView>
      </KeyboardAvoidingView>
    </>
  )
}

// Contract detail + sign + decline. Mobile equivalent of the
// web /account/contracts/[id] page.
//
// On open, GETs the contract (server flips issued -> viewed
// automatically). Renders the frozen body_rendered as a long
// scrollable text block, then the dual-signature block. If
// status is issued/viewed, a sign sheet appears at the bottom
// with a typed-name field + decline option.

import { useState, useEffect, useCallback } from 'react'
import {
  View, ScrollView, ActivityIndicator,
  KeyboardAvoidingView, Platform, Alert,
} from 'react-native'
import Markdown from 'react-native-markdown-display'
import { Ionicons } from '@expo/vector-icons'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { Text, TextInput } from '../../../components/ui/Text'
import { Button, Notice } from '../../../components/ui'
import { colors } from '../../../lib/colors'
import { useAuth } from '../../../lib/auth-context'
import { useSetup } from '../../../lib/setup-context'
import { SETUP_HOME } from '../../../lib/setup'
import { useLocationZone } from '../../../lib/use-studio-zone'
import { studioDateTimeLabel } from '../../../lib/studio-zone'
import { useBrand } from '../../../lib/use-brand'
import { getContract, signContract, declineContract } from '../../../lib/contracts-api'

// CONTRACTS-MD.1 — markdown styles for the frozen body_rendered.
// Mirrors the web ContractBody component (src/components/ContractBody.jsx)
// so the document reads the same on web and mobile. react-native-markdown-display
// wraps markdown-it, which defaults to `html: false` — any raw HTML in a
// template body (e.g. a stray <script>) is rendered as inert literal text,
// never parsed or executed.
const BODY_FONT = Platform.OS === 'ios' ? 'Georgia' : 'serif'
const markdownStyles = {
  body: { fontSize: 15, lineHeight: 24, color: colors.text, fontFamily: BODY_FONT },
  heading1: { fontSize: 22, fontWeight: 'bold', marginTop: 16, marginBottom: 8, color: colors.text },
  heading2: { fontSize: 19, fontWeight: 'bold', marginTop: 14, marginBottom: 6, color: colors.text },
  heading3: { fontSize: 17, fontWeight: '600', marginTop: 12, marginBottom: 6, color: colors.text },
  heading4: { fontSize: 16, fontWeight: '600', marginTop: 10, marginBottom: 4, color: colors.text },
  heading5: { fontSize: 15, fontWeight: '600', marginTop: 8, marginBottom: 4, color: colors.text },
  heading6: { fontSize: 15, fontWeight: '600', marginTop: 8, marginBottom: 4, color: colors.text },
  paragraph: { marginTop: 0, marginBottom: 12 },
  strong: { fontWeight: 'bold' },
  em: { fontStyle: 'italic' },
  bullet_list: { marginBottom: 12 },
  ordered_list: { marginBottom: 12 },
  list_item: { marginBottom: 4 },
  hr: { backgroundColor: colors.border, height: 1, marginVertical: 16 },
  link: { textDecorationLine: 'underline', color: colors.text },
  blockquote: {
    borderLeftWidth: 2, borderLeftColor: colors.border, paddingLeft: 12,
    fontStyle: 'italic', color: colors.subtle, marginBottom: 12,
  },
  code_inline: {
    backgroundColor: colors.surface, paddingHorizontal: 4, borderRadius: 4,
    fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace',
  },
}

// The document keeps its own typeface; the page around it is in the app's.
const docFont = { fontFamily: BODY_FONT }

const STATUS_LABEL = {
  issued:   'Awaiting your signature',
  viewed:   'Awaiting your signature',
  signed:   'Signed',
  declined: 'You declined this contract',
  revoked:  'Withdrawn',
}


export default function ContractDetail() {
  const { id } = useLocalSearchParams()
  const { profile } = useAuth()
  const router = useRouter()
  // ONBOARD.6 — a new person opens this from their setup, and goes back to it.
  const { setup, reload: reloadSetup } = useSetup()
  const [contract, setContract] = useState(null)
  // W1.S5 — the issuing studio's brand: the contract's OWN location, not the
  // staffer's active one (a contract from another studio names that studio).
  // useBrand falls back to the active location while the contract is still
  // null; bare "Your studio" until it loads, never a gym literal.
  const { companyName } = useBrand(contract?.location_id)
  // TZ.14 (D3) — issued/signed times in the issuing studio's zone, with the
  // zone's abbreviation when it is not this phone's.
  const tz = useLocationZone(contract?.location_id)
  const fmtDate = (iso) => studioDateTimeLabel(iso, tz)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [signature, setSignature] = useState('')
  const [busy, setBusy] = useState(false)
  const [showDecline, setShowDecline] = useState(false)
  const [declineReason, setDeclineReason] = useState('')

  const load = useCallback(async () => {
    setError(null)
    const res = await getContract(id)
    if (res.success) {
      setContract(res.data)
      // Pre-fill signature with the user's name as a starting point.
      // They can edit before submit.
      if (!signature && profile?.full_name) setSignature(profile.full_name)
    } else {
      setError(res.error || 'Failed to load')
    }
    setLoading(false)
  }, [id, profile?.full_name, signature])

  useEffect(() => {
    load()
  }, [load])

  async function handleSign() {
    if (!signature.trim()) {
      Alert.alert('Signature required', 'Type your full name to sign.')
      return
    }
    setBusy(true)
    const res = await signContract(id, signature.trim())
    setBusy(false)
    if (!res.success) {
      Alert.alert('Could not sign', res.error || 'Try again.')
      return
    }
    // Refresh — page now shows signed state.
    await Promise.all([load(), reloadSetup()])
  }

  async function handleDecline() {
    if (!declineReason.trim()) {
      Alert.alert('Reason required', 'Tell us briefly why you\'re declining.')
      return
    }
    setBusy(true)
    const res = await declineContract(id, declineReason.trim())
    setBusy(false)
    if (!res.success) {
      Alert.alert('Could not decline', res.error || 'Try again.')
      return
    }
    setShowDecline(false)
    await Promise.all([load(), reloadSetup()])
  }

  if (loading) {
    return (
      <View className="flex-1 bg-un1t-bg items-center justify-center">
        <ActivityIndicator color={colors.accent} />
      </View>
    )
  }

  if (error || !contract) {
    return (
      <View className="flex-1 bg-un1t-bg px-4">
        <Notice tone="rose" title="Couldn't load this contract">{error || 'Not found'}</Notice>
      </View>
    )
  }

  const c = contract
  const pending = c.status === 'issued' || c.status === 'viewed'
  const signed = c.status === 'signed'
  const declined = c.status === 'declined'
  const revoked = c.status === 'revoked'
  const statusDetail = [c.template?.name, c.declined_reason, c.revoked_reason].filter(Boolean).join('\n')

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView className="flex-1 bg-un1t-bg" contentContainerClassName="px-4 pb-32">
        {/* Status banner: where this contract is. */}
        <Notice
          tone={signed ? 'mint' : declined ? 'rose' : revoked ? 'neutral' : 'apricot'}
          title={STATUS_LABEL[c.status] || c.status}
          className="mb-4"
        >
          {statusDetail}
        </Notice>
        {setup && !setup.hereBefore && !pending ? <Button size="lg" className="mb-4" label="Back to your setup" onPress={() => router.dismissTo(SETUP_HOME)} /> : null}

        {/* Body — frozen at issue time. Rendered as real markdown
            (headings, lists, emphasis, rules) in its own
            panel so it reads as a document, and so recipients don't
            sign something showing literal `#`/`**`/`---`. */}
        <View className="mb-4 rounded-2xl border border-un1t-border bg-un1t-bg p-4">
          <Markdown style={markdownStyles}>{c.body_rendered || ''}</Markdown>

          {/* Dual-signature block */}
          <View className="mt-8 border-t border-un1t-border pt-4">
            {/* LEGALENT.1 — the contracting company comes from the API
                (GET /api/contracts/[id] reads the contract's own FROZEN
                variables_data.legal_entity_name, so this screen shows
                exactly what the web pages and the stored PDF show, for
                the life of the document). An older API build omits the
                field; render the block without a company claim rather
                than a wrong one. */}
            <Text className="text-[13px] text-un1t-subtle">
              {c.contracting_entity ? `For ${c.contracting_entity}` : 'Countersigned'}
            </Text>
            <Text className="mt-2 text-2xl italic text-un1t-text" style={docFont}>
              {c.issuer_signature}
            </Text>
            <Text className="mt-1 text-[13px] text-un1t-subtle">
              Signed {fmtDate(c.issued_at)}
            </Text>
          </View>

          <View className="mt-6">
            <Text className="text-[13px] text-un1t-subtle">Employee / Contractor</Text>
            {signed ? (
              <>
                <Text className="mt-2 text-2xl italic text-un1t-text" style={docFont}>
                  {c.signature_value}
                </Text>
                <Text className="mt-1 text-[13px] text-un1t-subtle">
                  Signed {fmtDate(c.signed_at)}
                  {c.signed_ip ? ` · ${c.signed_ip}` : ''}
                </Text>
              </>
            ) : (
              <Text className="mt-2 text-[15px] text-un1t-subtle">
                {pending ? 'Awaiting your signature below' : '—'}
              </Text>
            )}
          </View>
        </View>

        {/* Sign sheet — only when pending */}
        {pending && !showDecline && (
          <View className="rounded-2xl border border-un1t-border p-4">
            <Text className="text-section font-semibold text-un1t-text" accessibilityRole="header">Your signature</Text>
            <Text className="mb-3 mt-1 text-[15px] text-un1t-subtle">
              Type your full name as it appears on the contract. By signing, you agree to the terms above.
            </Text>
            <TextInput
              value={signature}
              onChangeText={setSignature}
              accessibilityLabel="Your full name"
              placeholder="Your full name"
              placeholderTextColor={colors.subtle}
              autoCapitalize="words"
              className="min-h-[52px] rounded-[10px] border border-un1t-border bg-un1t-bg px-3 py-3 text-un1t-text"
              style={{ ...docFont, fontStyle: 'italic', fontSize: 18 }}
            />
            <Text className="mt-2 text-[13px] text-un1t-subtle">
              We record your IP, browser, and time of signing for legal verification (eIDAS Article 25).
            </Text>
            <View className="mt-4 flex-row flex-wrap gap-2">
              <Button
                label={busy ? 'Signing…' : 'Sign contract'}
                icon={<Ionicons name="checkmark" size={18} color={signature.trim() ? colors.bg : colors.disabledText} />}
                onPress={handleSign}
                disabled={!signature.trim()}
                loading={busy}
                className="grow"
              />
              <Button variant="quietDanger" label="Decline" onPress={() => setShowDecline(true)} />
            </View>
          </View>
        )}

        {/* Decline sheet */}
        {showDecline && (
          <View className="rounded-2xl border border-un1t-border p-4">
            <Text className="text-section font-semibold text-un1t-text" accessibilityRole="header">Decline this contract</Text>
            <Text className="mb-3 mt-1 text-[15px] text-un1t-subtle">
              {companyName || 'Your studio'} will be notified by email.
            </Text>
            <TextInput
              value={declineReason}
              onChangeText={setDeclineReason}
              accessibilityLabel="Reason (required)"
              placeholder="Reason (required)"
              placeholderTextColor={colors.subtle}
              multiline
              numberOfLines={3}
              className="rounded-[10px] border border-un1t-border bg-un1t-bg px-3 py-3 text-row text-un1t-text"
              style={{ minHeight: 80, textAlignVertical: 'top' }}
            />
            <View className="mt-4 flex-row flex-wrap gap-2">
              <Button
                variant="danger"
                label={busy ? 'Sending…' : 'Decline contract'}
                onPress={handleDecline}
                loading={busy}
                className="grow"
              />
              <Button
                variant="secondary"
                label="Cancel"
                onPress={() => { setShowDecline(false); setDeclineReason('') }}
              />
            </View>
          </View>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

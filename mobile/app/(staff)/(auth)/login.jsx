// Login screen: a dark green top with the name, then labelled boxes and one
// main button (APPLOOK.2).
// MAGIC-LINK.1 — passwordless-first: request an emailed login code, then verify
// it (mirrors champ-app/mobile; no deep-link / native release). Password
// sign-in is retained as break-glass. Studio-device pairing is unchanged.
//   - The code is EMAIL_OTP_LENGTH digits, from mobile/lib/otp.js — it mirrors
//     the Supabase project's "Email OTP Length" setting, which is NOT the
//     supabase default of 6. Never re-hard-code a digit count here.
//   - On success we replace to "/" so app/index.jsx — THE identity resolver —
//     decides which shell owns the launch. It used to jump straight to
//     /(tabs); that predates the merge and hard-codes the staff answer, which
//     is wrong for any member-only session (the reviewer's included).
//   - Errors are shown inline; never raw Supabase error codes.
//
// REPSET-PUB.3A — App Store reviewer gate. Typing the demo email
// (lib/review-login.js) swaps the emailed-OTP step for a gate-code step; the
// code is exchanged server-side for a real one-time token. Champ's trigger,
// copied: the email IS the trigger, there is no hidden gesture, and Apple
// receives that email in the App Store Connect demo-account fields. The gate
// code lives ONLY in the server's environment and is 404 while unset.

import { useState } from 'react'
import { useIsFocused, useRouter } from 'expo-router'
import AppStatusBar from '../../../components/AppStatusBar'
import { savePairing } from '../../../lib/studio-device'
import { useStudioPin } from '../../../lib/studio-pin'
import {
  View, ScrollView, KeyboardAvoidingView, Platform, useWindowDimensions,
} from 'react-native'
import { Text, TextInput } from '../../../components/ui/Text'
import Button from '../../../components/ui/Button'
import Field from '../../../components/ui/Field'
import Notice from '../../../components/ui/Notice'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useAuth } from '../../../lib/auth-context'
import { EMAIL_OTP_LENGTH, OTP_PLACEHOLDER, normalizeOtpInput, isCompleteOtp } from '../../../lib/otp'
import { normalizeGateCode, isCompleteGateCode } from '../../../lib/review-login'
import { colors } from '../../../lib/colors'

const INPUT = 'min-h-[50px] rounded-[10px] border border-un1t-disabled-text bg-white px-3.5 py-2 text-row text-un1t-text'

export default function Login() {
  const insets = useSafeAreaInsets()
  const focused = useIsFocused()
  // A short phone keeps room for the box and the button above the keyboard.
  const roomy = useWindowDimensions().height >= 740
  const { signIn, requestCode, verifyCode } = useAuth()
  const router = useRouter()
  const { refreshPairing } = useStudioPin()
  const [mode, setMode] = useState('code') // 'code' | 'password' | 'pair'
  const [codeStep, setCodeStep] = useState('email') // 'email' | 'code'
  // REPSET-PUB.3A — set by requestCode when the typed email is the reviewer
  // demo account; swaps the OTP field for the gate-code field below.
  const [reviewMode, setReviewMode] = useState(false)

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [otp, setOtp] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState(null)

  const [pairToken, setPairToken] = useState('')
  const [pairLabel, setPairLabel] = useState('')
  const [pairError, setPairError] = useState(null)

  function switchMode(next) {
    setMode(next); setError(null); setCodeStep('email'); setReviewMode(false)
  }

  async function handleRequestCode() {
    setError(null); setSubmitting(true)
    const result = await requestCode(email.trim())
    setSubmitting(false)
    if (!result.success) {
      const m = result.error || ''
      if (/rate|too many/i.test(m)) setError('Too many requests. Wait a minute and try again.')
      else if (/signups? not allowed|not found|otp_disabled/i.test(m)) setError('No account found for that email.')
      else setError('Could not send the code. Try again, or use a password.')
      return
    }
    // `review` is set only for the App Store demo account — no email was sent
    // and the next step takes the gate code instead.
    setReviewMode(Boolean(result.review))
    setOtp(''); setCodeStep('code')
  }

  // Both code paths submit through verifyCode; auth-context branches on the
  // email and exchanges a gate code for a real one-time token when it is the
  // reviewer account. The button gate differs because the two values do:
  // an emailed OTP is exactly EMAIL_OTP_LENGTH digits, a gate code is free
  // text of unknown length.
  const codeReady = reviewMode ? isCompleteGateCode(otp) : isCompleteOtp(otp)

  async function handleVerifyCode() {
    setError(null); setSubmitting(true)
    const result = await verifyCode(email.trim(), otp)
    setSubmitting(false)
    if (!result.success) {
      setError("That code didn't work. Check it and try again.")
      return
    }
    // "/" hands the launch to the identity resolver (app/index.jsx), which
    // routes staff to the staff tabs and a member-only session — the App
    // Review demo account is one — to the member home.
    router.replace('/')
  }

  async function handleSignIn() {
    setError(null); setSubmitting(true)
    const result = await signIn(email.trim(), password)
    setSubmitting(false)
    if (!result.success) {
      const msg = /invalid login credentials/i.test(result.error || '')
        ? 'Email or password is incorrect.'
        : (result.error || 'Sign in failed. Try again.')
      setError(msg)
      return
    }
    router.replace('/')
  }

  async function handlePair() {
    setPairError(null)
    const t = pairToken.trim()
    if (t.length < 16) {
      setPairError("That token doesn't look right. Paste the full token from /admin/studio-devices.")
      return
    }
    try {
      await savePairing({ token: t, label: pairLabel.trim() })
      await refreshPairing()
    } catch {
      setPairError('Could not save the pairing token. Try again.')
    }
  }

  const emailField = (
    <Field label="Email" className="mb-4">
      <TextInput
        value={email}
        onChangeText={setEmail}
        placeholder="you@example.com"
        placeholderTextColor={colors.subtle}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="email-address"
        textContentType="username"
        accessibilityLabel="Email"
        className={INPUT}
      />
    </Field>
  )

  return (
    <View className="flex-1 bg-un1t-bg">
      {focused ? <AppStatusBar style="light" /> : null}
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} className="flex-1">
        <View
          className="rounded-b-[28px] bg-un1t-menu px-6 pb-7"
          style={{ paddingTop: insets.top + (roomy ? 96 : 24) }}
        >
          <Text className="text-[40px] leading-[46px] font-bold text-white" accessibilityRole="header">Repset</Text>
          <Text className="text-section text-un1t-menu-text">Sign in to continue</Text>
        </View>
        <ScrollView
          className="flex-1"
          contentContainerStyle={{ width: '100%', maxWidth: 512, alignSelf: 'center', paddingHorizontal: 24, paddingTop: 28, paddingBottom: insets.bottom + 16 }}
          keyboardShouldPersistTaps="handled"
        >
          {error ? <Notice tone="rose" className="mb-4">{error}</Notice> : null}

          {/* ── Magic code (default) ───────────────────────────────── */}
          {mode === 'code' && codeStep === 'email' && (
            <>
              {emailField}
              <Button label="Email me a login code" size="lg" onPress={handleRequestCode} loading={submitting} disabled={!email} />
              <Button label="Sign in with a password instead" variant="ghost" onPress={() => switchMode('password')} className="mt-2" />
            </>
          )}

          {mode === 'code' && codeStep === 'code' && (
            <>
              <Text className="mb-4 text-[15px] text-un1t-subtle">
                {reviewMode
                  ? 'Enter the access code supplied with this review submission.'
                  : `Enter the ${EMAIL_OTP_LENGTH}-digit code we emailed to ${email}.`}
              </Text>
              <Field label={reviewMode ? 'Access code' : 'Login code'} className="mb-4">
                {/* REPSET-PUB.3A — the gate code is FREE TEXT, deliberately
                    not the digits-only OTP input. Routing it through
                    normalizeOtpInput (as champ does) would strip every
                    non-digit and leave the submit button dead on an
                    alphanumeric code — at submission time, with a code
                    nobody had typed before. */}
                {reviewMode ? (
                  <TextInput
                    value={otp}
                    onChangeText={(v) => setOtp(normalizeGateCode(v))}
                    placeholder="Access code"
                    placeholderTextColor={colors.subtle}
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="off"
                    accessibilityLabel="Access code"
                    className={INPUT}
                  />
                ) : (
                  <TextInput
                    value={otp}
                    onChangeText={(v) => setOtp(normalizeOtpInput(v))}
                    placeholder={OTP_PLACEHOLDER}
                    placeholderTextColor={colors.subtle}
                    keyboardType="number-pad"
                    autoComplete="one-time-code"
                    textContentType="oneTimeCode"
                    maxLength={EMAIL_OTP_LENGTH}
                    accessibilityLabel="Login code"
                    className={INPUT}
                  />
                )}
              </Field>
              <Button label="Verify & sign in" size="lg" onPress={handleVerifyCode} loading={submitting} disabled={!codeReady} />
              <View className="mt-2 flex-row flex-wrap justify-between gap-2">
                <Button label="Change email" variant="ghost" size="sm" onPress={() => { setCodeStep('email'); setReviewMode(false); setError(null) }} />
                {/* Nothing was emailed in review mode — a "Resend code" that
                    resends nothing is worse than no button at all. */}
                {!reviewMode && (
                  <Button label="Resend code" variant="ghost" size="sm" onPress={handleRequestCode} disabled={submitting} />
                )}
              </View>
            </>
          )}

          {/* ── Password break-glass ───────────────────────────────── */}
          {mode === 'password' && (
            <>
              {emailField}
              <Field label="Password" className="mb-4">
                <TextInput
                  value={password}
                  onChangeText={setPassword}
                  placeholder="••••••••"
                  placeholderTextColor={colors.subtle}
                  secureTextEntry
                  textContentType="password"
                  accessibilityLabel="Password"
                  className={INPUT}
                />
              </Field>
              <Button label="Sign in" size="lg" onPress={handleSignIn} loading={submitting} disabled={!email || !password} />
              <Button label="Use a login code instead" variant="ghost" onPress={() => switchMode('code')} className="mt-2" />
              <Text className="mt-3 text-center text-[15px] text-un1t-subtle">
                Forgot your password? Use the web app at crm.repset.ie to reset it.
              </Text>
            </>
          )}

          {/* ── Studio-device pairing ──────────────────────────────── */}
          {mode === 'pair' && (
            <>
              {pairError ? <Notice tone="rose" className="mb-4">{pairError}</Notice> : null}
              <Field label="Pairing token" className="mb-4">
                <TextInput
                  value={pairToken}
                  onChangeText={setPairToken}
                  placeholder="Paste the token from /admin/studio-devices"
                  placeholderTextColor={colors.subtle}
                  autoCapitalize="none"
                  autoCorrect={false}
                  accessibilityLabel="Pairing token"
                  className={INPUT}
                />
              </Field>
              <Field label="Device label (optional)" className="mb-4">
                <TextInput
                  value={pairLabel}
                  onChangeText={setPairLabel}
                  placeholder="e.g. Reception iPad"
                  placeholderTextColor={colors.subtle}
                  accessibilityLabel="Device label, optional"
                  className={INPUT}
                />
              </Field>
              <Button label="Pair this device" size="lg" onPress={handlePair} disabled={!pairToken} />
              <Button label="Back to sign in" variant="ghost" onPress={() => switchMode('code')} className="mt-2" />
            </>
          )}

          {/* Studio-device entry point (hidden while pairing) */}
          {mode !== 'pair' && (
            <Button label="Set up as studio device" variant="ghost" onPress={() => switchMode('pair')} className="mt-2" />
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  )
}

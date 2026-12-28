// W19b — a walk-up at the door, paid by link.
//
// A manager types who is standing in front of them; the server makes an UNPAID
// entry, priced exactly as the event's own booking page prices it, and answers
// a link to the event's own payment page. The person scans the QR code (or is
// sent the link from this phone's share sheet) and pays on their own phone.
// This screen charges nothing and the server sends them nothing.
//
// Every rule is the route's (POST /api/events/[id]/walk-up): who may do it,
// the price, the fee, room in the time. The words are lib/event-door-tools.js.
// The QR picture is drawn by the server and shown as an image: the app has no
// QR library.
import { useState, useCallback, useRef } from 'react'
import { View, ScrollView, Pressable, RefreshControl, ActivityIndicator, Image, Share } from 'react-native'
import { Text, TextInput } from '../../../../components/ui/Text'
import { useLocalSearchParams, Stack, useFocusEffect } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { useAuth } from '../../../../lib/auth-context'
import { canMobile } from '../../../../lib/permissions'
import BackHeaderLeft from '../../../../components/BackHeaderLeft'
import { Notice, ConfirmBlock } from '../../../../components/EventToolBits'
import { getWalkUpForm, createWalkUp, getEventEntries } from '../../../../lib/event-tools-api'
import {
  canWalkUp, walkUpForm, walkUpDefaultTime, walkUpInput, walkUpConfirm, walkUpOutcome, walkUpShareMessage, walkUpPaidCheck, WALK_UP_SCAN_LINE,
} from '../../../../lib/event-door-tools'
import { colors } from '../../../../lib/colors'

const FIELD = 'bg-white border border-un1t-border rounded-xl px-3 min-h-[48px] text-base text-un1t-text'

function Choice({ label, selected, onPress, disabled = false }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="radio"
      accessibilityState={{ selected, disabled }}
      className={`min-h-[48px] px-4 mr-2 mb-2 rounded-xl border flex-row items-center justify-center ${selected ? 'border-un1t-accent bg-un1t-accent' : 'border-un1t-border bg-white'} ${disabled ? 'opacity-50' : 'active:opacity-60'}`}
    >
      {selected ? <Ionicons name="checkmark" size={16} color={colors.bg} /> : null}
      <Text className={`text-base ${selected ? 'text-white font-semibold ml-1' : 'text-un1t-text'}`}>{label}</Text>
    </Pressable>
  )
}

export default function MobileEventWalkUp() {
  const { id } = useLocalSearchParams()
  const { profile, activeLocation } = useAuth()
  const canUse = canMobile(profile, 'races', activeLocation) && canWalkUp(profile)
  const locationId = activeLocation?.id

  const [form, setForm] = useState(null) // walkUpForm(); null until the first answer
  const [refreshing, setRefreshing] = useState(false)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [partySize, setPartySize] = useState(null)
  const [waveId, setWaveId] = useState(null)
  const [formError, setFormError] = useState(null)

  const [step, setStep] = useState('form') // 'form' | 'confirm' | 'result'
  const [input, setInput] = useState(null) // the checked form, as the confirm step names it
  const [over, setOver] = useState(null) // the server's sentence once it said the time is full
  const [notice, setNotice] = useState(null)
  const [result, setResult] = useState(null)
  const [paid, setPaid] = useState(null) // the last "Check if paid" answer
  const [busy, setBusy] = useState(false)
  const [checking, setChecking] = useState(false)
  // `busy` is state, so a second tap before the re-render still reads the old
  // one: this is what stops a double tap sending twice.
  const inFlight = useRef(false)
  const checkFlight = useRef(false)

  // True while a payment link is on screen: the form is not read again behind
  // it, so a failed reload can never take the QR code and the link away.
  const showingResult = useRef(false)

  const load = useCallback(async () => {
    if (showingResult.current) return
    let next = null
    try {
      next = walkUpForm(await getWalkUpForm(id, { locationId }))
    } catch {
      next = walkUpForm(null)
    }
    if (showingResult.current) return
    setForm(next)
    if (next.state === 'ok') {
      // Keep a choice the person already made when it is still offered.
      setWaveId((cur) => (next.times.some((t) => t.id === cur) ? cur : walkUpDefaultTime(next)))
      setPartySize((cur) => (next.sizes.includes(cur) ? cur : next.sizes.length === 1 ? next.sizes[0] : null))
    }
  }, [id, locationId])

  useFocusEffect(useCallback(() => {
    if (!canUse) return
    load()
  }, [canUse, load]))

  async function onRefresh() { setRefreshing(true); await load(); setRefreshing(false) }

  function review() {
    const checked = walkUpInput(form, { name, email, phone, partySize, waveId })
    if (checked.ok !== true) { setFormError(checked.error); return }
    setFormError(null)
    setInput(checked.input)
    setOver(null)
    setNotice(null)
    setStep('confirm')
  }

  async function confirmCreate() {
    if (!input || inFlight.current) return
    inFlight.current = true
    setBusy(true)
    let outcome = null
    try {
      let res = null
      try {
        // Sending this again after a lost answer is safe: for two minutes the
        // route answers the same entry and link for the same person, time and
        // party size, and makes no second entry.
        res = await createWalkUp(id, {
          name: input.name, email: input.email, phone: input.phone, partySize: input.partySize, waveId: input.waveId,
          confirmOverCapacity: over !== null, locationId,
        })
      } catch {
        res = null
      }
      outcome = walkUpOutcome(res, { name: input.name, input })
    } finally {
      // Always given back, whatever threw: the button must never stay dead.
      inFlight.current = false
      setBusy(false)
    }
    if (outcome.kind === 'over_capacity') {
      // Nothing was made. The same confirm comes back with the server's
      // sentence, and the button now says "Add anyway".
      setOver(outcome.detail || '')
      setNotice(null)
      return
    }
    if (outcome.kind === 'created') {
      showingResult.current = true
      setResult({ ...outcome.result, title: outcome.title })
      setPaid(null)
      setNotice(null)
      setStep('result')
      return
    }
    setNotice(outcome)
  }

  async function checkPaid() {
    if (!result || checkFlight.current) return
    checkFlight.current = true
    setChecking(true)
    try {
      let res = null
      try {
        res = await getEventEntries(id, { locationId })
      } catch {
        res = null
      }
      setPaid(walkUpPaidCheck(res, result.registrationId))
    } finally {
      checkFlight.current = false
      setChecking(false)
    }
  }

  async function shareLink() {
    if (!result) return
    try {
      await Share.share({ message: walkUpShareMessage(result, { eventName: form?.state === 'ok' ? form.eventName : null }) })
    } catch {
      // The share sheet was dismissed or is not available: the link is on
      // screen as text either way.
    }
  }

  function startAnother() {
    if (inFlight.current) return
    setName(''); setEmail(''); setPhone('')
    setInput(null); setOver(null); setResult(null); setPaid(null); setNotice(null); setFormError(null)
    setPartySize(form?.state === 'ok' && form.sizes.length === 1 ? form.sizes[0] : null)
    setWaveId(walkUpDefaultTime(form))
    showingResult.current = false
    setStep('form')
    load()
  }

  return (
    <View className="flex-1 bg-un1t-bg">
      <Stack.Screen options={{ title: 'Walk-up', headerLeft: () => <BackHeaderLeft label="Event" fallbackHref={`/events/${id}`} /> }} />

      {!canUse ? (
        <View className="py-16 items-center px-6">
          <Text className="text-base font-semibold text-un1t-text mt-3">Not available</Text>
          <Text className="text-[13px] text-un1t-subtle text-center mt-1">A walk-up is added by a manager where events are enabled for them.</Text>
        </View>
      ) : step === 'result' && result ? (
        <ScrollView contentContainerClassName="px-4 py-4 pb-12">
          <View className="bg-white border border-un1t-border rounded-2xl p-4 items-center">
            <Text className="text-base font-semibold text-un1t-text text-center" accessibilityRole="header">
              {result.title}
            </Text>
            {result.existing ? <Text className="text-sm text-un1t-text text-center mt-1">{result.existing}</Text> : null}
            {result.amount ? <Text className="text-3xl font-bold text-un1t-text mt-2">{result.amount}</Text> : null}
            {result.qr ? (
              <Image
                source={{ uri: result.qr }}
                style={{ width: 240, height: 240, marginTop: 12 }}
                resizeMode="contain"
                accessibilityLabel="QR code of the payment link"
              />
            ) : (
              <Text className="text-sm text-un1t-text text-center mt-3">The QR code could not be drawn. Share the link with them instead.</Text>
            )}
            {result.qr ? <Text className="text-base text-un1t-text text-center mt-3">{WALK_UP_SCAN_LINE}</Text> : null}
            {result.holdNote ? <Text className="text-sm text-un1t-subtle text-center mt-2">{result.holdNote}</Text> : null}
            {result.again ? <Text className="text-sm text-un1t-text text-center mt-2">{result.again}</Text> : null}
            {result.differs ? (
              <View accessibilityRole="alert" className="flex-row items-center mt-2">
                <Ionicons name="alert-circle" size={18} color={colors.tone.apricot.ink} />
                <Text className="text-sm text-tone-apricot-ink ml-2 flex-1">{result.differs}</Text>
              </View>
            ) : null}
            {result.over ? <Text className="text-sm text-un1t-text text-center mt-2">{result.over}</Text> : null}
          </View>

          <Pressable onPress={shareLink} accessibilityRole="button" className="mt-3 min-h-[48px] rounded-xl items-center justify-center flex-row bg-un1t-accent active:opacity-80">
            <Ionicons name="share-outline" size={18} color={colors.bg} />
            <Text className="text-base font-semibold text-white ml-2">Share the link</Text>
          </Pressable>

          <View className="bg-white border border-un1t-border rounded-2xl p-4 mt-3">
            <Text className="text-[13px] text-un1t-subtle mb-1">Payment link</Text>
            <Text className="text-sm text-un1t-text" selectable>{result.payUrl}</Text>
          </View>

          <Pressable
            onPress={checkPaid}
            disabled={checking}
            accessibilityRole="button"
            accessibilityState={{ disabled: checking, busy: checking }}
            className={`mt-3 min-h-[48px] rounded-xl items-center justify-center flex-row border border-un1t-border bg-white ${checking ? 'opacity-50' : 'active:opacity-60'}`}
          >
            {checking ? <ActivityIndicator color={colors.text} /> : <Ionicons name="refresh-outline" size={18} color={colors.text} />}
            <Text className="text-base font-semibold text-un1t-text ml-2">Check if paid</Text>
          </Pressable>
          <Notice notice={paid} />

          <Pressable onPress={startAnother} accessibilityRole="button" className="mt-4 min-h-[48px] rounded-xl items-center justify-center border border-un1t-border active:opacity-60">
            <Text className="text-base text-un1t-text">Add another walk-up</Text>
          </Pressable>
        </ScrollView>
      ) : step === 'confirm' && input ? (
        <ScrollView contentContainerClassName="py-4 pb-12" keyboardShouldPersistTaps="handled">
          <Notice notice={notice} onDismiss={() => setNotice(null)} />
          <View className="px-4 mt-3">
            <ConfirmBlock
              confirm={walkUpConfirm(input, { over })}
              busy={busy}
              onConfirm={confirmCreate}
              onBack={() => { setOver(null); setNotice(null); setStep('form') }}
            />
          </View>
        </ScrollView>
      ) : !form ? (
        <View className="py-12 items-center"><ActivityIndicator color={colors.subtle} /></View>
      ) : form.state !== 'ok' ? (
        <ScrollView
          contentContainerClassName="px-4 py-4 pb-12"
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.text} />}
        >
          <View className="bg-tone-apricot border border-tone-apricot rounded-xl p-3 flex-row items-center">
            <Ionicons name="alert-circle" size={20} color={colors.tone.apricot.ink} />
            <Text className="text-sm text-tone-apricot-ink ml-2 flex-1">{form.note}</Text>
          </View>
        </ScrollView>
      ) : (
        <ScrollView
          contentContainerClassName="px-4 py-4 pb-12"
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.text} />}
        >
          {form.eventName ? <Text className="text-xl font-bold text-un1t-text mb-3" numberOfLines={2}>{form.eventName}</Text> : null}

          {form.times.length > 1 ? (
            <View className="mb-2" accessibilityRole="radiogroup">
              <Text className="text-sm font-semibold text-un1t-text mb-2">Time</Text>
              <View className="flex-row flex-wrap">
                {form.times.map((t) => (
                  <Choice key={t.id} label={t.text} selected={waveId === t.id} onPress={() => setWaveId(t.id)} />
                ))}
              </View>
            </View>
          ) : null}

          {form.sizes.length > 1 ? (
            <View className="mb-2" accessibilityRole="radiogroup">
              <Text className="text-sm font-semibold text-un1t-text mb-2">How many people</Text>
              <View className="flex-row flex-wrap">
                {form.sizes.map((n) => (
                  <Choice key={`size-${n}`} label={String(n)} selected={partySize === n} onPress={() => setPartySize(n)} />
                ))}
              </View>
            </View>
          ) : null}

          <Text className="text-sm font-semibold text-un1t-text mb-2">Their name</Text>
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder="Name of the person paying"
            placeholderTextColor={colors.subtle}
            accessibilityLabel="Their name"
            autoCapitalize="words"
            autoCorrect={false}
            className={FIELD}
          />

          <Text className="text-sm font-semibold text-un1t-text mt-3 mb-2">Their email</Text>
          <TextInput
            value={email}
            onChangeText={setEmail}
            placeholder="Email address"
            placeholderTextColor={colors.subtle}
            accessibilityLabel="Their email"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            className={FIELD}
          />

          <Text className="text-sm font-semibold text-un1t-text mt-3 mb-2">Their phone (optional)</Text>
          <TextInput
            value={phone}
            onChangeText={setPhone}
            placeholder="Phone number"
            placeholderTextColor={colors.subtle}
            accessibilityLabel="Their phone, optional"
            keyboardType="phone-pad"
            className={FIELD}
          />

          {formError ? (
            <View accessibilityRole="alert" className="bg-tone-rose border border-tone-rose rounded-xl p-3 mt-3 flex-row items-center">
              <Ionicons name="close-circle" size={18} color={colors.danger} />
              <Text className="text-tone-rose-ink text-sm ml-2 flex-1">{formError}</Text>
            </View>
          ) : null}

          <Pressable onPress={review} accessibilityRole="button" className="mt-4 min-h-[48px] rounded-xl items-center justify-center bg-un1t-accent active:opacity-80">
            <Text className="text-base font-semibold text-white">Next</Text>
          </Pressable>
        </ScrollView>
      )}
    </View>
  )
}

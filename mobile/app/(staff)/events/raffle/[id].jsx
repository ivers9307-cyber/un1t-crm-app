// W19b — record a raffle ticket sale made at the door.
//
// The sale is POST /api/events/[id]/raffle/sales, the staff web's own till
// route, and every rule is its own: who may sell (anyone holding Events at the
// event's studio), the price of that many tickets, whether sales are open. It
// RECORDS a sale and charges nobody: the money is taken by hand first, and the
// confirm step says so. The phone adds no price up; the total shown is the one
// the server answers.
//
// Each sale carries a request id the route records once: the confirm button
// sent twice (a retry after a lost answer) is still one sale. The same sale
// keeps its id across Back and Next; a changed one gets a new id (saleRequest,
// lib/event-door-tools.js).
//
// Only raffleForm()'s answer is kept in state (name, prices, open or not). The
// route's own answer is never stored: the phone asks for its `?summary=1`, and
// an older server's fuller answer, with buyers in it, is dropped before state.
//
// No void, draw, totals or buyer list here: those are Raffle on the web.
import { useState, useCallback, useRef } from 'react'
import { View, ScrollView, Pressable, RefreshControl, ActivityIndicator } from 'react-native'
import { Text, TextInput } from '../../../../components/ui/Text'
import { useLocalSearchParams, Stack, useFocusEffect } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { useAuth } from '../../../../lib/auth-context'
import { canMobile } from '../../../../lib/permissions'
import { formatMoney } from '../../../../lib/orders-api'
import BackHeaderLeft from '../../../../components/BackHeaderLeft'
import { Notice, ConfirmBlock } from '../../../../components/EventToolBits'
import { getEventRaffle, recordRaffleSale } from '../../../../lib/event-tools-api'
import {
  raffleForm, raffleInput, raffleConfirm, raffleOutcome, saleRequest, quantityTyping, quantityOf, quantityOnBlur, quantityStep,
  RAFFLE_METHODS, RAFFLE_MAX_QUANTITY, RAFFLE_RETRY_NOTICE,
} from '../../../../lib/event-door-tools'
import { colors } from '../../../../lib/colors'

const FIELD = 'bg-white border border-un1t-border rounded-xl px-3 min-h-[48px] text-base text-un1t-text'

function Choice({ label, selected, onPress }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      className={`min-h-[48px] px-4 mr-2 mb-2 rounded-xl border flex-row items-center justify-center active:opacity-60 ${selected ? 'border-un1t-accent bg-un1t-accent' : 'border-un1t-border bg-white'}`}
    >
      {selected ? <Ionicons name="checkmark" size={16} color={colors.bg} /> : null}
      <Text className={`text-base ${selected ? 'text-white font-semibold ml-1' : 'text-un1t-text'}`}>{label}</Text>
    </Pressable>
  )
}

export default function MobileEventRaffleSale() {
  const { id } = useLocalSearchParams()
  const { profile, activeLocation } = useAuth()
  // Selling is open to anyone holding Events at the studio (the route's own
  // rule); the route checks it again whatever this says.
  const canSell = canMobile(profile, 'races', activeLocation)
  const locationId = activeLocation?.id

  const [form, setForm] = useState(null) // raffleForm(): name, prices, open or not. Never the route's answer.
  const [refreshing, setRefreshing] = useState(false)
  const [quantity, setQuantity] = useState('1') // the field's own text: it may be empty while typing
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [method, setMethod] = useState(null)
  const [formError, setFormError] = useState(null)

  const [step, setStep] = useState('form') // 'form' | 'confirm' | 'result'
  const [input, setInput] = useState(null)
  const [retry, setRetry] = useState(false) // the last press got no answer
  const [notice, setNotice] = useState(null)
  const [sale, setSale] = useState(null)
  const [busy, setBusy] = useState(false)
  // `busy` is state, so a second tap before the re-render still reads the old
  // one: this is what stops a double tap sending twice.
  const inFlight = useRef(false)
  // { key, id } of the sale last taken to the confirm step (saleRequest):
  // the same sale keeps its id, a changed one gets a new one.
  const request = useRef(null)

  const load = useCallback(async () => {
    let reduced = null
    try {
      // Reduced before it is kept: nothing but the form's own fields is stored.
      reduced = raffleForm(await getEventRaffle(id, { locationId }), formatMoney)
    } catch {
      reduced = raffleForm(null, formatMoney)
    }
    setForm(reduced)
  }, [id, locationId])

  useFocusEffect(useCallback(() => {
    if (!canSell) return
    load()
  }, [canSell, load]))

  async function onRefresh() { setRefreshing(true); await load(); setRefreshing(false) }

  function review() {
    const checked = raffleInput({ quantity, name, email, method })
    if (checked.ok !== true) { setFormError(checked.error); return }
    setFormError(null)
    setInput(checked.input)
    setRetry(false)
    setNotice(null)
    setQuantity(String(checked.input.quantity))
    // The same sale as last time keeps its id; anything changed is a new sale.
    request.current = saleRequest(request.current, checked.input)
    setStep('confirm')
  }

  async function confirmSale() {
    if (!input || !request.current || inFlight.current) return
    inFlight.current = true
    setBusy(true)
    let outcome = null
    try {
      let answer = null
      try {
        answer = await recordRaffleSale(id, {
          requestId: request.current.id, buyerName: input.name, buyerEmail: input.email,
          quantity: input.quantity, paymentMethod: input.method, locationId,
        })
      } catch {
        answer = null
      }
      outcome = raffleOutcome(answer, { formatMoney, currency: form?.state === 'ok' ? form.currency : 'EUR' })
    } finally {
      // Always given back, whatever threw: the button must never stay dead.
      inFlight.current = false
      setBusy(false)
    }
    if (outcome.kind === 'sold') {
      setSale(outcome.sale)
      setNotice(null)
      setRetry(false)
      request.current = null
      setStep('result')
      return
    }
    // No answer: the same sale can be sent again from this step (same id).
    setRetry(outcome.kind === 'unknown')
    setNotice(outcome.kind === 'unknown' ? RAFFLE_RETRY_NOTICE : outcome)
  }

  function sellMore() {
    if (inFlight.current) return
    setQuantity('1'); setName(''); setEmail(''); setMethod(null)
    setInput(null); setSale(null); setNotice(null); setFormError(null); setRetry(false)
    request.current = null
    setStep('form')
  }

  return (
    <View className="flex-1 bg-un1t-bg">
      <Stack.Screen options={{ title: 'Raffle', headerLeft: () => <BackHeaderLeft label="Event" fallbackHref={`/events/${id}`} /> }} />

      {!canSell ? (
        <View className="py-16 items-center px-6">
          <Text className="text-base font-semibold text-un1t-text mt-3">Not available</Text>
          <Text className="text-[13px] text-un1t-subtle text-center mt-1">Raffle sales are only shown where events are enabled for you.</Text>
        </View>
      ) : !form ? (
        <View className="py-12 items-center"><ActivityIndicator color={colors.subtle} /></View>
      ) : step === 'result' && sale ? (
        <ScrollView contentContainerClassName="px-4 py-4 pb-12">
          <View className="bg-white border border-un1t-border rounded-2xl p-4 items-center">
            <View className="flex-row items-center">
              <Ionicons name="checkmark-circle" size={22} color={colors.accent} />
              <Text className="text-base font-semibold text-tone-mint-ink ml-2" accessibilityRole="header">Sale recorded</Text>
            </View>
            <Text className="text-[13px] text-un1t-subtle mt-4">Ticket numbers</Text>
            <Text className="text-3xl font-bold text-un1t-text text-center mt-1" selectable>{sale.numbers}</Text>
            {sale.buyer ? <Text className="text-base text-un1t-text text-center mt-3">{sale.buyer}</Text> : null}
            {sale.tickets || sale.total ? (
              <Text className="text-base text-un1t-text text-center mt-1">{[sale.tickets, sale.total].filter(Boolean).join(' · ')}</Text>
            ) : null}
            {sale.deal ? <Text className="text-sm text-un1t-subtle text-center mt-1">{sale.deal}</Text> : null}
            <View className="flex-row items-center mt-3">
              <Ionicons name={sale.emailed ? 'mail-outline' : 'alert-circle'} size={16} color={sale.emailed ? colors.subtle : colors.tone.apricot.ink} />
              <Text className={`text-sm ml-2 flex-1 ${sale.emailed ? 'text-un1t-subtle' : 'text-tone-apricot-ink'}`}>{sale.email}</Text>
            </View>
          </View>
          <Pressable onPress={sellMore} accessibilityRole="button" className="mt-4 min-h-[48px] rounded-xl items-center justify-center bg-un1t-accent active:opacity-80">
            <Text className="text-base font-semibold text-white">Sell more</Text>
          </Pressable>
        </ScrollView>
      ) : step === 'confirm' && input ? (
        <ScrollView contentContainerClassName="py-4 pb-12">
          <Notice notice={notice} onDismiss={() => setNotice(null)} />
          <View className="px-4 mt-3">
            <ConfirmBlock
              confirm={raffleConfirm(input, { retry })}
              busy={busy}
              onConfirm={confirmSale}
              onBack={() => { setNotice(null); setRetry(false); setStep('form') }}
            />
          </View>
        </ScrollView>
      ) : form.state !== 'ok' ? (
        <ScrollView
          contentContainerClassName="px-4 py-4 pb-12"
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.text} />}
        >
          <Notice notice={notice} onDismiss={() => setNotice(null)} />
          <View className="bg-tone-apricot border border-tone-apricot rounded-xl p-3 flex-row items-center mt-3">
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
          <Text className="text-xl font-bold text-un1t-text" numberOfLines={2}>{form.name}</Text>
          <View className="bg-white border border-un1t-border rounded-2xl p-4 mt-3 mb-4">
            <Text className="text-[13px] text-un1t-subtle mb-1">Prices</Text>
            {form.priceLines.map((line) => (
              <Text key={line} className="text-sm text-un1t-text mt-1">{line}</Text>
            ))}
            <Text className="text-[13px] text-un1t-subtle mt-2">The total for the number you choose is worked out when the sale is recorded.</Text>
          </View>

          <Text className="text-sm font-semibold text-un1t-text mb-2">How many tickets</Text>
          <View className="flex-row flex-wrap" accessibilityRole="radiogroup">
            {form.presets.map((n) => (
              <Choice key={`qty-${n}`} label={String(n)} selected={quantityOf(quantity) === n} onPress={() => setQuantity(String(n))} />
            ))}
          </View>
          <View className="flex-row items-center mb-2">
            <Pressable onPress={() => setQuantity((q) => quantityStep(q, -1))} accessibilityRole="button" accessibilityLabel="One fewer" className="w-12 min-h-[48px] rounded-xl border border-un1t-border bg-white items-center justify-center active:opacity-60">
              <Ionicons name="remove" size={20} color={colors.text} />
            </Pressable>
            <TextInput
              value={quantity}
              onChangeText={(v) => setQuantity(quantityTyping(v))}
              onBlur={() => setQuantity((q) => quantityOnBlur(q))}
              placeholder="0"
              placeholderTextColor={colors.subtle}
              keyboardType="number-pad"
              accessibilityLabel={`Number of tickets, 1 to ${RAFFLE_MAX_QUANTITY}`}
              className="bg-white border border-un1t-border rounded-xl mx-2 w-24 min-h-[48px] text-center text-xl font-semibold text-un1t-text"
            />
            <Pressable onPress={() => setQuantity((q) => quantityStep(q, 1))} accessibilityRole="button" accessibilityLabel="One more" className="w-12 min-h-[48px] rounded-xl border border-un1t-border bg-white items-center justify-center active:opacity-60">
              <Ionicons name="add" size={20} color={colors.text} />
            </Pressable>
          </View>

          <Text className="text-sm font-semibold text-un1t-text mt-2 mb-2">Buyer's name</Text>
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder="Name"
            placeholderTextColor={colors.subtle}
            accessibilityLabel="Buyer's name"
            autoCapitalize="words"
            autoCorrect={false}
            className={FIELD}
          />

          <Text className="text-sm font-semibold text-un1t-text mt-3 mb-2">Buyer's email</Text>
          <TextInput
            value={email}
            onChangeText={setEmail}
            placeholder="Email address"
            placeholderTextColor={colors.subtle}
            accessibilityLabel="Buyer's email"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            className={FIELD}
          />

          <Text className="text-sm font-semibold text-un1t-text mt-3 mb-2">Paid by</Text>
          <View className="flex-row flex-wrap" accessibilityRole="radiogroup">
            {RAFFLE_METHODS.map((m) => (
              <Choice key={m.id} label={m.label} selected={method === m.id} onPress={() => setMethod(m.id)} />
            ))}
          </View>

          {formError ? (
            <View accessibilityRole="alert" className="bg-tone-rose border border-tone-rose rounded-xl p-3 mt-2 flex-row items-center">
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

// MOBILE-CONTACTS.1 — the five fields the phone's add and edit contact forms
// share: first name, last name, phone, email and lead source. Inputs only:
// what a form starts with, what it refuses and the body it sends live in
// lib/contact-form.js, and the two screens (app/(staff)/contacts/new.jsx and
// edit/[id].jsx) own the saving.
//
// Nothing else from the web's edit form is here, and that is the point of the
// component: tags, the automations flag and Glofox ids stay on the web, so
// there is no input for them to arrive through.
import { useRef } from 'react'
import { View, Text, TextInput, Pressable } from 'react-native'
import { NAME_PART_MAX, EMAIL_MAX, PHONE_MAX } from '../lib/contact-form'

const LABEL = 'text-xs font-semibold uppercase tracking-wider text-un1t-subtle px-1 mb-2'
const INPUT = 'rounded-xl border border-un1t-border bg-white px-3 py-2.5 text-un1t-text'

// These fields hold a CUSTOMER's details. Left to itself the keyboard offers
// the phone owner's own name, number and address (and offers to save what was
// typed as theirs), so every input opts out of autofill.
const NO_AUTOFILL = { textContentType: 'none', autoComplete: 'off', importantForAutofill: 'no' }

/**
 * @param {object} props
 * @param {{ firstName: string, lastName: string, phone: string, email: string, leadSource: string }} props.values
 * @param {(update: (prev: object) => object) => void} props.onChange  a state setter; called with an updater
 * @param {Array<{ value: string, label: string }>} props.leadSources  from leadSourceChoices()
 * @param {boolean} [props.disabled]  true while a save is in flight
 */
export default function ContactFormFields({ values, onChange, leadSources, disabled = false }) {
  const lastNameRef = useRef(null)
  const phoneRef = useRef(null)
  const set = (key) => (value) => onChange((prev) => ({ ...prev, [key]: value }))
  const editable = !disabled

  return (
    <View>
      <View className="flex-row gap-3 mb-4">
        <View className="flex-1">
          <Text className={LABEL}>First name</Text>
          <TextInput
            value={values.firstName}
            onChangeText={set('firstName')}
            editable={editable}
            maxLength={NAME_PART_MAX}
            autoCapitalize="words"
            autoCorrect={false}
            returnKeyType="next"
            onSubmitEditing={() => lastNameRef.current?.focus()}
            accessibilityLabel="First name"
            className={INPUT}
            {...NO_AUTOFILL}
          />
        </View>
        <View className="flex-1">
          <Text className={LABEL}>Last name</Text>
          <TextInput
            ref={lastNameRef}
            value={values.lastName}
            onChangeText={set('lastName')}
            editable={editable}
            maxLength={NAME_PART_MAX}
            autoCapitalize="words"
            autoCorrect={false}
            returnKeyType="next"
            onSubmitEditing={() => phoneRef.current?.focus()}
            accessibilityLabel="Last name"
            className={INPUT}
            {...NO_AUTOFILL}
          />
        </View>
      </View>

      <View className="mb-4">
        <Text className={LABEL}>Phone</Text>
        <TextInput
          ref={phoneRef}
          value={values.phone}
          onChangeText={set('phone')}
          editable={editable}
          maxLength={PHONE_MAX}
          keyboardType="phone-pad"
          placeholder="+353 85 000 0000"
          placeholderTextColor="#94A3B8"
          accessibilityLabel="Phone"
          className={INPUT}
          {...NO_AUTOFILL}
        />
      </View>

      <View className="mb-2">
        <Text className={LABEL}>Email</Text>
        <TextInput
          value={values.email}
          onChangeText={set('email')}
          editable={editable}
          maxLength={EMAIL_MAX}
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          placeholder="name@example.com"
          placeholderTextColor="#94A3B8"
          accessibilityLabel="Email"
          className={INPUT}
          {...NO_AUTOFILL}
        />
      </View>
      <Text className="text-xs text-un1t-subtle px-1 mb-5">
        An email or a phone number is needed. Without an email the contact gets no email, and is not created in Glofox.
      </Text>

      <Text className={LABEL}>Lead source</Text>
      <View className="flex-row flex-wrap gap-2">
        {leadSources.map((option) => {
          const active = values.leadSource === option.value
          return (
            <Pressable
              key={option.value || 'none'}
              onPress={() => set('leadSource')(option.value)}
              disabled={disabled}
              className={`rounded-xl px-3 py-2 ${active ? 'bg-un1t-accent' : 'bg-un1t-surface border border-un1t-border'}`}
              accessibilityRole="button"
              accessibilityLabel={`Lead source: ${option.label}`}
              accessibilityState={{ selected: active, disabled }}
            >
              <Text className={`text-sm font-medium ${active ? 'text-white' : 'text-un1t-subtle'}`}>{option.label}</Text>
            </Pressable>
          )
        })}
      </View>
    </View>
  )
}

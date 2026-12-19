// MOBILE-CONTACTS.1 — edit a contact's basic details from the phone: first
// name, last name, phone, email and lead source, saved through
// PUT /api/contacts/[id], the web form's own route.
//
// Who may: the phone does not decide. The screen loads the drawer bundle
// (GET /api/contacts/[id]/command-centre?scope=drawer), which carries both the
// contact and `permissions.edit`, the PUT's own decision for this person. The
// form is shown only when that flag is true, read from the same answer as the
// fields it fills, so there is never a form on screen without it. The contact
// screen's Edit button reads the same flag; this screen can be opened without
// that button, so it asks for itself.
//
// Only what the person changed is sent (lib/contact-form.js), and only these
// five fields can be: tags, the automations flag, Glofox ids and the rest of
// the web's edit form are not on this screen.
//
// Two things the route cannot do, so the form does not offer them: an email
// on file cannot be blanked (it says so), and a lead source on file cannot be
// set back to none (the picker leaves "None" out).
import { useState, useEffect, useRef } from 'react'
import {
  View, Text, ScrollView, ActivityIndicator, KeyboardAvoidingView, Platform,
} from 'react-native'
import { Stack, useRouter, useLocalSearchParams } from 'expo-router'
import { useHeaderHeight } from 'expo-router/react-navigation'
import {
  getContactCommandCentre, updateContact, listLeadSources, contactDisplayName,
} from '../../../../lib/contacts-api'
import { contactActionFlags } from '../../../../lib/contact-actions'
import {
  blankContactForm, contactFormFromContact, validateContactForm, buildContactUpdate,
  leadSourceChoices, contactSaveError,
} from '../../../../lib/contact-form'
import { createInFlightGuard } from '../../../../lib/in-flight-guard'
import { Button } from '../../../../components/ui'
import BackHeaderLeft from '../../../../components/BackHeaderLeft'
import ContactFormFields from '../../../../components/ContactFormFields'

export default function ContactEdit() {
  const params = useLocalSearchParams()
  const id = Array.isArray(params.id) ? params.id[0] : params.id
  const router = useRouter()
  const headerHeight = useHeaderHeight()

  // 'loading' until the bundle lands; 'ready' only when it says this person
  // may edit; 'denied' when it says they may not; 'error' when it could not
  // be read (the form stays hidden: no flag, no form).
  const [state, setState] = useState('loading')
  const [loadError, setLoadError] = useState(null)
  const [attempt, setAttempt] = useState(0)
  const [contact, setContact] = useState(null)
  const [values, setValues] = useState(blankContactForm)
  // The lead sources of the contact's studio; null until they arrive, or if
  // they cannot be read: the picker then offers the nine defaults.
  const [sources, setSources] = useState(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  // A double tap on Save must PUT once (see contacts/new.jsx).
  const submitGuard = useRef(null)
  if (submitGuard.current === null) submitGuard.current = createInFlightGuard()
  const sent = useRef(false)

  useEffect(() => {
    if (!id) { setState('error'); return undefined }
    let live = true
    setState('loading')
    setLoadError(null)
    setContact(null)
    getContactCommandCentre(id)
      .then((res) => {
        if (!live) return
        if (!res?.success || !res.contact) { setLoadError(res?.error || null); setState('error'); return }
        if (!contactActionFlags(res.permissions, res.contact).edit) { setState('denied'); return }
        setContact(res.contact)
        setValues(contactFormFromContact(res.contact))
        setState('ready')
      })
      .catch(() => { if (live) setState('error') })
    return () => { live = false }
  }, [id, attempt])

  const studioId = contact?.location_id || null
  useEffect(() => {
    if (!studioId) return undefined
    let live = true
    setSources(null)
    listLeadSources(studioId)
      .then((list) => { if (live) setSources(list) })
      .catch(() => {})
    return () => { live = false }
  }, [studioId])

  const stored = contactFormFromContact(contact)
  const choices = leadSourceChoices({
    sources,
    current: stored.leadSource || values.leadSource,
    allowNone: !stored.leadSource,
  })
  const pending = contact ? buildContactUpdate(values, contact) : {}
  const changed = Object.keys(pending).length > 0

  // Opened cold (a deep link) there is nothing to pop back to.
  function leave() {
    if (router.canGoBack()) router.back()
    else router.replace(`/contacts/${id}`)
  }

  function submit() {
    if (sent.current) return undefined
    return submitGuard.current.run(save)
  }

  async function save() {
    if (!contact) return
    const problem = validateContactForm(values, { original: contact })
    if (problem) { setError(problem); return }
    const body = buildContactUpdate(values, contact)
    if (Object.keys(body).length === 0) { leave(); return }
    setError(null)
    setSaving(true)
    let res
    try {
      res = await updateContact(id, body)
    } catch (err) {
      // api() answers with an envelope rather than throwing; this is the belt.
      res = { success: false, error: `Network error: ${err?.message || err}` }
    } finally {
      setSaving(false)
    }
    if (!res?.success) {
      setError(contactSaveError(res, 'Could not save the contact. Please try again.'))
      return
    }
    sent.current = true
    // The contact screen reads the contact again when it regains focus, so
    // the saved details are what it shows.
    leave()
  }

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={Platform.OS === 'ios' ? headerHeight : 0}
      className="flex-1 bg-un1t-bg"
    >
      <Stack.Screen options={{ title: 'Edit contact', headerLeft: () => <BackHeaderLeft label="Contact" fallbackHref={id ? `/contacts/${id}` : '/contacts'} /> }} />

      {state === 'loading' ? (
        <View className="py-16 items-center"><ActivityIndicator color="#94A3B8" /></View>
      ) : state === 'error' ? (
        <View className="py-16 items-center px-6">
          <Text className="text-base font-semibold text-un1t-text">Could not load the contact</Text>
          <Text className="text-xs text-un1t-subtle text-center mt-1 mb-4">
            {loadError || 'Check your connection and try again.'}
          </Text>
          <Button label="Try again" variant="secondary" onPress={() => setAttempt((n) => n + 1)} accessibilityLabel="Load the contact again" />
        </View>
      ) : state === 'denied' ? (
        <View className="py-16 items-center px-6">
          <Text className="text-base font-semibold text-un1t-text">Not available</Text>
          <Text className="text-xs text-un1t-subtle text-center mt-1">
            Editing this contact isn’t available to you.
          </Text>
        </View>
      ) : (
        <ScrollView contentContainerClassName="px-4 pt-4 pb-10" keyboardShouldPersistTaps="handled">
          {error && (
            <View className="bg-red-500/10 border border-red-500/30 rounded-xl p-3 mb-3" accessibilityRole="alert">
              <Text className="text-red-500 text-sm">{error}</Text>
            </View>
          )}

          <Text className="text-sm text-un1t-subtle px-1 mb-4" numberOfLines={1}>{contactDisplayName(contact)}</Text>

          <ContactFormFields values={values} onChange={setValues} leadSources={choices} disabled={saving} />

          <View className="mt-6">
            <Button
              label={saving ? 'Saving…' : 'Save changes'}
              onPress={submit}
              disabled={saving || !changed}
              loading={saving}
              accessibilityLabel="Save changes"
            />
          </View>
        </ScrollView>
      )}
    </KeyboardAvoidingView>
  )
}

// MOBILE-CONTACTS.1 — add a contact from the phone: first name, last name,
// phone, email and lead source, created at the ACTIVE studio through
// POST /api/contacts, the web form's own route. That route does everything a
// new contact needs (the duplicate check, the new-lead push, the sequence
// triggers), so nothing is written from here directly.
//
// Who may: the phone does not decide. Before the form shows itself it asks
// the server (contactCreateAccess: the search route's `can_create`, which is
// the POST's own decision at this studio), and shows nothing to fill in until
// the answer is yes. The list's add button reads the same flag, but this
// screen can be opened without that button, so it asks for itself.
//
// Opened from a search that found nobody (`q`), the term is already in the
// field it looks like: a phone number, an email address or a name.
//
// A refusal is shown in the server's own words. A phone number or an email
// the organisation already holds answers 409 with a sentence that says so.
import { useState, useEffect, useRef } from 'react'
import {
  View, Text, ScrollView, ActivityIndicator, KeyboardAvoidingView, Platform,
} from 'react-native'
import { Stack, useRouter, useLocalSearchParams } from 'expo-router'
import { useHeaderHeight } from 'expo-router/react-navigation'
import { useAuth } from '../../../lib/auth-context'
import { contactCreateAccess, createContact, listLeadSources } from '../../../lib/contacts-api'
import {
  contactFormFromSearch, validateContactForm, buildContactCreate, leadSourceChoices,
  contactSaveError, CONTACT_FORM_ERRORS,
} from '../../../lib/contact-form'
import { createInFlightGuard } from '../../../lib/in-flight-guard'
import { Button } from '../../../components/ui'
import BackHeaderLeft from '../../../components/BackHeaderLeft'
import ContactFormFields from '../../../components/ContactFormFields'

export default function ContactNew() {
  const { activeLocation } = useAuth()
  const router = useRouter()
  const headerHeight = useHeaderHeight()
  const params = useLocalSearchParams()
  const searched = Array.isArray(params.q) ? params.q[0] : params.q
  const locationId = activeLocation?.id || null

  const [values, setValues] = useState(() => contactFormFromSearch(searched))
  // 'checking' until the server has said whether this person may add a
  // contact here; 'unknown' when it could not be asked. Only 'allowed' shows
  // the form.
  const [access, setAccess] = useState('checking')
  const [accessError, setAccessError] = useState(null)
  const [attempt, setAttempt] = useState(0)
  // The studio's lead sources; null until they arrive, or if they cannot be
  // read: the picker then offers the nine defaults.
  const [sources, setSources] = useState(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  // A double tap on Add contact must POST once: `saving` is render state, so a
  // second tap in the same frame still reads false. The latch is synchronous.
  // `sent` stays true after a success, so nothing is created a second time
  // from behind the navigation to the new contact.
  const submitGuard = useRef(null)
  if (submitGuard.current === null) submitGuard.current = createInFlightGuard()
  const sent = useRef(false)

  useEffect(() => {
    if (!locationId) { setAccess('no_studio'); return undefined }
    let live = true
    setAccess('checking')
    setAccessError(null)
    contactCreateAccess(locationId)
      .then((res) => {
        if (!live) return
        if (!res?.success) { setAccessError(res?.error || null); setAccess('unknown'); return }
        setAccess(res.canCreate ? 'allowed' : 'denied')
      })
      .catch(() => { if (live) setAccess('unknown') })
    return () => { live = false }
  }, [locationId, attempt])

  useEffect(() => {
    if (access !== 'allowed' || !locationId) return undefined
    let live = true
    setSources(null)
    listLeadSources(locationId)
      .then((list) => { if (live) setSources(list) })
      .catch(() => {})
    return () => { live = false }
  }, [access, locationId])

  const choices = leadSourceChoices({ sources, current: values.leadSource, allowNone: true })

  function submit() {
    if (sent.current) return undefined
    return submitGuard.current.run(save)
  }

  async function save() {
    if (!locationId) { setError(CONTACT_FORM_ERRORS.studio); return }
    const problem = validateContactForm(values)
    if (problem) { setError(problem); return }
    setError(null)
    setSaving(true)
    let res
    try {
      res = await createContact(buildContactCreate(values, { locationId }), { locationId })
    } catch (err) {
      // api() answers with an envelope rather than throwing; this is the belt.
      res = { success: false, error: `Network error: ${err?.message || err}` }
    } finally {
      setSaving(false)
    }
    if (!res?.success) {
      setError(contactSaveError(res, 'Could not add the contact. Please try again.'))
      return
    }
    sent.current = true
    // replace, not push: Back from the new contact goes to the list, never to
    // a filled-in form that could create the same person again.
    const newId = res.data?.id
    if (newId) router.replace(`/contacts/${newId}`)
    else if (router.canGoBack()) router.back()
    else router.replace('/contacts')
  }

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={Platform.OS === 'ios' ? headerHeight : 0}
      className="flex-1 bg-un1t-bg"
    >
      <Stack.Screen options={{ title: 'New contact', headerLeft: () => <BackHeaderLeft label="Contacts" fallbackHref="/contacts" /> }} />

      {access === 'checking' ? (
        <View className="py-16 items-center"><ActivityIndicator color="#94A3B8" /></View>
      ) : access === 'unknown' ? (
        <View className="py-16 items-center px-6">
          <Text className="text-base font-semibold text-un1t-text">Could not check</Text>
          <Text className="text-xs text-un1t-subtle text-center mt-1 mb-4">
            {accessError || 'Could not check whether you can add contacts here.'}
          </Text>
          <Button label="Try again" variant="secondary" onPress={() => setAttempt((n) => n + 1)} accessibilityLabel="Check again" />
        </View>
      ) : access !== 'allowed' ? (
        <View className="py-16 items-center px-6">
          <Text className="text-base font-semibold text-un1t-text">Not available</Text>
          <Text className="text-xs text-un1t-subtle text-center mt-1">
            {access === 'no_studio'
              ? CONTACT_FORM_ERRORS.studio
              : 'Adding contacts isn’t available to you at this studio.'}
          </Text>
        </View>
      ) : (
        <ScrollView contentContainerClassName="px-4 pt-4 pb-10" keyboardShouldPersistTaps="handled">
          {error && (
            <View className="bg-red-500/10 border border-red-500/30 rounded-xl p-3 mb-3" accessibilityRole="alert">
              <Text className="text-red-500 text-sm">{error}</Text>
            </View>
          )}

          <View className="bg-un1t-surface border border-un1t-border rounded-xl p-3 mb-4">
            <Text className="text-xs text-un1t-subtle">
              New contact at <Text className="text-un1t-text font-semibold">{activeLocation?.name || 'your studio'}</Text>.
            </Text>
          </View>

          <ContactFormFields values={values} onChange={setValues} leadSources={choices} disabled={saving} />

          <View className="mt-6">
            <Button
              label={saving ? 'Adding…' : 'Add contact'}
              onPress={submit}
              disabled={saving}
              loading={saving}
              accessibilityLabel="Add contact"
            />
          </View>
        </ScrollView>
      )}
    </KeyboardAvoidingView>
  )
}

// EVENTFORM.APP — create or edit an event, on the phone. One form with four
// smaller pages behind "More details"; the pages are this screen's own state,
// so Back and the phone's back button return to the form, never lose it.
//
// Rules and words: lib/event-form.js. Order of saving: lib/event-form-save.js.
// A new event is always saved as a draft; it goes on sale from its own page.
import { useEffect, useRef, useState } from 'react'
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from 'react-native'
import { Stack, useNavigation } from 'expo-router'
import { usePreventRemove } from 'expo-router/react-navigation'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Ionicons } from '@expo/vector-icons'
import { eventKindLabel, isRaceKind } from 'shared/events'
import { eventDayParts } from 'shared/event-list'
import { Text } from './ui/Text'
import Button from './ui/Button'
import Field from './ui/Field'
import ListRow from './ui/ListRow'
import Notice from './ui/Notice'
import SectionTitle from './ui/SectionTitle'
import BackHeaderLeft from './BackHeaderLeft'
import ChoiceChips from './ChoiceChips'
import MonthCalendar from './MonthCalendar'
import { EmailsPage, FIELD, Input, LongInput, MemberPage, PhotoPage, SessionFields, SessionsPage, VenueFields } from './EventFormParts'
import {
  FORM_KINDS, detailSummaries, firstProblemPage, formErrors, formWords, isFormDirty, sizeOptions, toggleSize, updateSession,
} from '../lib/event-form'
import { saveEventForm } from '../lib/event-form-save'
import { createEvent, removeEventPhoto, updateEvent, uploadEventPhoto } from '../lib/event-form-api'
import { colors } from '../lib/colors'

const KIND_OPTIONS = FORM_KINDS.map((key) => ({ key, label: eventKindLabel(key) }))
const PAGES = { photo: PhotoPage, member: MemberPage, sessions: SessionsPage, emails: EmailsPage }

function SizeChips({ form, onToggle }) {
  return (
    <View className="flex-row flex-wrap gap-2">
      {sizeOptions(form).map((n) => {
        const on = form.sizes.includes(n)
        return (
          <Pressable
            key={n}
            onPress={() => onToggle(n)}
            accessibilityRole="checkbox"
            accessibilityLabel={n === 1 ? '1 person' : `${n} people`}
            accessibilityState={{ checked: on }}
            className={`min-h-[44px] min-w-[52px] flex-row items-center justify-center gap-1 rounded-[10px] border px-3 py-2 ${on ? 'border-un1t-accent bg-un1t-selected' : 'border-un1t-border bg-un1t-bg active:bg-un1t-surface'}`}
          >
            {on ? <Ionicons name="checkmark" size={16} color={colors.accentHover} /> : null}
            <Text className={`text-[15px] ${on ? 'font-semibold text-un1t-accent-hover' : 'font-medium text-un1t-text'}`}>{n}</Text>
          </Pressable>
        )
      })}
    </View>
  )
}

/**
 * @param {object} props
 * @param {object} props.initial        the form to start from
 * @param {string|null} [props.id]      the event being edited; none = a new one
 * @param {string} props.locationId     the studio the event belongs to
 * @param {string} [props.today]        the studio's day: the first a new event can have
 * @param {string|null} [props.note]    said at the top (people have booked)
 * @param {string} props.saveLabel
 * @param {{ id: string, name: string, address: string|null }[]} [props.studios]  a host's event: where it may be held
 * @param {boolean} [props.studioLocked]  a host's event: its studio can no longer change
 * @param {string} props.backHref       where Cancel goes with nothing to go back to
 * @param {(id: string) => void} props.onSaved
 */
export default function EventForm({ initial, id = null, locationId, today, note = null, saveLabel, studios = [], studioLocked = false, backHref, onSaved }) {
  const navigation = useNavigation()
  const insets = useSafeAreaInsets()
  const scroll = useRef(null)
  const scrollY = useRef(0)
  const formY = useRef(0)
  const goTo = useRef(null)
  const inFlight = useRef(false)
  const [original] = useState(initial)
  const [form, setForm] = useState(initial)
  const latest = useRef(initial)
  const [page, setPage] = useState(null)
  const [calendarOpen, setCalendarOpen] = useState(false)
  const [checked, setChecked] = useState(false) // problems show once Save was pressed
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const [savedId, setSavedId] = useState(null)

  const words = formWords(form)
  const errors = checked ? formErrors(form) : {}
  const summary = detailSummaries(form)
  const race = isRaceKind(form.kind)
  const first = form.sessions[0]
  const dirty = isFormDirty(form, original)

  // Takes a change, (form) => form, and never a finished form: two changes can
  // arrive before the screen redraws (autocorrect ending a word as a day is
  // pressed, a photo picked while a field settles), and a form built from the
  // one on screen would undo the first of them.
  const set = (change) => {
    if (inFlight.current) return
    const before = latest.current
    // Everything was right before this change: a new empty session is not red
    // until Save is pressed again.
    if (checked && !firstProblemPage(formErrors(before), before)) setChecked(false)
    latest.current = change(before)
    setForm(latest.current)
    setError(null)
  }

  usePreventRemove(!savedId && (dirty || saving || page !== null), ({ data }) => {
    if (saving) return
    if (page) { openPage(null); return }
    Alert.alert(id ? 'Leave without saving?' : 'Leave this event?', id ? 'Your changes will be lost.' : 'What you typed will be lost.', [
      { text: 'Keep editing', style: 'cancel' },
      { text: 'Leave', style: 'destructive', onPress: () => navigation.dispatch(data.action) },
    ])
  })

  // Leaves only once the guard above has let go of the screen.
  useEffect(() => { if (savedId) onSaved(savedId) }, [savedId]) // eslint-disable-line react-hooks/exhaustive-deps

  // A smaller page opens at its top; coming back lands where the form was left.
  function openPage(next, { top = false } = {}) {
    if (!page && next) formY.current = scrollY.current
    goTo.current = next || top ? 0 : formY.current
    setPage(next)
    setCalendarOpen(false)
    if (!next && !page) scroll.current?.scrollTo({ y: 0, animated: true })
  }
  function placeScroll() {
    if (goTo.current === null) return
    scroll.current?.scrollTo({ y: goTo.current, animated: false })
    goTo.current = null
  }

  async function save() {
    if (inFlight.current) return
    const now = latest.current
    setChecked(true)
    const problems = firstProblemPage(formErrors(now), now)
    if (problems) {
      openPage(problems === 'main' ? null : problems, { top: true })
      setError('Check the parts marked in red.')
      return
    }
    inFlight.current = true
    setSaving(true)
    setError(null)
    let out
    try {
      const at = { locationId, mine: Boolean(now.mine) }
      out = await saveEventForm({
        form: now, original: id ? original : null, id, locationId,
        calls: {
          create: (body) => createEvent(body, at),
          update: (eventId, body) => updateEvent(eventId, body, at),
          uploadPhoto: (eventId, picked) => uploadEventPhoto(eventId, picked, at),
          removePhoto: (eventId) => removeEventPhoto(eventId, at),
        },
      })
    } catch (err) {
      out = { ok: false, error: `That did not save: ${err?.message || err}` }
    } finally {
      inFlight.current = false
      setSaving(false)
    }
    if (!out.ok) { setError(out.error); return }
    if (out.photoError) Alert.alert('Photo not saved', `${out.photoError} Open Edit to try again.`)
    setSavedId(out.id)
  }

  const Page = page ? PAGES[page] : null
  const title = page ? { photo: 'Photo', member: 'Member price', sessions: words.sessionsTitle, emails: 'Emails' }[page] : id ? 'Edit event' : 'New event'
  const rows = [['photo', 'Photo'], ...(form.mine ? [] : [['member', 'Member price']]), ['sessions', words.sessionsTitle], ['emails', 'Emails']]
  const rowError = { member: errors.member, emails: errors.emails, sessions: form.sessions.length > 1 && errors.sessions ? 'Something here needs fixing.' : null }

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} className="flex-1 bg-un1t-bg">
      <Stack.Screen options={{ title, headerLeft: () => <BackHeaderLeft label={page ? 'Back' : 'Cancel'} fallbackHref={backHref} /> }} />
      <ScrollView
        ref={scroll}
        className="flex-1"
        contentContainerClassName="px-4 pb-8"
        onScroll={(e) => { scrollY.current = e.nativeEvent.contentOffset.y }}
        scrollEventThrottle={32}
        onContentSizeChange={placeScroll}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
      >
        {Page ? <Page form={form} set={set} errors={errors} /> : (
          <>
            {note ? <Notice tone="apricot" className="mb-4">{note}</Notice> : null}
            {id ? null : (
              <Field label="Type" className="mb-5">
                <ChoiceChips options={KIND_OPTIONS} value={form.kind} onChange={(kind) => set((f) => ({ ...f, kind }))} />
              </Field>
            )}
            <Field label="Name" error={errors.name} className="mb-5">
              {(p) => <Input {...p} value={form.name} onChangeText={(name) => set((f) => ({ ...f, name }))} placeholder="What people will see" invalid={Boolean(errors.name)} returnKeyType="done" />}
            </Field>
            <Field label="Date" error={errors.date} className="mb-5">
              <Pressable
                onPress={() => setCalendarOpen((o) => !o)}
                accessibilityRole="button"
                accessibilityLabel={`Date, ${eventDayParts(form.date)?.long || 'not chosen'}`}
                accessibilityState={{ expanded: calendarOpen }}
                className={`${FIELD} flex-row items-center justify-between ${errors.date ? 'border-un1t-danger' : ''} active:opacity-70`}
              >
                <Text className={`flex-1 text-row ${form.date ? 'text-un1t-text' : 'text-un1t-subtle'}`}>
                  {form.date ? `${eventDayParts(form.date)?.long} ${form.date.slice(0, 4)}` : 'Choose a date'}
                </Text>
                <Ionicons name={calendarOpen ? 'chevron-up' : 'calendar-outline'} size={18} color={colors.subtle} />
              </Pressable>
              {calendarOpen ? (
                <View className="mt-2">
                  <MonthCalendar single startDate={form.date || null} endDate={form.date || null} minDate={id ? undefined : today} onChange={({ start }) => { set((f) => ({ ...f, date: start })); setCalendarOpen(false) }} />
                </View>
              ) : null}
            </Field>
            <View className="mb-5">
              <SessionFields session={first} words={words} errors={errors.sessions?.[first.key]} timeLabel={words.time} onChange={(patch) => set((f) => updateSession(f, first.key, patch))} />
            </View>
            {form.mine ? <VenueFields form={form} set={set} studios={studios} locked={studioLocked} error={errors.venue} /> : null}
            <Field label="Price per person (€)" error={errors.price} className="mb-5">
              {(p) => <Input {...p} value={form.price} onChangeText={(price) => set((f) => ({ ...f, price }))} placeholder="Free" keyboardType="decimal-pad" invalid={Boolean(errors.price)} />}
            </Field>
            {race ? (
              <Field label="People in a team" hint="Choose every size you allow." error={errors.sizes} className="mb-5">
                <SizeChips form={form} onToggle={(n) => set((f) => toggleSize(f, n))} />
              </Field>
            ) : null}
            <Field label="Description" error={errors.description} className="mb-6">
              {(p) => <LongInput {...p} value={form.description} onChangeText={(description) => set((f) => ({ ...f, description }))} placeholder="What happens, who it is for, what to bring" />}
            </Field>
            <SectionTitle className="mb-1">More details</SectionTitle>
            {rows.map(([key, label], i) => (
              <ListRow
                key={key}
                first={i === 0}
                title={label}
                detail={rowError[key] ? <Text className="mt-0.5 text-[15px] text-un1t-danger">{rowError[key]}</Text> : summary[key]}
                onPress={() => openPage(key)}
              />
            ))}
            <Text className="mt-4 text-[13px] text-un1t-subtle">Early bird prices, sign-up questions and raffles are on the website.</Text>
          </>
        )}
      </ScrollView>
      <View className="border-t border-un1t-border bg-un1t-bg px-4 pt-3" style={{ paddingBottom: Math.max(insets.bottom, 12) }}>
        {error ? <View accessibilityLiveRegion="polite"><Notice tone="rose" className="mb-3">{error}</Notice></View> : null}
        {page
          ? <Button size="lg" label="Done" onPress={() => openPage(null)} />
          : <Button size="lg" label={saving ? 'Saving…' : saveLabel} onPress={save} loading={saving} disabled={Boolean(id) && !dirty} />}
      </View>
    </KeyboardAvoidingView>
  )
}

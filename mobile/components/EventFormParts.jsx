// EVENTFORM.APP — the event form's smaller pages: photo, member price,
// sessions and emails. Each is given the form and one `set((form) => form)`; the words
// and rules are lib/event-form.js.
import { useRef, useState } from 'react'
import { Alert, Image, Platform, Pressable, Switch, View } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import * as ImagePicker from 'expo-image-picker'
import { Text, TextInput } from './ui/Text'
import Button from './ui/Button'
import Field from './ui/Field'
import Notice from './ui/Notice'
import ChoiceChips from './ChoiceChips'
import { earlyTimeHint, timeOnBlur } from '../lib/availability-form'
import {
  addSession, canAddSession, canRemoveSession, chooseVenue, emailState, emailsOf, formWords, parseEuros, priceWords, removeSession, updateSession,
} from '../lib/event-form'
import { colors } from '../lib/colors'

export const FIELD = 'bg-white border border-un1t-border rounded-[10px] px-3 py-2 min-h-[48px] text-row text-un1t-text'

export function Input({ invalid = false, className = '', ...props }) {
  return <TextInput placeholderTextColor={colors.subtle} className={`${FIELD} ${invalid ? 'border-un1t-danger' : ''} ${className}`.trim()} {...props} />
}

export function LongInput(props) {
  return <Input multiline textAlignVertical="top" style={{ minHeight: 120 }} {...props} />
}

/** A start time and its places, side by side: the main page and each session. */
export function SessionFields({ session, words, errors, timeLabel, name = '', onChange }) {
  const hint = errors?.time ? null : earlyTimeHint(session.time)
  return (
    <View>
      <View className="flex-row gap-3">
        <Field label={timeLabel} error={errors?.time} className="flex-1">
          <Input
            value={session.time}
            onChangeText={(time) => onChange({ time })}
            onBlur={() => onChange((s) => ({ time: timeOnBlur(s.time) }))}
            placeholder="10:00"
            keyboardType={Platform.OS === 'ios' ? 'numbers-and-punctuation' : 'default'}
            autoCorrect={false}
            autoCapitalize="none"
            returnKeyType="done"
            invalid={Boolean(errors?.time)}
            accessibilityLabel={[name, timeLabel].filter(Boolean).join(', ')}
          />
        </Field>
        <Field label={words.places} error={errors?.places} className="flex-1">
          <Input
            value={session.places}
            onChangeText={(places) => onChange({ places })}
            placeholder={words.placesEmpty}
            keyboardType="number-pad"
            invalid={Boolean(errors?.places)}
            accessibilityLabel={[name, words.places].filter(Boolean).join(', ')}
          />
        </Field>
      </View>
      {hint ? <Text className="mt-1 text-[13px] text-tone-apricot-ink">{hint}</Text> : null}
    </View>
  )
}

/** HOSTAPP.1 — where a host's event is held: one of the studios, or a place they type. */
export function VenueFields({ form, set, studios, locked, error }) {
  const { venue } = form
  const type = (patch) => set((f) => ({ ...f, venue: { ...f.venue, ...patch } }))
  const picked = studios.find((s) => s.id === venue.studioId)
  if (locked && venue.studioId) {
    return (
      <Field label="Where it is held" hint="The studio is fixed. Ask the studio to change it." className="mb-5">
        <Text className="text-row text-un1t-text">{picked?.name || venue.name}</Text>
      </Field>
    )
  }
  return (
    <View className="mb-5">
      <Field label="Where it is held" error={error} className="mb-3">
        {studios.length > 0 && !locked ? (
          <ChoiceChips
            options={[...studios.map((s) => ({ key: s.id, label: s.name })), { key: 'other', label: 'Somewhere else' }]}
            value={venue.studioId || 'other'}
            onChange={(key) => set((f) => chooseVenue(f, studios.find((s) => s.id === key) || null))}
          />
        ) : null}
      </Field>
      {venue.studioId ? null : (
        <>
          <Input value={venue.name} onChangeText={(name) => type({ name })} placeholder="Name of the place" accessibilityLabel="Name of the place" invalid={Boolean(error)} className="mb-2" />
          <Input value={venue.address} onChangeText={(address) => type({ address })} placeholder="Address, if people need it" accessibilityLabel="Address of the place" />
        </>
      )}
    </View>
  )
}

export function PhotoPage({ form, set }) {
  const { picked, url } = form.photo
  const shown = picked?.uri || url
  const opening = useRef(false)

  // One at a time: two pickers asked for together lock each other, and the
  // phone is then stuck on the photos with neither a pick nor Cancel working.
  async function pick(camera) {
    if (opening.current) return
    opening.current = true
    try {
      await pickOne(camera)
    } catch {
      Alert.alert('That photo did not open', 'Try again, or choose another one.')
    } finally {
      opening.current = false
    }
  }

  async function pickOne(camera) {
    const perm = camera ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync()
    if (!perm.granted) {
      Alert.alert(camera ? 'Camera is off' : 'Photos are off', `Allow ${camera ? 'the camera' : 'photos'} for this app in your phone's settings.`)
      return
    }
    // Quality below 1 also turns an iPhone's HEIC photo into a JPEG.
    const options = { mediaTypes: ImagePicker.MediaTypeOptions.Images, quality: 0.7, allowsEditing: false }
    const r = camera ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options)
    const a = r.canceled ? null : r.assets?.[0]
    if (a) set((f) => ({ ...f, photo: { url: f.photo.url, picked: { uri: a.uri, name: a.fileName || 'photo.jpg', mimeType: a.mimeType || 'image/jpeg' } } }))
  }

  return (
    <View>
      {shown ? (
        <Image source={{ uri: shown }} accessibilityLabel="The event's photo" resizeMode="cover" className="mb-4 w-full rounded-2xl bg-un1t-surface" style={{ aspectRatio: 16 / 9 }} />
      ) : (
        <View className="mb-4 w-full items-center justify-center rounded-2xl bg-un1t-surface" style={{ aspectRatio: 16 / 9 }}>
          <Ionicons name="image-outline" size={34} color={colors.subtle} />
          <Text className="mt-2 text-[15px] text-un1t-subtle">No photo yet</Text>
        </View>
      )}
      <Text className="mb-4 text-[15px] text-un1t-subtle">It sits at the top of the public page and in the link people share. A wide photo works best.</Text>
      <Button variant="secondary" size="lg" label="Choose from photos" onPress={() => pick(false)} className="mb-2" icon={<Ionicons name="images-outline" size={18} color={colors.text} />} />
      <Button variant="secondary" size="lg" label="Take a photo" onPress={() => pick(true)} className="mb-2" icon={<Ionicons name="camera-outline" size={18} color={colors.text} />} />
      {shown ? <Button variant="quietDanger" size="lg" label="Remove photo" onPress={() => set((f) => ({ ...f, photo: { url: null, picked: null } }))} /> : null}
    </View>
  )
}

export function MemberPage({ form, set, errors }) {
  const everyone = parseEuros(form.price)
  return (
    <View>
      <View className="mb-4 min-h-[48px] flex-row items-center justify-between gap-3">
        <Text className="flex-1 text-row text-un1t-text">Members pay a different price</Text>
        <Switch
          style={{ alignSelf: 'center' }}
          value={form.memberOn}
          onValueChange={(memberOn) => set((f) => ({ ...f, memberOn }))}
          trackColor={{ false: colors.menuText, true: colors.accent }}
          thumbColor={colors.bg}
          ios_backgroundColor={colors.border}
          accessibilityLabel="Members pay a different price"
        />
      </View>
      {form.memberOn ? (
        <Field label="Member price per person (€)" error={errors.member} hint={Number.isNaN(everyone) ? null : everyone > 0 ? `Everyone else pays ${priceWords(everyone)}.` : 'It is free for everyone else.'}>
          {(p) => <Input {...p} value={form.memberPrice} onChangeText={(memberPrice) => set((f) => ({ ...f, memberPrice }))} placeholder="What members pay" keyboardType="decimal-pad" invalid={Boolean(errors.member)} />}
        </Field>
      ) : null}
      <Text className="mt-4 text-[15px] text-un1t-subtle">Members are recognised by the email they book with.</Text>
    </View>
  )
}

export function SessionsPage({ form, set, errors }) {
  const words = formWords(form)
  const title = words.noun[0].toUpperCase() + words.noun.slice(1)
  return (
    <View>
      <Text className="mb-4 text-[15px] text-un1t-subtle">{words.sessionsHint}</Text>
      {form.sessions.map((s, i) => {
        const name = s.label || `${title} ${i + 1}`
        return (
          <View key={s.key} className="mb-3 rounded-2xl bg-un1t-surface p-4">
            <View className="mb-1 min-h-[44px] flex-row items-center justify-between">
              <Text className="flex-1 text-row font-semibold text-un1t-text">{name}</Text>
              {canRemoveSession(form, s) ? (
                <Pressable onPress={() => set((f) => removeSession(f, s.key))} accessibilityRole="button" accessibilityLabel={`Remove ${name}`} className="-mr-2 h-[44px] w-[44px] items-center justify-center active:opacity-60">
                  <Ionicons name="trash-outline" size={20} color={colors.danger} />
                </Pressable>
              ) : null}
            </View>
            <SessionFields session={s} words={words} errors={errors.sessions?.[s.key]} timeLabel="Start" name={name} onChange={(patch) => set((f) => updateSession(f, s.key, patch))} />
            {s.booked > 0 ? (
              <Text className="mt-2 text-[13px] text-un1t-subtle">{`${s.booked} ${s.booked === 1 ? 'booking' : 'bookings'}. Move or cancel ${s.booked === 1 ? 'it' : 'them'} before you remove this ${words.noun}.`}</Text>
            ) : null}
          </View>
        )
      })}
      {canAddSession(form) ? <Button variant="secondary" size="lg" label={words.addSession} onPress={() => set(addSession)} icon={<Ionicons name="add" size={20} color={colors.text} />} /> : null}
    </View>
  )
}

export function EmailsPage({ form, set, errors }) {
  const [open, setOpen] = useState(emailsOf(form)[0].key)
  const change = (key, patch) => set((f) => ({ ...f, emails: { ...f.emails, [key]: { ...f.emails[key], ...patch } } }))
  return (
    <View>
      <Text className="mb-3 text-[15px] text-un1t-subtle">Leave these empty to send the usual wording. The event&apos;s details are always included.</Text>
      {errors.emails ? <Notice tone="rose" className="mb-3">{errors.emails}</Notice> : null}
      {emailsOf(form).map(({ key, label, when, hint }, i) => {
        const mail = form.emails[key]
        const isOpen = open === key
        return (
          <View key={key} className={i ? 'border-t border-un1t-border' : ''}>
            <Pressable
              onPress={() => setOpen(isOpen ? null : key)}
              accessibilityRole="button"
              accessibilityLabel={`${label}, ${emailState(mail)}`}
              accessibilityState={{ expanded: isOpen }}
              className="min-h-[60px] flex-row items-center gap-3 py-3 active:opacity-60"
            >
              <View className="flex-1">
                <Text className="text-row font-medium text-un1t-text">{label}</Text>
                <Text className="mt-0.5 text-[15px] text-un1t-subtle">{when}</Text>
              </View>
              <Text className="text-[15px] text-un1t-subtle">{emailState(mail)}</Text>
              <Ionicons name={isOpen ? 'chevron-up' : 'chevron-down'} size={18} color={colors.subtle} />
            </Pressable>
            {isOpen ? (
              <View className="pb-4">
                <Field label="Subject" className="mb-3">
                  <Input value={mail.subject} onChangeText={(subject) => change(key, { subject })} placeholder="Usual subject" accessibilityLabel={`${label}, subject`} />
                </Field>
                {mail.template ? (
                  <Text className="text-[15px] text-un1t-subtle">The message comes from a saved template. Change it on the website.</Text>
                ) : (
                  <Field label="Message" hint={hint}>
                    <LongInput value={mail.intro} onChangeText={(intro) => change(key, { intro })} placeholder="Usual message" accessibilityLabel={`${label}, message`} />
                  </Field>
                )}
              </View>
            ) : null}
          </View>
        )
      })}
    </View>
  )
}

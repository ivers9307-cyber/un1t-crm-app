// CC-M.1 — merged notes + activities timeline for the mobile contact
// command-centre, with the web drawer's Note-first composer on top.
//
// The composer POSTs /api/contacts/[id]/notes (createContactNote) — the
// session route that also copies the note into Glofox as a front-desk
// interaction (GLOFOX-NOTES). Inbound Glofox interactions arrive as
// activities rows with source='glofox' and get the same provenance chip
// the web timeline shows, so staff can tell a front-desk Glofox note
// from a CRM one at a glance.
import { useState } from 'react'
import { View, ActivityIndicator } from 'react-native'
import { Text, TextInput } from './ui/Text'
import { Ionicons } from '@expo/vector-icons'
import { Button, SectionTitle, Tabs, Tag } from './ui'
import { colors } from '../lib/colors'
import { createContactNote } from '../lib/contacts-api'
import StudioTag from './StudioTag'
import {
  mergeTimeline, timelineFilterGroup, TIMELINE_FILTERS,
  isGlofoxSynced, timelineIconMeta,
} from '../lib/contact-command-centre'

function fmtItemDate(iso) {
  if (!iso) return ''
  return new Date(iso).toLocaleString('en-IE', {
    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
  })
}

function NoteComposer({ contactId, syncsToGlofox, onCreated, noteLocationId, studioName }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [flash, setFlash] = useState(null)

  const trimmed = text.trim()

  async function submit() {
    if (!trimmed || busy) return
    setBusy(true)
    setError(null)
    setFlash(null)
    const res = await createContactNote(contactId, trimmed, { locationId: noteLocationId })
    setBusy(false)
    if (!res?.success) {
      setError(res?.error || 'Could not save the note')
      return
    }
    setText('')
    setFlash('Note added')
    onCreated?.()
  }

  return (
    <View>
      <TextInput
        value={text}
        onChangeText={(v) => { setText(v); setFlash(null) }}
        multiline
        placeholder="Add a note…"
        placeholderTextColor={colors.muted}
        className="min-h-[80px] rounded-[10px] border border-un1t-border bg-un1t-bg px-3 py-3 text-base text-un1t-text"
        textAlignVertical="top"
        accessibilityLabel="Note text"
      />
      <View className="mt-2 flex-row items-center justify-between gap-3">
        <Text className="flex-1 text-[13px] text-un1t-subtle">
          {studioName ? `Files at ${studioName}. ` : ''}
          {syncsToGlofox ? 'Also posts to the member’s Glofox timeline.' : 'Visible to staff on web and mobile.'}
        </Text>
        <Button
          label="Add note"
          size="sm"
          onPress={submit}
          loading={busy}
          disabled={!trimmed}
        />
      </View>
      {!!flash && !error && <Text className="mt-2 text-[15px] text-tone-mint-ink">{flash}</Text>}
      {!!error && <Text className="mt-2 text-[15px] text-tone-rose-ink">{error}</Text>}
    </View>
  )
}

function TimelineItem({ item, isFirst, studioName }) {
  const meta = timelineIconMeta(item.activityType)
  const body = item.content || item.note || item.description || ''
  const showSubject = item.kind === 'activity' && item.activityType !== 'note' && item.subject
  return (
    <View className={`flex-row gap-3 py-3 ${isFirst ? '' : 'border-t border-un1t-border'}`}>
      <View className={`h-9 w-9 rounded-full items-center justify-center ${meta.bg}`}>
        <Ionicons name={meta.icon} size={18} color={meta.color} />
      </View>
      <View className="flex-1 min-w-0">
        <View className="flex-row items-start justify-between gap-2">
          <View className="min-w-0 flex-1 flex-row flex-wrap items-center gap-1.5">
            <Text className="text-[13px] font-medium text-un1t-subtle">{meta.label}</Text>
            {isGlofoxSynced(item) && (
              <Tag>Glofox</Tag>
            )}
            <StudioTag name={studioName} />
          </View>
          <Text className="text-[13px] text-un1t-subtle">{fmtItemDate(item.date)}</Text>
        </View>
        {showSubject ? (
          <Text className="mt-1 text-[15px] font-medium text-un1t-text">{item.subject}</Text>
        ) : null}
        {body ? (
          <Text className="mt-1 text-[15px] leading-[21px] text-un1t-subtle">{body}</Text>
        ) : null}
        {item.kind === 'activity' && item.done
          && item.activityType !== 'pipeline' && item.activityType !== 'booking' && (
          <Text className="mt-1 text-[13px] font-medium text-tone-mint-ink">Completed</Text>
        )}
      </View>
    </View>
  )
}

/**
 * @param {object} props
 * @param {string}  props.contactId
 * @param {boolean} props.syncsToGlofox  a note posted here also lands in Glofox (composer hint)
 * @param {boolean} [props.canNote]      CARDLENS-M.4 — show the note composer (the route's decision)
 * @param {string|null} [props.noteLocationId] CARDLENS-M.8 — file notes at this studio (null: the primary)
 * @param {string|null} [props.noteStudioName] CARDLENS-M.8 — its short name, for the composer's hint
 * @param {Array|null} props.notes       null while the bundle is loading
 * @param {Array|null} props.activities
 * @param {string|null} props.loadError
 * @param {() => void} props.onRefresh   re-fetch the bundle after a note post
 * @param {(locationId: string|null) => string|null} [props.studioNameFor]
 *   CARDLENS-M.3 — a row's studio tag (null for a one-studio person)
 */
export default function ContactTimelineSection({
  contactId, syncsToGlofox, notes, activities, loadError, onRefresh, studioNameFor = () => null, canNote = true,
  noteLocationId = null, noteStudioName = null,
}) {
  const [filter, setFilter] = useState('all')
  const loading = notes == null && activities == null && !loadError
  const timeline = mergeTimeline(notes, activities)
  const items = filter === 'all'
    ? timeline
    : timeline.filter((i) => timelineFilterGroup(i) === filter)

  return (
    <View>
      <SectionTitle>Notes and activity</SectionTitle>

      {canNote && (
        <NoteComposer
          contactId={contactId}
          syncsToGlofox={syncsToGlofox}
          onCreated={onRefresh}
          noteLocationId={noteLocationId}
          studioName={noteStudioName}
        />
      )}

      <View className="-mx-2 mt-3 mb-1">
        <Tabs tabs={TIMELINE_FILTERS} value={filter} onChange={setFilter} />
      </View>

      <View>
        {loading ? (
          <View className="py-8 items-center"><ActivityIndicator color={colors.accent} /></View>
        ) : loadError ? (
          <Text className="px-4 py-8 text-center text-[15px] text-un1t-subtle">{loadError}</Text>
        ) : items.length === 0 ? (
          <Text className="py-8 text-center text-[15px] text-un1t-subtle">No activity yet</Text>
        ) : (
          items.map((item, i) => (
            <TimelineItem
              key={`${item.kind}-${item.id ?? i}`}
              item={item}
              isFirst={i === 0}
              studioName={studioNameFor(item.location_id)}
            />
          ))
        )}
      </View>
    </View>
  )
}

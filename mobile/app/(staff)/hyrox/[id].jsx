// Hyrox session detail — the leaner coach card + the native board preview, with
// full control: approve / send back, regenerate, and push to the studio TV.
import { useState, useCallback } from 'react'
import { View, ScrollView, ActivityIndicator } from 'react-native'
import { Text } from '../../../components/ui/Text'
import Button from '../../../components/ui/Button'
import Notice from '../../../components/ui/Notice'
import SectionTitle from '../../../components/ui/SectionTitle'
import Tag from '../../../components/ui/Tag'
import { Ionicons } from '@expo/vector-icons'
import { useLocalSearchParams, useFocusEffect, Stack } from 'expo-router'
import { getSession, setSessionStatus, regenerateSession, pushSessionToTv } from '../../../lib/hyrox-api'
import HyroxBoardRN from '../../../components/HyroxBoardRN'
import { colors } from '../../../lib/colors'

const STATUS = {
  draft: { text: 'Draft', tone: 'apricot' },
  approved: { text: 'Approved', tone: 'mint' },
  published: { text: 'Published', tone: 'mint' },
}

function Field({ label, value }) {
  if (!value) return null
  return (
    <View className="mb-2.5">
      <Text className="text-[13px] font-medium text-un1t-subtle mb-0.5">{label}</Text>
      <Text className="text-row text-un1t-text">{value}</Text>
    </View>
  )
}

export default function HyroxSessionDetail() {
  const { id } = useLocalSearchParams()
  const [session, setSession] = useState(undefined) // undefined = loading
  const [busy, setBusy] = useState(null)
  const [error, setError] = useState(null)
  const [note, setNote] = useState(null)

  const load = useCallback(async () => {
    const res = await getSession(id)
    if (res.success) setSession(res.data)
    else { setError(res.error || 'Failed to load'); setSession(null) }
  }, [id])

  useFocusEffect(useCallback(() => { load() }, [load]))

  async function run(key, fn, okNote) {
    setBusy(key); setError(null); setNote(null)
    try {
      const res = await fn()
      if (!res.success) throw new Error(res.error || 'Something went wrong')
      if (okNote) setNote(okNote)
      await load()
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(null)
    }
  }

  if (session === undefined) {
    return (
      <View className="flex-1 bg-un1t-bg items-center justify-center">
        <Stack.Screen options={{ title: 'Session' }} />
        <ActivityIndicator color={colors.accent} />
      </View>
    )
  }
  if (!session) {
    return (
      <View className="flex-1 bg-un1t-bg px-4">
        <Stack.Screen options={{ title: 'Session' }} />
        <Text className="text-[15px] text-tone-rose-ink">{error || 'Session not found.'}</Text>
      </View>
    )
  }

  const fs = session.full_session || {}
  const badge = STATUS[session.status] || { text: session.status, tone: 'neutral' }
  const isPublished = session.status === 'published'
  const isApproved = session.status === 'approved'
  const canPush = session.board && (isApproved || isPublished)
  const title = `Week ${session.week_no} · Session ${session.slot}`

  const ActionBtn = ({ label, icon, on, disabled, primary }) => (
    <Button
      label={label}
      variant={primary ? 'primary' : 'secondary'}
      onPress={on}
      disabled={disabled || busy != null}
      icon={<Ionicons name={icon} size={18} color={disabled || busy != null ? colors.disabledText : primary ? colors.bg : colors.text} />}
      className="mb-2"
    />
  )

  return (
    <>
      <Stack.Screen options={{ title }} />
      <ScrollView className="flex-1 bg-un1t-bg" contentContainerClassName="px-4 pb-10">
        <View className="flex-row items-center gap-2 mb-3">
          <Tag tone={badge.tone}>{badge.text}</Tag>
          <Text className="text-[15px] text-un1t-subtle capitalize">{session.phase} phase</Text>
        </View>

        {session.focus ? <Text className="text-section font-semibold text-un1t-text mb-3">{session.focus}</Text> : null}

        {note ? (
          <Notice tone="mint" className="mb-3">{note}</Notice>
        ) : null}
        {error ? (
          <Notice tone="rose" className="mb-3">{error}</Notice>
        ) : null}

        {/* Actions */}
        <View className="mb-4">
          {!isPublished && !isApproved && (
            <ActionBtn label="Approve" icon="checkmark" primary on={() => run('approve', () => setSessionStatus(id, 'approved'), 'Approved')} />
          )}
          {isApproved && (
            <ActionBtn label="Send back to draft" icon="arrow-undo" on={() => run('draft', () => setSessionStatus(id, 'draft'), 'Sent back to draft')} />
          )}
          {canPush && (
            <ActionBtn label={busy === 'push' ? 'Pushing…' : 'Push to TV'} icon="tv" on={() => run('push', () => pushSessionToTv(id), 'Live on the TV')} />
          )}
          {!isPublished && (
            <ActionBtn label={busy === 'regen' ? 'Regenerating…' : 'Regenerate'} icon="refresh" disabled={busy === 'regen'} on={() => run('regen', () => regenerateSession(id))} />
          )}
        </View>

        {/* TV board preview */}
        {session.board ? (
          <View className="mb-4">
            <SectionTitle className="mt-2 mb-2">TV board</SectionTitle>
            <HyroxBoardRN board={session.board} />
          </View>
        ) : null}

        {/* Coach session (leaner — no warmup, single level) */}
        <SectionTitle className="mt-2 mb-2">Coach session</SectionTitle>
        <View className="bg-un1t-surface rounded-2xl p-4">
          <Field label="Strength" value={fs.strength} />
          <Field label="Main" value={fs.main} />
          <Field label="Finisher" value={fs.finisher} />
          {Array.isArray(fs.cues) && fs.cues.length > 0 ? (
            <View className="mb-2.5">
              <Text className="text-[13px] font-medium text-un1t-subtle mb-0.5">Cues</Text>
              {fs.cues.map((c, i) => (
                <Text key={i} className="text-row text-un1t-text">• {c}</Text>
              ))}
            </View>
          ) : null}
          <Field label="Why" value={fs.why} />
        </View>
      </ScrollView>
    </>
  )
}

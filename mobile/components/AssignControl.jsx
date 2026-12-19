// MOBILE-INBOX.1 — who owns this thread, and the sheet that changes it. One
// component for the WhatsApp, Instagram and Mail thread screens, the phone's
// counterpart of the web's src/components/inbox/AssignControl.jsx.
//
// What the screen sees is a small label in its header area: "Unassigned",
// "You", or the owner's first name. Tapping it opens the sheet: the current
// owner, "Assign to me", the colleagues who can work this thread at its
// studio (names only, from GET …/assign) and "Unassign".
//
// The picker is read when the sheet opens, every time: the list is who may be
// named NOW, and a colleague may have taken the thread since this screen
// loaded. Before that the label is drawn from what the thread read already
// said (`assignedTo`, and `assigneeName` where the route gives one). Only a
// thread owned by someone the screen cannot name reads the picker early, for
// the name; an unowned thread costs no request.
//
// Nothing is assumed saved: a failed load or write shows the route's sentence
// in the sheet and the label stays at what the server last said. Every rule
// and word is in ../lib/inbox-assign.js (tested); this file only draws.

import { useCallback, useEffect, useRef, useState } from 'react'
import { View, Text, Pressable, ScrollView, ActivityIndicator } from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { Button, Modal } from './ui'
import { createInFlightGuard } from '../lib/in-flight-guard'
import {
  getAssignPicker, assignConversation, assigneeFor, assignSheetRows,
  ownerChipLabel, ownerSentence,
} from '../lib/inbox-assign'

/**
 * @param {object} props
 * @param {'whatsapp'|'instagram'|'mail'} props.channel
 * @param {string} props.conversationId
 * @param {string} [props.locationId]      the studio the screen's other calls name
 * @param {string|null} [props.assignedTo]   the thread row's assigned_to
 * @param {string|null} [props.assigneeName] the owner's name, when the thread read gives it
 * @param {string|null} [props.viewerId]     the signed-in profile id, until the route says
 * @param {(data: { assigned_to: string|null, assignee_name: string|null }) => void} [props.onChanged]
 * @param {'link'|'chip'} [props.variant]    'link' sits in a text row, 'chip' among status chips
 */
export default function AssignControl({
  channel, conversationId, locationId, assignedTo = null, assigneeName = null,
  viewerId = null, onChanged, variant = 'link', className = '',
}) {
  const [owner, setOwner] = useState(assignedTo || null)
  const [ownerName, setOwnerName] = useState(assigneeName || null)
  const [viewer, setViewer] = useState(viewerId || null)
  const [staff, setStaff] = useState(null) // null = not loaded
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(null) // 'me' | 'none' | a profile id
  const [error, setError] = useState(null)
  // The last owner whose name is known, so a refresh that repeats the same
  // owner id does not wipe the name the route already gave.
  const known = useRef({ id: assignedTo || null, name: assigneeName || null })
  const loadSeq = useRef(0)
  const guard = useRef(createInFlightGuard())

  const load = useCallback(async () => {
    const seq = ++loadSeq.current
    setLoading(true)
    setError(null)
    const res = await getAssignPicker(channel, conversationId, locationId)
    // A newer read (or another thread) has taken over: drop this answer.
    if (seq !== loadSeq.current) return
    setLoading(false)
    if (!res.success) { setError(res.error); return }
    known.current = { id: res.data.assigned_to, name: res.data.assignee_name }
    setOwner(res.data.assigned_to)
    setOwnerName(res.data.assignee_name)
    if (res.data.viewer_id) setViewer(res.data.viewer_id)
    setStaff(res.data.staff)
  }, [channel, conversationId, locationId])

  // Another thread in the same screen: nothing of the last one stays, not its
  // colleagues, its open sheet or its error. And when the thread changes or
  // the screen goes, no answer still in flight may land. Declared before the
  // effect below, so a read that one starts is not cleared by this one.
  useEffect(() => {
    setStaff(null)
    setOpen(false)
    setError(null)
    setLoading(false)
    return () => { loadSeq.current += 1 }
  }, [channel, conversationId])

  // The thread read is the truth until the picker is: follow its owner, and
  // keep a name only for the owner it belongs to.
  useEffect(() => {
    const id = assignedTo || null
    const name = id ? (assigneeName || (known.current.id === id ? known.current.name : null)) : null
    known.current = { id, name }
    setOwner(id)
    setOwnerName(name)
    if (viewerId) setViewer(viewerId)
    // Someone else has it and nothing names them: one read, for the label.
    if (id && !name && id !== viewerId) load()
  }, [assignedTo, assigneeName, viewerId, load])

  function openSheet() {
    setOpen(true)
    load()
  }

  function closeSheet() {
    if (saving) return
    setOpen(false)
    setError(null)
  }

  // target: a profile id, or null to unassign. `mark` is the row that spins.
  function choose(target, mark) {
    guard.current.run(async () => {
      if ((target || null) === owner) { setOpen(false); return }
      setSaving(mark)
      setError(null)
      let res
      try {
        res = await assignConversation(channel, conversationId, assigneeFor(target, viewer), locationId)
      } finally {
        setSaving(null)
      }
      if (!res.success) { setError(res.error); return }
      known.current = { id: res.data.assigned_to, name: res.data.assignee_name }
      setOwner(res.data.assigned_to)
      setOwnerName(res.data.assignee_name)
      setOpen(false)
      onChanged?.(res.data)
    })
  }

  if (!conversationId) return null

  const state = { assignedTo: owner, assigneeName: ownerName, viewerId: viewer }
  const label = ownerChipLabel(state)
  const sentence = ownerSentence(state)
  const mine = !!owner && !!viewer && owner === viewer
  const rows = assignSheetRows({ staff, viewerId: viewer, assignedTo: owner, assigneeName: ownerName })
  const busy = saving !== null
  const tint = mine ? '#1D4ED8' : owner ? '#334155' : '#64748B'

  return (
    <>
      <Pressable
        onPress={openSheet}
        accessibilityRole="button"
        accessibilityLabel={`${sentence}. Change who owns this conversation`}
        hitSlop={8}
        testID="thread-owner"
        className={variant === 'chip'
          ? `flex-row items-center px-1.5 py-0.5 rounded ${mine ? 'bg-blue-500/10' : 'bg-slate-500/10'} ${className}`
          : `flex-row items-center ${className}`}
      >
        <Ionicons name="person-outline" size={variant === 'chip' ? 10 : 13} color={tint} />
        <Text
          numberOfLines={1}
          className={variant === 'chip'
            ? `text-[10px] font-semibold ml-1 ${mine ? 'text-blue-700' : 'text-slate-700'}`
            : `text-xs ml-1 ${mine ? 'text-blue-700 font-semibold' : owner ? 'text-slate-700 font-semibold' : 'text-un1t-subtle'}`}
          style={{ maxWidth: 96 }}
        >
          {label}
        </Text>
      </Pressable>

      <Modal open={open} onClose={closeSheet} title="Assign conversation" dismissable={!busy}>
        <Text className="text-sm text-un1t-text mb-3" testID="thread-owner-sentence">{sentence}</Text>

        {!mine && (
          <Button
            label="Assign to me"
            onPress={() => choose(viewer || 'me', 'me')}
            loading={saving === 'me'}
            disabled={busy}
            className="mb-2"
          />
        )}

        {staff === null ? (
          loading ? (
            <View className="py-4 items-center">
              <ActivityIndicator />
            </View>
          ) : (
            <Button label="Load colleagues" variant="secondary" onPress={load} disabled={busy} className="mb-2" />
          )
        ) : (
          <>
            {rows.colleagues.length > 0 ? (
              <>
                <Text className="text-xs text-un1t-subtle mt-1 mb-1.5">Colleagues</Text>
                <ScrollView style={{ maxHeight: 260 }} className="mb-1">
                  {rows.colleagues.map(row => (
                    <Pressable
                      key={row.id}
                      onPress={() => choose(row.id, row.id)}
                      disabled={busy || row.current}
                      accessibilityRole="button"
                      accessibilityLabel={row.current ? `${row.label}, the current owner` : `Assign to ${row.label}`}
                      accessibilityState={{ disabled: busy || row.current, selected: row.current, busy: saving === row.id }}
                      className={`flex-row items-center bg-un1t-surface border border-un1t-border rounded-xl px-3 py-3 mb-2 ${
                        busy && saving !== row.id ? 'opacity-50' : 'active:opacity-70'
                      }`}
                    >
                      <Text className="text-sm text-un1t-text flex-1" numberOfLines={1}>{row.label}</Text>
                      {saving === row.id
                        ? <ActivityIndicator size="small" />
                        : row.current ? <Ionicons name="checkmark" size={18} color="#16A34A" /> : null}
                    </Pressable>
                  ))}
                </ScrollView>
              </>
            ) : (
              <Text className="text-xs text-un1t-subtle mt-1 mb-2">
                No one else can work this conversation at this studio.
              </Text>
            )}
            {rows.stranded && <Text className="text-xs text-amber-700 mb-2">{rows.stranded}</Text>}
          </>
        )}

        {owner && (
          <Button
            label="Unassign"
            variant="secondary"
            onPress={() => choose(null, 'none')}
            loading={saving === 'none'}
            disabled={busy}
            className="mt-1"
          />
        )}

        {error && <Text className="text-xs text-red-600 mt-2" accessibilityRole="alert">{error}</Text>}

        <Button label="Close" variant="ghost" onPress={closeSheet} disabled={busy} className="mt-2" />
      </Modal>
    </>
  )
}

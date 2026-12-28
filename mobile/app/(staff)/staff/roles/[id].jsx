// STAFF-C2c-i / C3-wizard.2 — per-location studio-assignment manager.
// An owner (at their owned studios) or master (anywhere) can change the
// role at each studio, ADD the member to another studio, or REMOVE them
// from one. Uses the safe payload builder (mobile/lib/staff-edit.js):
// existing assignments echo their permissions + door access (only the
// role changes); a removed assignment is OMITTED so the server deletes it
// (and revokes door access); an added studio is appended at role
// defaults. The owner boundary holds in the builder AND the server.
import { useState, useEffect, useCallback, useMemo } from 'react'
import { View, ScrollView, ActivityIndicator, Alert } from 'react-native'
import { Text } from '../../../../components/ui/Text'
import { Ionicons } from '@expo/vector-icons'
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { useAuth } from '../../../../lib/auth-context'
import { sdk } from '../../../../lib/sdk'
import { buildStaffAssignmentsPatch } from '../../../../lib/staff-edit'
import { Button, Notice, SectionTitle } from '../../../../components/ui'
import ChoiceChips from '../../../../components/ChoiceChips'
import BackHeaderLeft from '../../../../components/BackHeaderLeft'
import { colors } from '../../../../lib/colors'

const ROLES = [
  { key: 'owner', label: 'Owner' },
  { key: 'manager', label: 'Manager' },
  { key: 'head_coach', label: 'Head Coach' },
  { key: 'staff', label: 'Staff' },
  { key: 'reception', label: 'Reception' },
]

export default function StaffRoles() {
  const params = useLocalSearchParams()
  const id = Array.isArray(params.id) ? params.id[0] : params.id
  const { profile, locations } = useAuth()
  const router = useRouter()

  const isMaster = !!profile?.isMaster
  const ownedLocationIds = Object.entries(profile?.rolesByLocation || {})
    .filter(([, r]) => r === 'owner')
    .map(([loc]) => loc)
  const canEdit = isMaster || ownedLocationIds.length > 0

  const [editable, setEditable] = useState([])   // full assignment objects the caller owns
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)
  const [roleEdits, setRoleEdits] = useState({})  // location_id → new role (only changed ones)
  const [removed, setRemoved] = useState({})       // location_id → true (staged removals)
  const [added, setAdded] = useState([])           // [{ location_id, name, role }]

  const load = useCallback(async () => {
    setError(null)
    const res = await sdk.staff.get(id)
    if (!res.success) { setError(res.error || 'Failed to load'); return }
    const all = res.data?.profile_locations || []
    // Master can edit all assignments; owner can only edit their owned locations.
    const owned = new Set(ownedLocationIds)
    const edits = isMaster ? all : all.filter(pl => owned.has(pl.location_id))
    setEditable(edits)
    setRoleEdits({})
    setRemoved({})
    setAdded([])
  }, [id, isMaster, ownedLocationIds.join(',')])  // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!canEdit) { setLoading(false); return }
    setLoading(true)
    load().finally(() => setLoading(false))
  }, [canEdit, load])

  // Studios the caller can ADD this member to: locations the caller can
  // assign at (master: all; owner: owned), minus ones already assigned or
  // already staged for add. Names come from useAuth().locations.
  const addableLocations = useMemo(() => {
    const assigned = new Set([
      ...editable.map(a => a.location_id),
      ...added.map(a => a.location_id),
    ])
    return (locations || [])
      .filter(l => isMaster || ownedLocationIds.includes(l.id))
      .filter(l => !assigned.has(l.id))
  }, [locations, editable, added, isMaster, ownedLocationIds.join(',')])  // eslint-disable-line react-hooks/exhaustive-deps

  function addStudio(loc) {
    setAdded(prev => [...prev, { location_id: loc.id, name: loc.name, role: 'staff' }])
  }
  function cancelAdd(locId) {
    setAdded(prev => prev.filter(a => a.location_id !== locId))
  }
  function setAddedRole(locId, role) {
    setAdded(prev => prev.map(a => (a.location_id === locId ? { ...a, role } : a)))
  }

  const removedIds = Object.keys(removed).filter(k => removed[k])
  const dirty = Object.keys(roleEdits).length > 0 || removedIds.length > 0 || added.length > 0

  async function doSave() {
    setSaving(true)
    setError(null)
    const assignments = buildStaffAssignmentsPatch({
      isMaster,
      ownedLocationIds,
      currentAssignments: editable,
      roleEdits,
      removedLocationIds: removedIds,
      addedAssignments: added.map(a => ({ location_id: a.location_id, role: a.role })),
    })
    const res = await sdk.staff.update(id, { assignments })
    setSaving(false)
    if (!res.success) {
      const msg = res.error || 'Save failed'
      setError(res.unifi_failed
        ? `${msg} (Saved, but door access did not update. Retry from the web admin.)`
        : msg)
      return
    }
    router.back()
  }

  function save() {
    if (removedIds.length > 0) {
      const names = editable
        .filter(a => removed[a.location_id])
        .map(a => a.locations?.name || a.location_id)
      Alert.alert(
        'Remove from studio?',
        `This removes the member from ${names.join(', ')} and revokes their door access there. This can't be undone from here.`,
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Remove', style: 'destructive', onPress: doSave },
        ]
      )
      return
    }
    doSave()
  }

  return (
    <View className="flex-1 bg-un1t-bg">
      <Stack.Screen
        options={{
          title: 'Studios & roles',
          headerLeft: () => (
            <BackHeaderLeft label="Back" fallbackHref={`/staff/${id}`} />
          ),
        }}
      />

      {!canEdit ? (
        <View className="items-center px-6 py-16">
          <Text className="text-base font-semibold text-un1t-text">Not available</Text>
          <Text className="mt-1 text-center text-[15px] text-un1t-subtle">
            Editing assignments requires owner or master access.
          </Text>
        </View>
      ) : loading ? (
        <View className="py-16 items-center">
          <ActivityIndicator color={colors.accent} />
        </View>
      ) : (
        <ScrollView contentContainerClassName="px-4 pb-10">
          {error && (
            <Notice tone="rose" className="mb-3">{error}</Notice>
          )}

          {editable.length === 0 && added.length === 0 ? (
            <View className="py-8 items-center px-6">
              <Text className="text-center text-[15px] text-un1t-subtle">
                No editable studio assignments yet.
              </Text>
            </View>
          ) : (
            <>
              {editable.map((pl) => {
                const locationName = pl.locations?.name || pl.location_id
                const isRemoved = !!removed[pl.location_id]
                const currentRole = roleEdits[pl.location_id] || pl.role
                return (
                  <View key={pl.location_id} className="mb-6">
                    <SectionTitle
                      className="mb-2"
                      right={isRemoved ? (
                        <Button
                          size="sm"
                          variant="secondary"
                          label="Undo"
                          accessibilityLabel={`Keep at ${locationName}`}
                          onPress={() => setRemoved(prev => ({ ...prev, [pl.location_id]: false }))}
                        />
                      ) : (
                        <Button
                          size="sm"
                          variant="quietDanger"
                          label="Remove"
                          accessibilityLabel={`Remove from ${locationName}`}
                          onPress={() => setRemoved(prev => ({ ...prev, [pl.location_id]: true }))}
                        />
                      )}
                    >
                      {locationName}
                    </SectionTitle>
                    {isRemoved ? (
                      <Notice tone="rose">Will be removed when you save. Their door access there ends too.</Notice>
                    ) : (
                      <ChoiceChips options={ROLES} value={currentRole} onChange={(role) => setRoleEdits(prev => ({ ...prev, [pl.location_id]: role }))} />
                    )}
                  </View>
                )
              })}

              {added.map((a) => (
                <View key={`add-${a.location_id}`} className="mb-6">
                  <SectionTitle
                    className="mb-2"
                    right={(
                      <Button
                        size="sm"
                        variant="secondary"
                        label="Cancel"
                        accessibilityLabel={`Cancel adding ${a.name}`}
                        onPress={() => cancelAdd(a.location_id)}
                      />
                    )}
                  >
                    {a.name} <Text className="text-[15px] font-medium text-un1t-accent">New</Text>
                  </SectionTitle>
                  <ChoiceChips options={ROLES} value={a.role} onChange={(role) => setAddedRole(a.location_id, role)} />
                </View>
              ))}
            </>
          )}

          {addableLocations.length > 0 && (
            <View className="mb-6">
              <SectionTitle className="mb-2">Add to another studio</SectionTitle>
              <View className="flex-row flex-wrap gap-2">
                {addableLocations.map(loc => (
                  <Button
                    key={loc.id}
                    variant="secondary"
                    label={loc.name}
                    accessibilityLabel={`Add to ${loc.name}`}
                    icon={<Ionicons name="add" size={18} color={colors.accent} />}
                    onPress={() => addStudio(loc)}
                  />
                ))}
              </View>
            </View>
          )}

          {!isMaster && (
            <Text className="mb-4 text-[13px] text-un1t-subtle">
              Other studios are managed by their owners.
            </Text>
          )}

          <View className="mt-4">
            <Button
              label={saving ? 'Saving…' : 'Save changes'}
              onPress={save}
              disabled={saving || !dirty}
              loading={saving}
            />
          </View>
        </ScrollView>
      )}
    </View>
  )
}

// TV-MOBILE.C — mobile template editor (create / edit).
//
// Name + base image + draggable text zones (TvTemplateCanvas) + a
// per-zone property panel. Saves through /api/admin/tv-templates*
// (mobile/lib/tv-api.js, MEMBERWRITESWEEP.1f). C118: a base image is
// uploaded at the TEMPLATE's own studio (mobile/lib/tv-template-studio.js),
// not the active one. The web
// editor's drag/resize canvas, mirrored to RN with PanResponder; styling
// uses a curated colour palette + chip pickers in place of the desktop
// colour input. Authoring stays available on web too.

import { useState, useCallback } from 'react'
import {
  View, ScrollView, Pressable, ActivityIndicator, Alert,
} from 'react-native'
import { Text, TextInput } from '../../../components/ui/Text'
import Button from '../../../components/ui/Button'
import Notice from '../../../components/ui/Notice'
import SectionTitle from '../../../components/ui/SectionTitle'
import { useLocalSearchParams, useFocusEffect, useRouter } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import * as ImagePicker from 'expo-image-picker'
import { useAuth } from '../../../lib/auth-context'
import { canMobile } from '../../../lib/permissions'
import {
  getTvTemplate, saveTvTemplate, deleteTvTemplate, uploadTvImage, tvImageUrl,
} from '../../../lib/tv-api'
import { templateStudioId, newZone, ZONE_COLORS, DEFAULT_ZONE_COLOR } from '../../../lib/tv-template-studio'
import { choiceClasses, choiceTextClasses } from '../../../lib/ui-styles'
import { colors } from '../../../lib/colors'
import TvTemplateCanvas from '../../../components/TvTemplateCanvas'

const WEIGHTS = [
  { value: 400, label: 'Regular' }, { value: 600, label: 'Semi' },
  { value: 700, label: 'Bold' }, { value: 800, label: 'Extra' }, { value: 900, label: 'Black' },
]
const ALIGNS = [
  { value: 'left', label: 'Left' }, { value: 'center', label: 'Centre' }, { value: 'right', label: 'Right' },
]
const VALIGNS = [
  { value: 'top', label: 'Top' }, { value: 'middle', label: 'Middle' }, { value: 'bottom', label: 'Bottom' },
]
const FIELD_LABEL = 'text-[15px] font-medium text-un1t-text mb-1.5'
const FIELD = 'min-h-[46px] rounded-[10px] border border-un1t-border bg-white px-3 py-2 text-base text-un1t-text'

export default function TemplateEditScreen() {
  const params = useLocalSearchParams()
  const id = Array.isArray(params.id) ? params.id[0] : params.id
  const isNew = !id
  const router = useRouter()
  const { profile, activeLocation } = useAuth()
  const allowed = canMobile(profile, 'tv_displays', activeLocation)

  const [loaded, setLoaded] = useState(isNew)
  // C118 — the studio this template lives at (loaded), and the studio a NEW
  // template was started at; uploads and the create go there.
  const [templateLocationId, setTemplateLocationId] = useState(null)
  const [openedAtLocationId] = useState(activeLocation?.id || null)
  const studioId = templateStudioId({ isNew, templateLocationId, openedAtLocationId, activeLocationId: activeLocation?.id })
  const [name, setName] = useState('')
  const [basePath, setBasePath] = useState(null)
  const [zones, setZones] = useState([])
  const [selectedId, setSelectedId] = useState(null)
  const [uploading, setUploading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const load = useCallback(async () => {
    if (isNew) { setLoaded(true); return }
    const r = await getTvTemplate(id)
    if (!r.success) { setError(r.error || 'Could not load template'); setLoaded(true); return }
    setName(r.data.name || '')
    setTemplateLocationId(r.data.location_id || null)
    setBasePath(r.data.base_image_path || null)
    setZones(Array.isArray(r.data.zones) ? r.data.zones : [])
    setLoaded(true)
  }, [id, isNew])

  useFocusEffect(useCallback(() => { if (allowed && !loaded) load() }, [allowed, loaded, load]))

  const selected = zones.find((z) => z.id === selectedId) || null

  function patchZone(zoneId, patch) {
    setZones((zs) => zs.map((z) => (z.id === zoneId ? { ...z, ...patch } : z)))
  }
  function addZone() {
    const z = newZone()
    setZones((zs) => [...zs, z])
    setSelectedId(z.id)
  }
  function removeZone(zoneId) {
    setZones((zs) => zs.filter((z) => z.id !== zoneId))
    setSelectedId(null)
  }

  async function pickBaseImage() {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync()
    if (!perm.granted) { Alert.alert('Permission needed', 'Allow photo access to set a base image.'); return }
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ImagePicker.MediaTypeOptions.Images, quality: 0.9 })
    if (r.canceled) return
    const a = r.assets?.[0]
    if (!a) return
    if (!studioId) { setError('The template is still loading. Try again in a moment.'); return }
    setUploading(true)
    setError(null)
    const up = await uploadTvImage(
      { uri: a.uri, name: a.fileName || 'template.jpg', mimeType: a.mimeType || 'image/jpeg' },
      studioId,
      'template',
    )
    setUploading(false)
    if (!up.success) { setError(up.error || 'Upload failed'); return }
    setBasePath(up.path)
  }

  async function save() {
    if (busy) return
    setBusy(true)
    setError(null)
    const r = await saveTvTemplate({
      id: isNew ? undefined : id,
      locationId: studioId,
      name,
      base_image_path: basePath,
      zones,
      createdBy: profile?.id,
    })
    setBusy(false)
    if (!r.success) { setError(r.error || 'Could not save'); return }
    router.back()
  }

  function confirmDelete() {
    Alert.alert('Delete template', `Delete "${name || 'this template'}"? Any TV showing it falls back to idle.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: async () => {
        const r = await deleteTvTemplate(id)
        if (!r.success) { Alert.alert('Couldn’t delete', r.error || 'Unknown error'); return }
        router.back()
      } },
    ])
  }

  if (!allowed) {
    return (
      <View className="flex-1 bg-un1t-bg items-center justify-center p-6">
        <Text className="text-base text-un1t-subtle text-center">TV displays aren&apos;t enabled for your role here.</Text>
      </View>
    )
  }
  if (!loaded) {
    return <View className="flex-1 bg-un1t-bg items-center justify-center"><ActivityIndicator color={colors.accent} accessibilityLabel="Loading" /></View>
  }

  return (
    <ScrollView className="flex-1 bg-un1t-bg" contentContainerClassName="px-4 pb-12" keyboardShouldPersistTaps="handled">
      <Text className={FIELD_LABEL}>Template name</Text>
      <TextInput
        value={name}
        onChangeText={setName}
        accessibilityLabel="Template name"
        placeholder="e.g. Class winner"
        placeholderTextColor={colors.subtle}
        className={`${FIELD} mb-4`}
      />

      {/* Canvas */}
      <TvTemplateCanvas
        imageUri={tvImageUrl(basePath)}
        zones={zones}
        selectedId={selectedId}
        onSelect={setSelectedId}
        onZoneChange={patchZone}
        editable
      />

      <View className="flex-row flex-wrap gap-2 mt-3">
        <Button variant="secondary" label={basePath ? 'Change base image' : 'Set base image'} onPress={pickBaseImage} loading={uploading} className="grow"
          icon={<Ionicons name="image-outline" size={18} color={colors.text} />} />
        <Button variant="secondary" label="Zone" accessibilityLabel="Add a text zone" onPress={addZone}
          icon={<Ionicons name="add" size={18} color={colors.text} />} />
      </View>
      <Text className="text-[13px] text-un1t-subtle mt-2">Drag a zone to move it. Drag its corner to resize it. Tap a zone to edit its text and style.</Text>

      {/* Selected-zone editor */}
      {selected ? (
        <ZoneEditor zone={selected} onChange={(patch) => patchZone(selected.id, patch)} onRemove={() => removeZone(selected.id)} />
      ) : zones.length > 0 ? (
        <Text className="text-[15px] text-un1t-subtle mt-4">Tap a zone on the preview to edit it.</Text>
      ) : null}

      {/* Save / delete */}
      {!!error && <Notice tone="rose" className="mt-6">{error}</Notice>}
      <Button size="lg" label={isNew ? 'Create template' : 'Save changes'} onPress={save} loading={busy} className={error ? 'mt-3' : 'mt-6'} />
      {!isNew && (
        <Button variant="quietDanger" label="Delete template" onPress={confirmDelete} className="mt-3" />
      )}
    </ScrollView>
  )
}

function Chip({ active, onPress, accessibilityLabel, children }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={active === undefined ? undefined : { selected: active }}
      className={choiceClasses({ active })}
    >
      <Text className={choiceTextClasses({ active })}>{children}</Text>
    </Pressable>
  )
}

function ZoneEditor({ zone, onChange, onRemove }) {
  const size = zone.fontSize ?? 8
  return (
    <View className="mt-6 gap-4 border-t border-un1t-border pt-3">
      <View className="flex-row items-center justify-between">
        <SectionTitle className="">Zone</SectionTitle>
        <Pressable onPress={onRemove} accessibilityRole="button" accessibilityLabel="Remove this zone" className="h-11 w-11 items-center justify-center rounded-[10px] active:bg-un1t-control">
          <Ionicons name="trash-outline" size={20} color={colors.danger} />
        </Pressable>
      </View>

      <View>
        <Text className={FIELD_LABEL}>Zone label (admin only)</Text>
        <TextInput value={zone.label} onChangeText={(t) => onChange({ label: t })} accessibilityLabel="Zone label" placeholder="Heading" placeholderTextColor={colors.subtle} className={FIELD} />
      </View>
      <View>
        <Text className={FIELD_LABEL}>Default text</Text>
        <TextInput value={zone.defaultText} onChangeText={(t) => onChange({ defaultText: t })} multiline accessibilityLabel="Default text" placeholder="Optional starting text" placeholderTextColor={colors.subtle} className={FIELD} textAlignVertical="top" />
      </View>

      <View>
        <Text className={FIELD_LABEL}>Size (% of height): {size}</Text>
        <View className="flex-row gap-2">
          <Chip accessibilityLabel="Smaller text" onPress={() => onChange({ fontSize: Math.max(2, (zone.fontSize ?? 8) - 1) })}>Smaller</Chip>
          <Chip accessibilityLabel="Larger text" onPress={() => onChange({ fontSize: Math.min(40, (zone.fontSize ?? 8) + 1) })}>Larger</Chip>
        </View>
      </View>

      <View>
        <Text className={FIELD_LABEL}>Weight</Text>
        <View className="flex-row gap-2 flex-wrap">
          {WEIGHTS.map((w) => <Chip key={w.value} active={(zone.fontWeight ?? 700) === w.value} onPress={() => onChange({ fontWeight: w.value })}>{w.label}</Chip>)}
        </View>
      </View>

      <View>
        <Text className={FIELD_LABEL}>Colour</Text>
        <View className="flex-row flex-wrap">
          {ZONE_COLORS.map((c) => {
            const on = (zone.color || DEFAULT_ZONE_COLOR) === c.value
            return (
              <Pressable
                key={c.value}
                onPress={() => onChange({ color: c.value })}
                accessibilityRole="button"
                accessibilityLabel={c.label}
                accessibilityState={{ selected: on }}
                className={`h-12 w-12 items-center justify-center rounded-full border-2 ${on ? 'border-un1t-accent' : 'border-un1t-bg'}`}
              >
                <View className="h-8 w-8 rounded-full border border-un1t-border" style={{ backgroundColor: c.value }} />
              </Pressable>
            )
          })}
        </View>
      </View>

      <View>
        <Text className={FIELD_LABEL}>Align</Text>
        <View className="flex-row gap-2 flex-wrap">
          {ALIGNS.map((a) => <Chip key={a.value} active={(zone.align || 'center') === a.value} onPress={() => onChange({ align: a.value })}>{a.label}</Chip>)}
        </View>
      </View>
      <View>
        <Text className={FIELD_LABEL}>Vertical</Text>
        <View className="flex-row gap-2 flex-wrap">
          {VALIGNS.map((v) => <Chip key={v.value} active={(zone.vAlign || 'middle') === v.value} onPress={() => onChange({ vAlign: v.value })}>{v.label}</Chip>)}
        </View>
      </View>

      <Pressable
        onPress={() => onChange({ uppercase: !zone.uppercase })}
        accessibilityRole="checkbox"
        accessibilityLabel="Capital letters"
        accessibilityState={{ checked: !!zone.uppercase }}
        className="min-h-[44px] flex-row items-center"
      >
        <Ionicons name={zone.uppercase ? 'checkbox' : 'square-outline'} size={24} color={zone.uppercase ? colors.accent : colors.subtle} />
        <Text className="text-base text-un1t-text ml-2">Capital letters</Text>
      </Pressable>
    </View>
  )
}

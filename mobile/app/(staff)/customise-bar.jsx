import { useState } from 'react'
import { View, ScrollView, Pressable, Alert } from 'react-native'
import { Text } from '../../components/ui/Text'
import Button from '../../components/ui/Button'
import { Stack, useRouter } from 'expo-router'
import { useAuth } from '../../lib/auth-context'
import { resolveLayoutForUser } from '../../lib/mobile-layout'
import { saveBarLayout } from '../../lib/layout-api'
import { MOBILE_NAV_FEATURES } from 'shared/mobile-nav'
import BackHeaderLeft from '../../components/BackHeaderLeft'

// The WhatsApp and Instagram inbox is called Messages in the bar and on More.
const LABEL = { ...Object.fromEntries(MOBILE_NAV_FEATURES.map(f => [f.key, f.label])), whatsapp: 'Messages' }

export default function CustomiseBar() {
  const { profile, activeLocation, refresh } = useAuth()
  const router = useRouter()
  const { bar, allowed } = resolveLayoutForUser(profile, activeLocation)
  const [slots, setSlots] = useState([bar[0] || '', bar[1] || '', bar[2] || ''])
  const [saving, setSaving] = useState(false)

  function setSlot(i, key) {
    setSlots(prev => {
      const next = [...prev]
      next[i] = key
      for (let j = 0; j < next.length; j++) if (j !== i && next[j] === key) next[j] = ''
      return next
    })
  }

  async function save() {
    setSaving(true)
    const cleanBar = slots.filter(Boolean).filter((k, i, a) => a.indexOf(k) === i)
    const r = await saveBarLayout(activeLocation?.id, cleanBar)
    setSaving(false)
    if (r.success) { await refresh(); router.back() }
    else Alert.alert('Couldn’t save', r.error || 'Unknown error')
  }

  return (
    <View className="flex-1 bg-un1t-bg">
      <Stack.Screen options={{ title: 'Customise bar', headerLeft: () => <BackHeaderLeft label="App settings" fallbackHref="/settings/app" /> }} />
      <ScrollView contentContainerClassName="px-4 pb-4">
        <Text className="text-[15px] text-un1t-subtle mb-5">
          Choose up to 3 features for your bottom bar, in order. Home, Dashboard and More always stay.
          {allowed.length === 0 ? '\n\nNothing to arrange here yet.' : ''}
        </Text>
        {[0, 1, 2].map(i => (
          <View key={i} className="mb-6">
            <Text className="mb-2 text-section font-semibold text-un1t-text" accessibilityRole="header">Slot {i + 1}</Text>
            <View className="flex-row flex-wrap gap-2">
              <SlotChip label="Empty" slot={i + 1} active={!slots[i]} onPress={() => setSlot(i, '')} />
              {allowed.map(key => (
                <SlotChip key={key} slot={i + 1} label={LABEL[key] || key} active={slots[i] === key} onPress={() => setSlot(i, key)} />
              ))}
            </View>
          </View>
        ))}
      </ScrollView>
      <View className="p-4 border-t border-un1t-border">
        <Button label="Save layout" size="lg" onPress={save} loading={saving} disabled={allowed.length === 0} />
      </View>
    </View>
  )
}

function SlotChip({ label, slot, active, onPress }) {
  return (
    <Pressable onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Slot ${slot}: ${label}`}
      accessibilityState={{ selected: active }}
      className={`min-h-[44px] justify-center rounded-[10px] border px-4 py-2 ${active ? 'border-un1t-accent bg-un1t-selected' : 'border-un1t-border bg-white active:bg-un1t-surface'}`}>
      <Text className={`text-[15px] ${active ? 'font-semibold text-un1t-accent-hover' : 'font-medium text-un1t-text'}`}>{label}</Text>
    </Pressable>
  )
}

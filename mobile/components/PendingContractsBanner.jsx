// Pinned apricot banner shown at the top of the tabs while the
// signed-in user has unsigned contracts. Mirrors the web
// PendingContractsAlert (banner half — there's no modal on
// mobile because the staff app launch is the implicit "open"
// moment; if there's a contract waiting, the banner is the
// first thing they see).
//
// ONBOARD.6 — a new person with setup still to do sees that here instead: the
// contract is one of its steps. Somebody an owner asked for one step sees that
// step, and opens it from here (ONEASK.1).
//
// Returns null when there's nothing pending OR when the user is
// already on a /contracts route — the latter avoids shouting
// at someone who's mid-sign.

import { View, Pressable } from 'react-native'
import { Text } from './ui/Text'
import { useReportBanner } from './TopInset'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Ionicons } from '@expo/vector-icons'
import { useState, useEffect, useCallback } from 'react'
import { useRouter, usePathname, useFocusEffect } from 'expo-router'
import { useAuth } from '../lib/auth-context'
import { useSetup } from '../lib/setup-context'
import { SETUP_HOME, reminderStep, stepPath } from '../lib/setup'
import { listPendingContracts } from '../lib/contracts-api'
import { colors } from '../lib/colors'

export default function PendingContractsBanner() {
  const router = useRouter()
  const pathname = usePathname()
  const { profile, impersonatingFrom } = useAuth()
  const insets = useSafeAreaInsets()
  const { setup } = useSetup()
  const step = reminderStep(setup)
  const asked = !!setup?.hereBefore
  const [pending, setPending] = useState([])

  const refresh = useCallback(async () => {
    if (!profile) {
      setPending([])
      return
    }
    const res = await listPendingContracts()
    setPending(res?.success ? (res.data || []) : [])
  }, [profile])

  // Refresh on every focus — visiting any tab re-checks. Cheap
  // round-trip; the API only counts/lists this user's pending
  // contracts.
  useFocusEffect(useCallback(() => {
    refresh()
  }, [refresh]))

  useEffect(() => {
    refresh()
  }, [refresh])

  // Hide on the contracts subtree itself — the user is already
  // there; the banner would just be visual noise.
  const showing = Boolean(profile) && (!!step || pending.length > 0) && !pathname?.startsWith('/contracts')
  useReportBanner('contracts', showing)
  if (!showing) return null

  const top = pending[0]
  const count = pending.length
  const say = step
    ? asked ? { title: step.label, detail: step.words, button: 'Open', path: stepPath(step, setup), label: `${step.label}. ${step.words}` }
    : { title: 'Finish your setup', detail: `${step.label}: ${step.words}`, button: 'Open', path: SETUP_HOME, label: `Finish your setup. ${step.label}: ${step.words}` }
    : {
      title: count === 1 ? 'You have a contract awaiting your signature' : `${count} contracts awaiting your signature`,
      detail: top.template_name,
      button: 'Sign',
      path: `/contracts/${top.id}`,
      label: count === 1 ? 'Sign the contract awaiting your signature' : `Sign ${count} contracts awaiting your signature`,
    }

  return (
    // Under the "Viewing as" banner, that one has left the space already.
    <View
      className={`bg-tone-apricot ${impersonatingFrom ? 'border-t border-un1t-border' : ''}`}
      style={{ paddingTop: impersonatingFrom ? 0 : insets.top }}
    >
      <Pressable
        onPress={() => router.push(say.path)}
        accessibilityRole="button"
        accessibilityLabel={say.label}
        className="min-h-[56px] flex-row items-center gap-3 px-4 py-2 active:opacity-70"
      >
        <Ionicons name="document-text-outline" size={20} color={colors.tone.apricot.ink} />
        <View className="flex-1">
          <Text className="text-[15px] font-semibold text-tone-apricot-ink" numberOfLines={2}>
            {say.title}
          </Text>
          <Text className="text-[13px] text-tone-apricot-ink" numberOfLines={1}>
            {say.detail}
          </Text>
        </View>
        {/* Drawn as a button; the whole banner is the target. */}
        <View className="min-h-[44px] justify-center rounded-[10px] bg-white px-3">
          <Text className="text-[15px] font-semibold text-un1t-text">{say.button}</Text>
        </View>
      </Pressable>
    </View>
  )
}

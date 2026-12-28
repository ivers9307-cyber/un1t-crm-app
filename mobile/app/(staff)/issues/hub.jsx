// REPORTS-HUB.1 — the Reports landing screen on mobile.
//
// One "Reports" tile in More opens this. It nests the two issue
// surfaces and routes by access level (Richard's design):
//   • submit + own-history only (all staff)  → straight to My reports
//   • + triage (owner/master)                → a chooser with both cards
// Submitting folds in — the standalone Report tile is gone; My reports
// keeps its + FAB. A single-surface user never sees the chooser (the
// Redirect is instant).

import { useState, useCallback } from 'react'
import { View, ScrollView } from 'react-native'
import { Text } from '../../../components/ui/Text'
import { useRouter, Redirect, useFocusEffect } from 'expo-router'
import { useAuth } from '../../../lib/auth-context'
import { resolveLayoutForUser } from '../../../lib/mobile-layout'
import { canMobile } from '../../../lib/permissions'
import { reportsLanding } from '../../../lib/reports'
import { listInboxIssues } from '../../../lib/issues-api'
import ChoiceCard from '../../../components/ChoiceCard'

export default function ReportsHub() {
  const router = useRouter()
  const { profile, activeLocation } = useAuth()

  const canTriage = canMobile(profile, 'issue_triage', activeLocation)
  const { more } = resolveLayoutForUser(profile, activeLocation)
  const canSubmit = new Set(more).has('issues')
  const landing = reportsLanding({ canSubmit, canTriage })

  // Open-inbox count for the badge on the Issue inbox card (handlers only).
  const [openCount, setOpenCount] = useState(0)
  useFocusEffect(useCallback(() => {
    if (!canTriage) return
    let alive = true
    listInboxIssues().then((res) => {
      if (alive && res.success !== false && Array.isArray(res.data)) setOpenCount(res.data.length)
    }).catch(() => {})
    return () => { alive = false }
  }, [canTriage]))

  if (!profile) return null

  // Single-surface users skip the chooser entirely — they never see it.
  if (landing === 'inbox') return <Redirect href="/issues/inbox" />
  if (landing === 'myreports') return <Redirect href="/issues" />

  // Both surfaces → let them choose what to view.
  return (
    <ScrollView className="flex-1 bg-un1t-bg" contentContainerClassName="px-4 pb-8">
      <Text className="text-[15px] text-un1t-subtle mb-4">What would you like to view?</Text>
      <View className="gap-3">
        <ChoiceCard
          icon="document-text-outline"
          title="My reports"
          subtitle="Report a problem and track your own submissions"
          onPress={() => router.push('/issues')}
        />
        <ChoiceCard
          icon="construct-outline"
          title="Issue inbox"
          subtitle="Triage issues reported at this studio"
          badge={openCount > 0 ? `${openCount} open` : null}
          onPress={() => router.push('/issues/inbox')}
        />
      </View>
    </ScrollView>
  )
}

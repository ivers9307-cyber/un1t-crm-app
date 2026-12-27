// REPORT-ISSUE.1 — drill-in for an issue the user submitted.
// Shows description, status, photos (signed URLs), and the
// resolution notes if the issue has been resolved. Read-only in
// PR 1 — there are no submitter-side actions until we wire close-
// the-loop ack in PR 2.

import { useState, useEffect, useCallback } from 'react'
import { View, ScrollView, ActivityIndicator, Image } from 'react-native'
import { Text } from '../../../components/ui/Text'
import Button from '../../../components/ui/Button'
import Notice from '../../../components/ui/Notice'
import SectionTitle from '../../../components/ui/SectionTitle'
import Tag from '../../../components/ui/Tag'
import { useLocalSearchParams, useFocusEffect } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import {
  getMyIssue, getIssueAttachmentUrl,
  ISSUE_STATUS_LABELS, ISSUE_STATUS_TONE,
} from '../../../lib/issues-api'
import { colors } from '../../../lib/colors'

function PhotoCard({ issueId, attachment }) {
  const [url, setUrl] = useState(null)
  const [error, setError] = useState(false)

  useEffect(() => {
    let alive = true
    getIssueAttachmentUrl(issueId, attachment.id).then((r) => {
      if (!alive) return
      if (r.success === false || !r.data?.url) {
        setError(true)
        return
      }
      setUrl(r.data.url)
    })
    return () => { alive = false }
  }, [issueId, attachment.id])

  if (error) {
    return (
      <View className="bg-un1t-surface rounded-xl p-3 items-center justify-center" style={{ height: 200 }}>
        <Ionicons name="warning-outline" size={24} color={colors.tone.apricot.ink} />
        <Text className="text-[15px] text-tone-apricot-ink mt-1">Could not load photo</Text>
      </View>
    )
  }
  if (!url) {
    return (
      <View className="bg-un1t-surface rounded-xl items-center justify-center" style={{ height: 200 }}>
        <ActivityIndicator color={colors.accent} accessibilityLabel="Loading" />
      </View>
    )
  }
  return (
    <Image
      source={{ uri: url }}
      resizeMode="cover"
      style={{ width: '100%', height: 240, borderRadius: 12 }}
      accessibilityLabel="Photo of the problem"
    />
  )
}

function fmtDateTime(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  return d.toLocaleString(undefined, {
    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
  })
}

export default function IssueDetailScreen() {
  const { id } = useLocalSearchParams()
  const [issue, setIssue] = useState(null)
  const [error, setError] = useState(null)

  const load = useCallback(async () => {
    const r = await getMyIssue(id)
    if (r.success === false) {
      setError(r.error || 'Could not load report')
      setIssue(null)
      return
    }
    setError(null)
    setIssue(r.data)
  }, [id])

  useFocusEffect(useCallback(() => {
    let alive = true
    load().catch(() => {})
    return () => { alive = false; void alive }
  }, [load]))

  if (error) {
    return (
      <View className="flex-1 bg-un1t-bg items-center justify-center p-6">
        <Ionicons name="alert-circle-outline" size={42} color={colors.danger} />
        <Text className="text-base font-semibold text-un1t-text mt-3 mb-1">Could not load</Text>
        <Text className="text-[15px] text-un1t-subtle text-center mb-4">{error}</Text>
        <Button variant="secondary" label="Try again" onPress={load} />
      </View>
    )
  }
  if (!issue) {
    return (
      <View className="flex-1 bg-un1t-bg items-center justify-center">
        <ActivityIndicator color={colors.accent} accessibilityLabel="Loading" />
      </View>
    )
  }

  const attachments = Array.isArray(issue.issue_attachments) ? issue.issue_attachments : []
  const isResolved = issue.status === 'resolved' || issue.status === 'closed'

  return (
    <ScrollView className="flex-1 bg-un1t-bg" contentContainerClassName="px-4 pb-12">
      {/* Header */}
      <View className="mb-4">
        <View className="flex-row flex-wrap items-center gap-2 mb-2">
          <Tag tone={ISSUE_STATUS_TONE[issue.status] || ISSUE_STATUS_TONE.open}>{ISSUE_STATUS_LABELS[issue.status] || issue.status}</Tag>
          {issue.locations?.name && (
            <View className="flex-row items-center">
              <Ionicons name="location-outline" size={16} color={colors.subtle} />
              <Text className="text-[13px] text-un1t-subtle ml-1">{issue.locations.name}</Text>
            </View>
          )}
        </View>
        <Text className="text-[15px] text-un1t-subtle">
          Submitted {fmtDateTime(issue.created_at)}
        </Text>
      </View>

      {/* Description */}
      <View className="bg-un1t-surface rounded-2xl p-4 mb-4">
        <SectionTitle className="mb-1">The report</SectionTitle>
        <Text className="text-base text-un1t-text">{issue.description}</Text>
      </View>

      {/* Photos */}
      {attachments.length > 0 && (
        <View className="mb-4">
          <SectionTitle className="mb-2">Photos</SectionTitle>
          <View className="gap-3">
            {attachments
              .sort((a, b) => (a.position || 0) - (b.position || 0))
              .map((a) => (
                <PhotoCard key={a.id} issueId={issue.id} attachment={a} />
              ))}
          </View>
        </View>
      )}

      {/* Resolution */}
      {isResolved && (
        <Notice tone="mint" className="mb-4" title={`Resolved ${issue.resolved_at ? fmtDateTime(issue.resolved_at) : ''}`.trim()}>
          {issue.resolution_notes || 'No notes added.'}
        </Notice>
      )}

      {/* Pending state — set expectation */}
      {!isResolved && (
        <Notice tone="apricot">
          The owners at this studio have been notified. You&apos;ll get an update here when they mark it resolved.
        </Notice>
      )}
    </ScrollView>
  )
}

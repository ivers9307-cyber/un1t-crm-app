// MCPAGENT.4 — one brief (read-only): the same content, in the same order and
// with the same words as the web page (src/components/briefs/BriefView.jsx).
// What is shown is decided once, by briefSections (shared/brief-view.js); this
// screen only lays it out.
//
// Every string is a text node. The summary and each suggested approach are
// the agent's words: never markup, never a link. The grey panels mark those
// words; everything else is read from the CRM.
//
// A brief_ready push opens /briefs/<id>?location=<studio id> for the brief's
// own studio, which may not be the phone's active one. studioForBrief uses the
// route's studio when it is one of the person's own, and every call carries
// that studio's id; GET /api/briefs/[id] judges Contacts there and answers
// 404 for anything the person may not read.
import { useState, useEffect, useCallback } from 'react'
import { View, ScrollView, ActivityIndicator, RefreshControl, Share } from 'react-native'
import { Text } from '../../../components/ui/Text'
import Button from '../../../components/ui/Button'
import SectionTitle from '../../../components/ui/SectionTitle'
import Tag from '../../../components/ui/Tag'
import { useLocalSearchParams, Stack } from 'expo-router'
import {
  BRIEF_SUMMARY_LABEL, BRIEF_ADVICE_LABEL, BRIEF_PREPARED_BY, formatBriefDate, briefSections,
  BRIEF_SHARE_LABEL, BRIEF_SHARE_HINT, briefShareText,
} from 'shared/brief-view'
import { useAuth } from '../../../lib/auth-context'
import { canDashboard } from '../../../lib/permissions'
import { getBrief, studioForBrief } from '../../../lib/briefs-api'
import BackHeaderLeft from '../../../components/BackHeaderLeft'
import { colors } from '../../../lib/colors'

const NOT_AVAILABLE = 'This brief is not available.'
const text = (value) => (typeof value === 'string' ? value : '')

// The grey panel with a small label: only for the words the agent wrote.
function AgentWords({ label, children, size = 'text-[15px]' }) {
  return (
    <View className="rounded-2xl bg-tone-neutral px-4 py-3">
      <Text className="text-[13px] font-semibold text-un1t-subtle">{label}</Text>
      <Text className={`${size} text-un1t-text pt-0.5`}>{children}</Text>
    </View>
  )
}

function BriefItem({ item }) {
  const { tags, meta, advice } = item
  const alerts = Array.isArray(item.alerts) ? item.alerts : []
  return (
    <View className="border-t border-un1t-border py-3">
      <Text className="text-row font-semibold text-un1t-text">{item.title}</Text>
      {tags.length + alerts.length > 0 && (
        <View className="flex-row flex-wrap gap-1.5 mt-1.5">
          {tags.map((tag, index) => (
            <Tag key={`t${index}`}>{tag}</Tag>
          ))}
          {alerts.map((tag, index) => (
            <Tag key={`a${index}`} tone="apricot">{tag}</Tag>
          ))}
        </View>
      )}
      {meta.length > 0 && (
        <View className="mt-1">
          {meta.map((line, index) => (
            <Text key={index} className="text-[15px] text-un1t-subtle mt-0.5">{line}</Text>
          ))}
        </View>
      )}
      {advice ? (
        <View className="mt-3">
          <AgentWords label={BRIEF_ADVICE_LABEL}>{advice}</AgentWords>
        </View>
      ) : null}
    </View>
  )
}

// A row of numbers, each over its label.
function BriefStats({ stats, small = false }) {
  if (stats.length === 0) return null
  return (
    <View className="flex-row flex-wrap gap-2 mb-3">
      {stats.map((stat, index) => (
        <View key={index} className="flex-1 bg-un1t-surface rounded-2xl px-4 py-3" style={{ minWidth: 96 }}>
          <Text className={`${small ? 'text-section' : 'text-2xl'} font-semibold text-un1t-text`}>{stat.value}</Text>
          <Text className="text-[13px] text-un1t-subtle">{stat.label}</Text>
        </View>
      ))}
    </View>
  )
}

// A group's heading, then its numbers, its line when nobody is under it or
// its people, its lines, then its note.
function BriefGroup({ group }) {
  return (
    <View className="border-t border-un1t-border pt-3 mb-3" accessibilityLabel={group.title || undefined}>
      {group.title ? <Text className="text-row font-semibold text-un1t-text mb-2" accessibilityRole="header">{group.title}</Text> : null}
      <BriefStats stats={group.stats} small />
      {group.emptyLine ? <Text className="text-[15px] text-un1t-subtle">{group.emptyLine}</Text> : null}
      {group.items.map((item, index) => (
        <BriefItem key={item.id ?? index} item={item} />
      ))}
      {group.lines.map((line, index) => (
        <Text key={index} className="text-[15px] text-un1t-subtle mt-0.5">{line}</Text>
      ))}
      {group.note ? <Text className="text-[13px] text-un1t-subtle mt-1">{group.note}</Text> : null}
    </View>
  )
}

// SALESBRIEF.2 — a section: its heading and its line of explanation, its
// groups, then the one line naming the groups with nobody under them.
function BriefSection({ section }) {
  return (
    <View>
      {section.title ? (
        <View className="mt-4 mb-3">
          <SectionTitle className="">{section.title}</SectionTitle>
          {section.sub ? <Text className="text-[15px] text-un1t-subtle">{section.sub}</Text> : null}
        </View>
      ) : null}
      {section.groups.map((group) => (
        <BriefGroup key={group.id} group={group} />
      ))}
      {section.quietLine ? <Text className="text-[15px] text-un1t-subtle mb-3">{section.quietLine}</Text> : null}
    </View>
  )
}

// BRIEFSHARE.1 — hand a report brief to WhatsApp. The CRM cannot post into an
// ordinary WhatsApp group, so the person shares it: the phone's own share
// sheet opens with the text, they pick WhatsApp and the chat, and nothing is
// sent until they press send. The sheet, not a link: this screen opens no URL
// (tests/mobile-briefs-screen.test.js). `message` is briefShareText's answer,
// which exists only for a report brief (numbers, no customer names).
async function shareBrief(message) {
  try { await Share.share({ message }) } catch { /* the person closed the sheet, or the phone has none */ }
}

function BriefShare({ message }) {
  return (
    <View className="border-t border-un1t-border pt-4 mt-2">
      <Button variant="secondary" label={BRIEF_SHARE_LABEL} onPress={() => shareBrief(message)} />
      <Text className="text-[13px] text-un1t-subtle mt-2">{BRIEF_SHARE_HINT}</Text>
    </View>
  )
}

export default function BriefDetailScreen() {
  const { id, location } = useLocalSearchParams()
  const { profile, activeLocation, locations } = useAuth()

  // The studio this brief is read at: the route's, when it is the person's own.
  const locationId = studioForBrief({ paramLocationId: location, locations, activeLocation })
  const studio = (Array.isArray(locations) ? locations : []).find((one) => one?.id === locationId) || activeLocation
  const canView = canDashboard(profile, 'contacts', studio)

  const [brief, setBrief] = useState(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(null)

  const load = useCallback(async () => {
    try {
      const doc = await getBrief(id, { locationId })
      setError(null)
      setBrief(doc)
    } catch (err) {
      setError(err?.message || 'Failed to load')
    }
  }, [id, locationId])

  useEffect(() => {
    if (!canView) { setLoading(false); return }
    setLoading(true)
    load().finally(() => setLoading(false))
  }, [canView, load])
  async function onRefresh() { setRefreshing(true); await load(); setRefreshing(false) }

  // The header draws the one title: the brief's own once it is on screen.
  const title = (canView && !loading && !error && text(brief?.title)) || 'Brief'
  const header = <Stack.Screen options={{ title, headerLeft: () => <BackHeaderLeft label="Briefs" fallbackHref="/briefs" /> }} />

  if (!canView) {
    return (
      <View className="flex-1 bg-un1t-bg">
        {header}
        <View className="py-16 items-center px-6">
          <Text className="text-row font-semibold text-un1t-text mt-3">Not available</Text>
          <Text className="text-[15px] text-un1t-subtle text-center mt-1">Briefs aren’t enabled for you at {studio?.name || 'this studio'}.</Text>
        </View>
      </View>
    )
  }
  if (loading) {
    return (
      <View className="flex-1 bg-un1t-bg items-center justify-center">
        {header}
        <ActivityIndicator color={colors.accent} accessibilityLabel="Loading" />
      </View>
    )
  }
  if (error || !brief) {
    return (
      <ScrollView
        className="flex-1 bg-un1t-bg"
        contentContainerStyle={{ flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />}
      >
        {header}
        {error
          ? <Text className="text-[15px] text-tone-rose-ink text-center">{error}</Text>
          : <Text className="text-[15px] text-un1t-subtle text-center">{NOT_AVAILABLE}</Text>}
      </ScrollView>
    )
  }

  const { notice, summary, emptyBody, loose, stats, sections } = briefSections(brief)
  const studioName = text(brief.studio_name).trim()
  const agentName = text(brief.agent_name).trim()
  const dateLine = [formatBriefDate(brief.local_date, { year: true }), studioName].filter(Boolean).join(' · ')
  const shareText = briefShareText(brief)

  return (
    <>
      {header}
      <ScrollView
        className="flex-1 bg-un1t-bg"
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 32 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />}
      >
        <View className="mb-4">
          <Text className="text-[15px] text-un1t-subtle">{dateLine}</Text>
          {agentName ? <Text className="text-[13px] text-un1t-subtle mt-0.5">{`${BRIEF_PREPARED_BY} ${agentName}`}</Text> : null}
        </View>

        {emptyBody ? <Text className="text-row font-semibold text-un1t-text mb-3">{emptyBody}</Text> : null}
        <BriefStats stats={stats} />
        {notice ? (
          <View className="rounded-2xl border border-un1t-border px-4 py-3 mb-3">
            <Text className="text-[15px] text-un1t-subtle">{notice}</Text>
          </View>
        ) : null}
        {summary ? (
          <View className="mb-3">
            <AgentWords label={BRIEF_SUMMARY_LABEL} size="text-row">{summary}</AgentWords>
          </View>
        ) : null}
        {sections.map((section, index) => (
          <BriefSection key={section.id ?? `rest:${index}`} section={section} />
        ))}
        {loose.map((item, index) => (
          <BriefItem key={item.id ? `loose:${item.id}` : `loose:${index}`} item={item} />
        ))}
        {shareText ? <BriefShare message={shareText} /> : null}
      </ScrollView>
    </>
  )
}

// More tab: every surface that is not in the bottom bar, as rows in three
// groups, with Approvals, Notifications and Briefs above them (APPLOOK.2; it was a grid of
// tiles). The person and the studio sit in the dark green top; Face ID, the
// bar, widgets and signing out are on App settings (settings/app.jsx).
//
// Which rows appear is driven by the SAME gates as before: the resolved
// layout's `more` set (so a feature promoted into the bottom bar drops out
// of here automatically) + the master gate for View-as-user
// (tests/mobile-more-conditions.test.js). Which group a row sits in is
// lib/more-groups.js.

import { useState, useCallback } from 'react'
import { View, ScrollView, Pressable, Alert } from 'react-native'
import { Text } from '../../../components/ui/Text'
import ListRow from '../../../components/ui/ListRow'
import SectionTitle from '../../../components/ui/SectionTitle'
import Tag from '../../../components/ui/Tag'
import StaffTopBlock from '../../../components/StaffTopBlock'
import { Ionicons } from '@expo/vector-icons'
import { useRouter, useFocusEffect } from 'expo-router'
import { useAuth } from '../../../lib/auth-context'
import { resolveLayoutForUser } from '../../../lib/mobile-layout'
import { getOutstandingPolicyCount } from '../../../lib/policies-api'
import { canMobile, canDashboard } from '../../../lib/permissions'
import { groupMoreItems } from '../../../lib/more-groups'
import { getPendingApprovals } from '../../../lib/approvals-api'
import { approvalsBadgeCount } from '../../../lib/approvals'
import { listInboxIssues } from '../../../lib/issues-api'
import { unreadLabel } from '../../../lib/notifications-api'
import { useUnreadNotifications } from '../../../lib/use-unread-notifications'
import { listInvoices } from '../../../lib/invoices-api'
import { listPlans, knownToHaveNoPlans, notePlanList, planTileFor, shownPlanLabel } from '../../../lib/incentive-plans-api'
import { accountingLanding, ACCOUNTING_ROUTES } from '../../../lib/accounting'
import { useStudioPin } from '../../../lib/studio-pin'
import { useSetup } from '../../../lib/setup-context'
import { SETUP_HOME, stepsLeft } from '../../../lib/setup'
import { colors } from '../../../lib/colors'

function MoreRow({ icon, label, badge, onPress, first }) {
  return (
    <ListRow
      first={first}
      onPress={onPress}
      title={label}
      left={<Ionicons name={icon} size={22} color={colors.accent} />}
      right={
        <>
          {badge ? <Tag tone="apricot" className="self-center">{badge}</Tag> : null}
          <Ionicons name="chevron-forward" size={18} color={colors.subtle} />
        </>
      }
    />
  )
}

export default function More() {
  const router = useRouter()
  const {
    profile,
    locations,
    activeLocation,
    setActiveLocationId,
    impersonatingFrom,
    host,
  } = useAuth()
  // Master gate — when impersonating, the visible profile.role is the
  // target's, so also check impersonatingFrom (the underlying caller
  // is then implicitly a master).
  const canImpersonate = profile?.role === 'master' || profile?.isMaster || !!impersonatingFrom

  const { setup } = useSetup()
  const { paired, lock: studioLock } = useStudioPin()
  const { more } = resolveLayoutForUser(profile, activeLocation)
  const inMore = new Set(more)

  // POLICIES-VIEWS.1 — outstanding policies the user hasn't opened yet.
  // Re-fetched on each focus so opening a policy reflects here on the
  // back-bounce. Negative sentinel (network error) hides the badge.
  const [outstandingPolicies, setOutstandingPolicies] = useState(0)
  useFocusEffect(useCallback(() => {
    let alive = true
    getOutstandingPolicyCount().then((n) => { if (alive && n >= 0) setOutstandingPolicies(n) })
    return () => { alive = false }
  }, []))

  // MOBILE-APPROVALS — pending-approvals badge for the Approvals tile. Gated on
  // the `approvals` permission so non-managers never fetch. Counts only the four
  // mobile categories so the badge matches the inbox.
  const [outstandingApprovals, setOutstandingApprovals] = useState(0)
  useFocusEffect(useCallback(() => {
    if (!profile || !activeLocation?.id || !canMobile(profile, 'approvals', activeLocation)) return
    let alive = true
    getPendingApprovals({ locationId: activeLocation.id }).then((res) => {
      if (alive && res.success) setOutstandingApprovals(approvalsBadgeCount(res.data?.providers || []))
    })
    return () => { alive = false }
  }, [profile, activeLocation]))

  const unread = useUnreadNotifications()

  // REPORTS-HUB.1 — open-issue count for the Reports tile badge. Gated on
  // issue_triage so only handlers fetch (a staff member's Reports tile
  // never carries a triage count). Best-effort; network error hides it.
  const [outstandingIssues, setOutstandingIssues] = useState(0)
  useFocusEffect(useCallback(() => {
    if (!profile || !canMobile(profile, 'issue_triage', activeLocation)) return
    let alive = true
    listInboxIssues().then((res) => {
      if (alive && res.success !== false && Array.isArray(res.data)) setOutstandingIssues(res.data.length)
    }).catch(() => {})
    return () => { alive = false }
  }, [profile, activeLocation]))

  // ACCOUNTING-HUB.1 — awaiting-approval count for the Accounting tile
  // badge. Gated on invoices_inbox so only approvers fetch; 'submitted'
  // is the count waiting on them. Best-effort; network error hides it.
  const [outstandingInvoices, setOutstandingInvoices] = useState(0)
  useFocusEffect(useCallback(() => {
    if (!profile || !canMobile(profile, 'invoices_inbox', activeLocation)) return
    let alive = true
    listInvoices().then((res) => {
      if (alive && res.success !== false && Array.isArray(res.data)) {
        setOutstandingInvoices(res.data.filter((i) => i.status === 'submitted').length)
      }
    }).catch(() => {})
    return () => { alive = false }
  }, [profile, activeLocation]))

  // INCPLAN.3 — the plan tile shows only when the person has a plan to see (GET /api/incentive-plans
  // decides which). Best-effort: a failed read keeps what was shown. An empty list is remembered for
  // the app run (knownToHaveNoPlans), so a person with no plan is not read again on every focus.
  // The label is kept with the person it was read for (planTileFor), and shown only while that person
  // is signed in (shownPlanLabel): when the profile changes in place (View as user), the last
  // person's tile goes at once, before any read, and stays gone for someone known to have no plan.
  const [planTile, setPlanTile] = useState(null)
  const planLabel = shownPlanLabel(planTile, profile?.id)
  useFocusEffect(useCallback(() => {
    if (!profile?.id || knownToHaveNoPlans(profile.id)) { setPlanTile(null); return }
    const profileId = profile.id
    setPlanTile((tile) => (tile?.profileId === profileId ? tile : null))
    let alive = true
    listPlans().then((rows) => {
      notePlanList(profileId, rows)
      if (alive) setPlanTile(planTileFor(rows, profileId))
    }).catch(() => {})
    return () => { alive = false }
  }, [profile?.id]))

  function pickLocation() {
    if (!locations.length) return
    if (locations.length === 1) {
      Alert.alert('Locations', `You only have access to ${locations[0].name}.`)
      return
    }
    Alert.alert('Switch location', 'Which location?', [
      ...locations.map(l => ({
        text: l.name + (l.id === activeLocation?.id ? '  ✓' : ''),
        onPress: () => setActiveLocationId(l.id),
      })),
      { text: 'Cancel', style: 'cancel' },
    ])
  }

  if (!profile) {
    return (
      <View className="flex-1 bg-un1t-bg">
        <StaffTopBlock title="More" />
      </View>
    )
  }

  // The rows, built from the same per-user gates as the old sectioned list.
  const tiles = []
  if (inMore.has('schedule'))  tiles.push({ key: 'schedule', icon: 'calendar-outline', label: 'Schedule', onPress: () => router.push('/schedule') })
  if (inMore.has('whatsapp'))  tiles.push({ key: 'whatsapp', icon: 'chatbubble-outline', label: 'Messages', onPress: () => router.push('/whatsapp') })
  // INBOX-SPLIT.M1 — the studio email queue is its own surface now, so it
  // gets its own tile rather than hiding inside Messages. /email resolves to
  // the (tabs) screen; /email/[ticketId] is the thread stack.
  if (inMore.has('email'))     tiles.push({ key: 'email', icon: 'mail-outline', label: 'Email', onPress: () => router.push('/email') })
  if (inMore.has('studio'))    tiles.push({ key: 'studio', icon: 'business-outline', label: 'Studio', onPress: () => router.push('/studio') })
  if (inMore.has('tasks'))     tiles.push({ key: 'tasks', icon: 'checkbox-outline', label: 'Tasks', onPress: () => router.push('/tasks') })
  if (inMore.has('bookings'))  tiles.push({ key: 'bookings', icon: 'calendar-clear-outline', label: 'Bookings', onPress: () => router.push('/bookings') })
  if (inMore.has('pipeline'))  tiles.push({ key: 'pipeline', icon: 'trending-up-outline', label: 'Pipeline', onPress: () => router.push('/pipeline') })
  // W1 — searchable contact directory (read). Gated directly by canMobile
  // (contacts isn't a bar-eligible layout feature yet); defaults on for
  // every role, like the web contacts list.
  if (canMobile(profile, 'contacts', activeLocation)) tiles.push({ key: 'contacts', icon: 'people-circle-outline', label: 'Contacts', onPress: () => router.push('/contacts') })
  // NOTIFCENTRE.1 — the person's own notifications. Everybody has a list.
  tiles.push({ key: 'notifications', icon: 'notifications-outline', label: 'Notifications', badge: unreadLabel(unread), onPress: () => router.push('/notifications') })
  // MCPAGENT.4 — the stored briefs (read). The same gate as the Briefs
  // screen: Contacts, the web key the /api/briefs routes enforce.
  if (canDashboard(profile, 'contacts', activeLocation)) tiles.push({ key: 'briefs', icon: 'newspaper-outline', label: 'Briefs', onPress: () => router.push('/briefs') })
  // INCPLAN.3 — the staff incentive plan (read-only), when the person has one to see.
  if (planLabel) tiles.push({ key: 'plan', icon: 'ribbon-outline', label: planLabel, onPress: () => router.push('/plan') })
  // ACCOUNTING-HUB.1 — one "Accounting" tile for the money surfaces
  // (Expenses, own Invoices, Invoices approver inbox, SPEND.P3
  // company-card receipts, and the EVENTS-HUB.2 Orders revenue ledger).
  // The hub routes by access level: a single-surface user is sent
  // straight to their one surface; 2+ surfaces get a chooser. Replaces
  // the old Invoices / Expenses / Invoices inbox / Orders tiles. The
  // badge shows invoices awaiting approval (approvers only).
  const accLanding = accountingLanding({
    canExpenses: inMore.has('expenses'),
    canInvoices: inMore.has('invoices'),
    canInbox: canMobile(profile, 'invoices_inbox', activeLocation),
    // SPEND.P3 — include card_receipts so a card-only holder still gets
    // the Accounting tile (and is routed straight to /card-receipts).
    canCardReceipts: canMobile(profile, 'card_receipts', activeLocation),
    // EVENTS-HUB.2 — Orders (revenue ledger) lives under Accounting now
    // (it's money, not an event surface), so it folds into this hub.
    canOrders: canMobile(profile, 'orders', activeLocation),
    // INV-M.1 — bookkeeper queue (cross-platform `bookkeeper` key).
    canQueue: canMobile(profile, 'bookkeeper', activeLocation),
  })
  if (accLanding) {
    tiles.push({ key: 'accounting', icon: 'calculator-outline', label: 'Accounting', badge: outstandingInvoices > 0 ? String(outstandingInvoices) : null, onPress: () => router.push(ACCOUNTING_ROUTES[accLanding]) })
  }
  if (inMore.has('radar'))     tiles.push({ key: 'radar', icon: 'pulse-outline', label: 'Radar', onPress: () => router.push('/radar') })
  // PHONEMKT.1 — the web's Ads page and sent emails (read). The web keys, as
  // their routes enforce them.
  if (canDashboard(profile, 'dashboard_ads', activeLocation)) tiles.push({ key: 'ads', icon: 'megaphone-outline', label: 'Ads report', onPress: () => router.push('/ads') })
  if (canDashboard(profile, 'email', activeLocation)) tiles.push({ key: 'email-results', icon: 'stats-chart-outline', label: 'Email results', onPress: () => router.push('/email-results') })
  // REPORTS-HUB.1 — one "Reports" tile for the whole issue feature. The
  // hub routes by access level: a regular staffer lands straight on My
  // reports (submit + own history); a handler (issue_triage) gets a
  // chooser between My reports and the triage Issue inbox. Replaces the
  // old Report / My reports / Issue inbox trio of tiles.
  if (inMore.has('issues') || canMobile(profile, 'issue_triage', activeLocation)) {
    tiles.push({ key: 'reports', icon: 'document-text-outline', label: 'Reports', badge: outstandingIssues > 0 ? String(outstandingIssues) : null, onPress: () => router.push('/issues/hub') })
  }
  // A new person's setup, which is also where they change their photo.
  if (setup && !setup.hereBefore) tiles.push({ key: 'setup', icon: 'person-circle-outline', label: 'Your setup', badge: stepsLeft(setup) > 0 ? `${stepsLeft(setup)} left` : null, onPress: () => router.push(SETUP_HOME) })
  if (inMore.has('contracts')) tiles.push({ key: 'contracts', icon: 'document-text-outline', label: 'Contracts', onPress: () => router.push('/contracts') })
  if (inMore.has('policies'))  tiles.push({ key: 'policies', icon: 'book-outline', label: 'Policies', badge: outstandingPolicies > 0 ? String(outstandingPolicies) : null, onPress: () => router.push('/policies') })
  if (canMobile(profile, 'approvals', activeLocation)) tiles.push({ key: 'approvals', icon: 'checkmark-done-outline', label: 'Approvals', badge: outstandingApprovals > 0 ? String(outstandingApprovals) : null, onPress: () => router.push('/approvals') })
  if (canMobile(profile, 'hyrox', activeLocation)) tiles.push({ key: 'hyrox', icon: 'barbell-outline', label: 'Hyrox', onPress: () => router.push('/hyrox') })
  // Staff & access management (STAFF-C1 directory + C2c role/permission
  // editors). Gated by the `staff_management` mobile permission (STAFF-C3
  // parity inversion) — defaults to master/owner/manager so behaviour is
  // unchanged, but a master can now grant or revoke it per user. Edit
  // capability inside the screens stays owner/master; the GET routes
  // enforce scope server-side regardless.
  if (canMobile(profile, 'staff_management', activeLocation)) tiles.push({ key: 'staff', icon: 'people-outline', label: 'Staff', onPress: () => router.push('/staff') })
  // (Issue triage now lives inside the Reports hub above — the handler
  // reaches the inbox via the chooser, gated by issue_triage there.)
  // (Invoices approver inbox now lives inside the Accounting hub above —
  // the approver reaches it via the chooser, gated by invoices_inbox.)
  // EVENT-CHECKIN.E — one "Events" tile opens the unified mobile events
  // list (all kinds). Race rows open the race-day control board; non-race
  // rows open the event detail → check-in. Gated by the `races` permission
  // (kept as the internal key for the whole multi-kind events feature).
  // HOSTAPP.1 — also for someone who runs events themselves (a linked host).
  if (canMobile(profile, 'races', activeLocation) || host?.id) {
    tiles.push({ key: 'events', icon: 'calendar-outline', label: 'Events', onPress: () => router.push('/events') })
  }
  // W2 — CCF Autos car-import tracker (read-only). Off by default; master
  // or per-user opt-in, and only where car_processing is on at the location.
  if (canMobile(profile, 'car_processing', activeLocation)) tiles.push({ key: 'cars', icon: 'car-sport-outline', label: 'Cars', onPress: () => router.push('/cars') })
  // (Race control now lives inside the Events hub above — reached via the
  // chooser, gated by the `races` permission there.)
  // W1 — per-location feature toggles (master only; matches the web
  // canEditLocationFeatures gate). Flip which features this studio shows.
  if (profile?.isMaster || profile?.role === 'master') tiles.push({ key: 'features', icon: 'options-outline', label: 'Location features', onPress: () => router.push('/location-features') })
  // (Widgets and Customise bar are on App settings, behind their own gates.)
  if (canImpersonate)          tiles.push({ key: 'impersonate', icon: 'eye-outline', label: 'View as user', badge: impersonatingFrom ? 'On' : null, onPress: () => router.push('/impersonate') })

  const { top, groups } = groupMoreItems(tiles)

  return (
    <View className="flex-1 bg-un1t-bg">
      <StaffTopBlock
        title={profile.full_name || 'Account'}
        detail={locations.length > 1 ? (
          <Pressable
            onPress={pickLocation}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel={`${activeLocation?.name || 'No location'}. Switch location`}
            className="mt-1 flex-row items-center gap-1.5 self-start active:opacity-70"
          >
            <Ionicons name="location-outline" size={16} color={colors.menuText} />
            <Text className="shrink text-row text-un1t-menu-text">{activeLocation?.name || 'No location'}</Text>
            <Ionicons name="chevron-down" size={16} color={colors.menuText} />
          </Pressable>
        ) : (
          <View className="mt-1 flex-row items-center gap-1.5">
            <Ionicons name="location-outline" size={16} color={colors.menuText} />
            <Text className="flex-1 text-row text-un1t-menu-text">{activeLocation?.name || 'No location'}</Text>
          </View>
        )}
        right={
          <Pressable
            onPress={() => router.push('/settings/app')}
            accessibilityRole="button"
            accessibilityLabel="App settings"
            className="h-[46px] w-[46px] items-center justify-center rounded-full bg-un1t-menu-raised active:opacity-70"
          >
            <Ionicons name="options-outline" size={22} color={colors.bg} />
          </Pressable>
        }
      />
      <ScrollView className="flex-1" contentContainerClassName="px-4 pt-2 pb-8">
        {/* Used all day on a shared studio phone, so it comes first. */}
        {paired && (
          <ListRow
            first
            onPress={studioLock}
            left={<Ionicons name="keypad-outline" size={22} color={colors.accent} />}
            title="Return to PIN"
            detail="Hand off to the next staffer"
          />
        )}
        {top.map((t, i) => <MoreRow key={t.key} first={i === 0 && !paired} {...t} />)}
        {groups.map((g) => (
          <View key={g.title}>
            <SectionTitle className="mt-6 mb-1">{g.title}</SectionTitle>
            {g.items.map((t, i) => <MoreRow key={t.key} first={i === 0} {...t} />)}
          </View>
        ))}
        {tiles.length === 0 && (
          <Text className="py-3 text-[15px] text-un1t-subtle">No quick links enabled for you yet.</Text>
        )}
      </ScrollView>
    </View>
  )
}

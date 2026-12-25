// /account/access-history — self-service audit page.
//
// Shows every impersonation_log row where the current user was the
// target. RLS already permits this (mig 035 — targets can SELECT
// rows where target_user_id = auth.uid()), so the page just needs
// to read and render.
//
// Visible to all authenticated users. Empty state for users who've
// never been impersonated. Useful trust-and-safety affordance —
// nobody can quietly view a user's experience without them being
// able to verify it later.

import { redirect } from 'next/navigation'
import { ShieldCheck } from 'lucide-react'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import { viewerZoneOf } from '@/lib/display-zone'
import { formatRecordTime } from '@/lib/record-time'
import { logError } from '@/lib/log'
import { EmptyState, Tag } from '@/components/ui'
import BackLink from '@/components/BackLink'
import LoadProblem from '@/components/LoadProblem'
import RecordTable from '@/components/requests/RecordTable'
import SettingsPage from '@/components/settings/SettingsPage'

export const dynamic = 'force-dynamic'

export default async function AccessHistoryPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')

  const db = createServerClient()
  const { data: log, error } = await db
    .from('impersonation_log')
    .select('id, master_user_id, started_at, ended_at, reason, ip, profiles!impersonation_log_master_user_id_fkey(full_name, email)')
    .eq('target_user_id', user.id)
    .order('started_at', { ascending: false })
    .limit(100)

  // A failed read must never say "nobody has signed in as you".
  if (error) logError('account/access-history', 'read failed', { err: error.message })

  const rows = (log || []).map(r => ({
    id: r.id,
    masterName: r.profiles?.full_name || '(unknown master)',
    masterEmail: r.profiles?.email,
    startedAt: r.started_at,
    endedAt: r.ended_at,
    reason: r.reason,
    ip: r.ip,
  }))

  const zone = viewerZoneOf(user)
  const when = (iso) => formatRecordTime(new Date(iso), zone, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }, 'en-IE', zone)
  const columns = [
    { key: 'who', header: 'Signed in as me', lead: true, render: (r) => (
      <>
        <span className="block font-semibold">{r.masterName}</span>
        <span className="block break-words text-sm font-normal text-un1t-subtle">{r.masterEmail}</span>
      </>
    ) },
    { key: 'started', header: 'Started', render: (r) => when(r.startedAt) },
    { key: 'ended', header: 'Ended', render: (r) => (r.endedAt ? when(r.endedAt) : <Tag tone="apricot">Active</Tag>) },
    { key: 'reason', header: 'Reason', render: (r) => r.reason || null },
  ]

  return (
    <>
      <div className="px-4 pt-4 md:px-8 [&>a]:mb-0"><BackLink href="/account">Account</BackLink></div>
      <SettingsPage
        title="Account access history"
        context={<>A record of every time a master account has signed in as you to debug your experience. The CRM&rsquo;s &ldquo;view as user&rdquo; feature (Settings, Master tools) is master-only and always logged here for transparency.</>}
      >
        {error ? (
          <LoadProblem title="Your access history did not load" />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={<ShieldCheck size={24} />}
            title="No access events"
            description="Nobody has signed in as you. If a master ever does, the row appears here automatically."
          />
        ) : (
          <RecordTable columns={columns} rows={rows} rowKey={(r) => r.id} />
        )}
        <p className="mt-4 text-sm text-un1t-subtle">Concerned about an entry? Contact your platform admin directly.</p>
      </SettingsPage>
    </>
  )
}

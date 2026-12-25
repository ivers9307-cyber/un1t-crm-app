// Settings → Impersonate. Master-only.
//
// Full picker with role/location filters + the master's own
// impersonation audit log. The sidebar dropdown is the fast path;
// this page is for searching past sessions and seeing the full
// picture.

import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { createServerClient } from '@/lib/supabase'
import ImpersonatePickerFull from '@/components/ImpersonatePickerFull'
import LoadProblem from '@/components/LoadProblem'
import NoteStrip from '@/components/NoteStrip'
import RecordTable from '@/components/requests/RecordTable'
import { PAGE } from '@/components/settings/SettingsPage'
import { PageHeader, Tag } from '@/components/ui'
import { excludeNonPeople } from '@/lib/staff-tombstone'

export const dynamic = 'force-dynamic'

export default async function ImpersonatePage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')

  // The page is for the REAL master. If currently impersonating,
  // the underlying master can still see this page (we want them to
  // be able to switch targets here too).
  const realMasterId = user.impersonatingFrom?.masterId || (user.role === 'master' ? user.id : null)
  if (!realMasterId) redirect('/')

  const db = createServerClient()
  const [profilesRes, logRes] = await Promise.all([
    excludeNonPeople(db.from('profiles')
      .select('id, full_name, email, role, active, profile_locations(locations(id, name))'))
      .order('full_name'),
    db.from('impersonation_log')
      .select('id, target_user_id, started_at, ended_at, reason, profiles!impersonation_log_target_user_id_fkey(full_name, email, role)')
      .eq('master_user_id', realMasterId)
      .order('started_at', { ascending: false })
      .limit(50),
  ])

  const users = (profilesRes.data || [])
    .filter(p => p.id !== realMasterId)
    .map(p => ({
      id: p.id,
      full_name: p.full_name,
      email: p.email,
      role: p.role,
      active: p.active,
      locations: (p.profile_locations || []).map(pl => pl.locations?.name).filter(Boolean),
    }))

  const log = (logRes.data || []).map(row => ({
    id: row.id,
    target_user_id: row.target_user_id,
    target_name: row.profiles?.full_name || '(unknown)',
    target_email: row.profiles?.email,
    target_role: row.profiles?.role,
    started_at: row.started_at,
    ended_at: row.ended_at,
    reason: row.reason,
  }))

  const heading = 'mb-3 text-lg font-bold text-un1t-text'

  return (
    <div className={`${PAGE} max-w-4xl`}>
      <PageHeader
        title="View as user"
        context="Master-only. Sign in as another user to debug their experience. Every session is logged below. Both you and the impersonated user can review their own row in the audit trail."
      />

      {user.impersonatingFrom && (
        <NoteStrip tone="apricot" className="mb-5">
          You are currently viewing as <strong>{user.full_name}</strong>. Pick a different user below to switch, or use the sidebar &ldquo;Stop impersonating&rdquo; button to end the session.
        </NoteStrip>
      )}

      <section>
        <h2 className={heading}>Pick a user</h2>
        {profilesRes.error
          ? <LoadProblem title="The list of people could not be loaded." />
          : <ImpersonatePickerFull users={users} />}
      </section>

      <section className="mt-10">
        <h2 className={heading}>Recent sessions</h2>
        {logRes.error ? (
          <LoadProblem title="Your recent sessions could not be loaded." />
        ) : log.length === 0 ? (
          <p className="text-sm text-un1t-subtle">No impersonation sessions yet.</p>
        ) : (
          <RecordTable
            rows={log}
            rowKey={(row) => row.id}
            columns={[
              {
                key: 'user', header: 'User', lead: true,
                render: (row) => (
                  <>
                    <span className="font-medium">{row.target_name}</span>
                    <span className="block break-words text-sm font-normal text-un1t-subtle">{row.target_email} · {row.target_role}</span>
                  </>
                ),
              },
              { key: 'started', header: 'Started', render: (row) => new Date(row.started_at).toLocaleString() },
              {
                key: 'ended', header: 'Ended',
                render: (row) => (row.ended_at ? new Date(row.ended_at).toLocaleString() : <Tag tone="apricot">Active</Tag>),
              },
              { key: 'reason', header: 'Reason', render: (row) => row.reason || null },
            ]}
          />
        )}
      </section>
    </div>
  )
}

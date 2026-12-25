// NOTIF.3 — top-level notification registry page.
//
// Read-only catalogue of every push notification the CRM sends.
// For each category we surface:
//   - what triggers it (cron / event / webhook + the source path)
//   - who receives it (assignee / requester / roles-at-location)
//   - whether it's per-location configurable (and the current
//     effective config when it is — collapsed per-location strip)
//   - how many users currently have it enabled (count from
//     profiles.permissions.mobile.notify_<category>)
//
// Edit affordance: the per-location lead-time editor lives on the
// per-location settings page (mig 170 / NotificationConfigCard). This
// page links into it. Per-user toggles live in StaffForm.
//
// Auth: any settings-permission holder can view. Counts are
// aggregate (no PII). Non-masters see only their own locations and the
// people assigned there (W0.8); masters see the whole platform.

import { createServerClient } from '@/lib/supabase'
import { getCurrentUser, getUserLocationIds } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { isActiveOrgAdmin } from '@/lib/org-admin'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { PageHeader, Tag } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import { PAGE } from '@/components/settings/SettingsPage'
import { logError } from '@/lib/log'
import { NOTIFICATION_REGISTRY } from '@/lib/notifications-registry'
import { getEffectiveConfig, formatLeadTimes } from '@/lib/notification-config'

export const dynamic = 'force-dynamic'

// Kept here, not imported from the staff form: a server page cannot read a plain
// value out of a client file.
const HINT = 'text-sm text-un1t-subtle'
const TRIGGERS = { cron: 'On a schedule', webhook: 'When another service tells us', event: 'When something is done in the CRM' }
const ROW_LINK = 'flex min-h-[44px] items-center gap-3 rounded-lg px-2 py-2 text-sm hover:bg-un1t-control focus-visible:outline focus-visible:outline-2 focus-visible:outline-un1t-accent'

export default async function NotificationRegistryPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  if (!hasPermission(user, 'settings')) redirect('/')

  const db = createServerClient()
  // Pull active profiles + locations once. Per-category enabled
  // counts are computed in JS — cheap (<200 profiles per tenant).
  // W0.8 — a tenant owner sees their own studios and people, never the
  // estate's: non-masters are scoped to getUserLocationIds and to the
  // profiles with a profile_locations row there (nil-uuid sentinel when
  // there are none, so an empty list never widens to everyone). Masters
  // keep the platform-wide view.
  const isMaster = user.isMaster || user.role === 'master' || user.profileRole === 'master'
  const scopeIds = isMaster ? null : getUserLocationIds(user)
  const NONE = ['00000000-0000-0000-0000-000000000000']
  let profileIds = null
  let linksErr = null
  if (scopeIds) {
    const { data: links, error } = await db.from('profile_locations').select('profile_id').in('location_id', scopeIds.length ? scopeIds : NONE)
    linksErr = error
    profileIds = [...new Set((links || []).map((l) => l.profile_id))]
  }
  let profilesQ = db.from('profiles').select('id, role, active, permissions').eq('active', true)
  if (profileIds) profilesQ = profilesQ.in('id', profileIds.length ? profileIds : NONE)
  let locationsQ = db.from('locations').select('id, name, slug, active, notification_config').eq('active', true).eq('is_host_anchor', false).order('name')
  if (scopeIds) locationsQ = locationsQ.in('id', scopeIds.length ? scopeIds : NONE)
  const [{ data: profiles, error: profilesErr }, { data: locations, error: locationsErr }] = await Promise.all([profilesQ, locationsQ])

  // A list that could not be read is said, never counted as nobody.
  const peopleErr = linksErr || profilesErr
  if (peopleErr) logError('settings/notifications', 'staff read failed', { err: peopleErr.message })
  if (locationsErr) logError('settings/notifications', 'locations read failed', { err: locationsErr.message })

  // Compute, for each notify_<category>, the enabled count.
  const enabledCounts = {}
  for (const cat of NOTIFICATION_REGISTRY.map(n => n.category)) {
    enabledCounts[cat] = (profiles || []).filter(p => {
      const m = p.permissions?.mobile || {}
      if (m.push_notifications === false) return false
      return m[`notify_${cat}`] !== false // undefined defaults to "on"
    }).length
  }
  const totalProfiles = (profiles || []).length

  return (
    <div className={`${PAGE} max-w-[1000px]`}>
      <PageHeader
        title="Notifications"
        context={peopleErr
          ? 'Every push notification the CRM sends.'
          : `Every push notification the CRM sends. ${totalProfiles} active staff member${totalProfiles === 1 ? '' : 's'} can receive them, unless they turned one off.`}
      />

      {/* C18 ORGROLE.1 — the staff device fleet is for organisation admins
          (the health page's and /api/staff-devices' rule). */}
      {isActiveOrgAdmin(user) && (
        <Link
          href="/settings/notifications/health"
          className="mb-5 flex min-h-[44px] items-center justify-between gap-3 rounded-xl border border-un1t-border bg-un1t-surface p-4 text-sm hover:border-un1t-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-un1t-accent green:rounded-[16px]"
        >
          <span>
            <span className="block font-semibold text-un1t-text green:text-base">Delivery health</span>
            <span className="mt-0.5 block text-un1t-subtle">
              See which staff have the mobile app installed and can be reached, and send a test push.
            </span>
          </span>
          <ChevronRight size={16} className="shrink-0 text-un1t-subtle" aria-hidden="true" />
        </Link>
      )}

      {peopleErr && <NoteStrip className="mb-5">Could not load the staff just now, so how many people have each one switched on is not shown. Reload the page to try again.</NoteStrip>}
      {locationsErr && <NoteStrip className="mb-5">Could not load the studios just now, so their own settings are not shown. Reload the page to try again.</NoteStrip>}

      <ul className="divide-y divide-un1t-border border-y border-un1t-border">
        {NOTIFICATION_REGISTRY.map(n => (
          <li key={n.category} className="py-5">
            <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
              <div className="min-w-0 flex-[1_1_320px]">
                <h2 className="text-base font-semibold text-un1t-text">{n.label}</h2>
                <p className={`mt-0.5 max-w-prose ${HINT}`}>{n.description}</p>
              </div>
              <p className="shrink-0 text-sm text-un1t-subtle">
                {peopleErr ? 'Number of people not known' : (
                  <><strong className="text-lg tabular-nums text-un1t-text">{enabledCounts[n.category]}</strong> of {totalProfiles} have it on</>
                )}
              </p>
            </div>
            <dl className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
              <div className="min-w-0">
                <dt className="text-un1t-subtle">Sent</dt>
                <dd className="break-words text-un1t-text">
                  {TRIGGERS[n.trigger.kind] || TRIGGERS.event}
                  <span className="block text-xs text-un1t-subtle">{n.trigger.source}</span>
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-un1t-subtle">Goes to</dt>
                <dd className="break-words text-un1t-text">{n.recipients.detail}</dd>
              </div>
            </dl>

            {(n.configurable.leadTimes || n.configurable.roles) && !locationsErr && (
              <div className="mt-4">
                <h3 className="text-sm font-medium text-un1t-text">Set for each studio</h3>
                {(locations || []).length === 0 && <p className={`mt-1 ${HINT}`}>No active studios.</p>}
                <ul className="-mx-2 mt-1">
                  {(locations || []).map(loc => {
                    const eff = getEffectiveConfig(loc.notification_config)
                    const slice = eff.categories?.[n.category] || {}
                    const usingDefault = !loc.notification_config?.categories?.[n.category]
                    return (
                      <li key={loc.id}>
                        <Link href={`/settings/locations/${loc.id}`} className={ROW_LINK}>
                          <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-0.5">
                            <span className="font-medium text-un1t-text">{loc.name}</span>
                            {usingDefault && <Tag tone="neutral">Default</Tag>}
                            {n.configurable.leadTimes && (
                              <span className="text-un1t-subtle">
                                Lead times: <span className="text-un1t-text">{slice.lead_times_minutes?.length ? formatLeadTimes(slice.lead_times_minutes) : 'none'}</span>
                              </span>
                            )}
                            {n.configurable.roles && (
                              <span className="text-un1t-subtle">
                                Roles: <span className="text-un1t-text">{(slice.notify_roles || []).join(', ').replaceAll('_', ' ') || 'none'}</span>
                              </span>
                            )}
                          </span>
                          <ChevronRight size={16} className="shrink-0 text-un1t-subtle" aria-hidden="true" />
                        </Link>
                      </li>
                    )
                  })}
                </ul>
              </div>
            )}
          </li>
        ))}
      </ul>

      <p className={`mt-5 max-w-prose ${HINT}`}>
        What one person has switched off is on their own page: Settings → Team members → the person → Mobile permissions.
        Each studio&apos;s lead times are changed on that studio&apos;s settings page.
      </p>
    </div>
  )
}

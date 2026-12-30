// /account — self-service account preferences.
//
// Currently exposes:
//   - Default landing page (permissions.landing_preference)
//   - Email signature (profiles.email_signature, EMAIL-TICKET.5) —
//     only for people who work an email queue somewhere
//   - Calendar subscription link (ICSFEED.1, /api/me/calendar-feed)
//
// Linked to from the user block at the bottom of the sidebar.
// Visible to every authenticated user — no permission gate beyond
// "logged in". Sub-pages (e.g. /account/access-history) hang off
// this route segment.

import { redirect } from 'next/navigation'
import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { getCurrentUser } from '@/lib/auth'
import { hasPermission, hasPermissionForLocation } from '@/lib/permissions'
import { resolveLandingPreference } from '@shared/permissions'
import { createServerClient } from '@/lib/supabase'
import AccountForm from '@/components/AccountForm'
import EmailSignatureForm from '@/components/EmailSignatureForm'
import PasswordChangeForm from '@/components/PasswordChangeForm'
import StudioPinSettings from '@/components/StudioPinSettings'
import CalendarFeedCard from '@/components/CalendarFeedCard'
import ConnectedAppsCard from '@/components/ConnectedAppsCard'
import WhatsAppTestNumberCard from '@/components/WhatsAppTestNumberCard'
import SettingsPage from '@/components/settings/SettingsPage'
import { HEADING, ROWS } from '@/components/admin/parts'
import { connectorUrl } from '@/lib/mcp/connector-url'
import { logError } from '@/lib/log'
import { getLocationBranding } from '@/lib/location-branding'
import { viewerZoneOf } from '@/lib/display-zone'

export const dynamic = 'force-dynamic'

// connectorUrl() throws when NEXT_PUBLIC_APP_URL is unset (no silent env
// fallback). A missing URL must not take the whole Account page down: the
// card just omits the address.
function safeConnectorUrl() {
  try {
    return connectorUrl()
  } catch (error) {
    logError('account', 'connector url unavailable', { error })
    return null
  }
}

export default async function AccountPage() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')

  // Compute which landing options are reachable for this user at
  // their active location. Disabled options still render so users
  // can see what exists, but they can't pick something they have no
  // permission for.
  const allowed = {
    auto: true, // always available
    personal: hasPermission(user, 'dashboard_personal'),
    studio:   hasPermission(user, 'dashboard_studio'),
    business: hasPermission(user, 'dashboard_business'),
  }

  const currentPreference = resolveLandingPreference(user)

  // EMAIL-TICKET.5 — the signature card is only useful to someone who
  // answers a ticket queue, so it shows for anyone holding email_inbox
  // at ANY of their locations. Resolved per location rather than via
  // plain hasPermission() on purpose: a manager at one studio who is
  // staff at another would otherwise lose the editor for their own
  // signature whenever their session happened to be pointed at the
  // second one — the same active-vs-requested mix-up EMAIL-TICKET.5
  // fixed on /api/email/mail.
  const worksAQueue = (user.locations || []).some(
    (l) => hasPermissionForLocation(user, l.id, 'email_inbox')
  )

  // STUDIO-PIN.3 — pull PIN state + home_screen_path for the studio-
  // device settings card. Single targeted read; the rest of the user
  // object is already loaded by getCurrentUser.
  const db = createServerClient()
  // W1.S2 — the contracts link names the studio's brand, never a literal.
  const { companyName: brand } = await getLocationBranding(db, user.activeLocation?.id)
  const { data: pinInfo } = await db
    .from('profiles')
    .select('pin_hash, pin_set_at, home_screen_path')
    .eq('id', user.id)
    .single()

  // A new person's setup is also where they change their photo. Somebody who was
  // asked for one step has no list to open (ONEASK.1).
  const { data: setup } = await db.from('staff_setups').select('profile_id').eq('profile_id', user.id).eq('here_before', false).maybeSingle()

  const more = [
    ...(setup ? [{ href: '/setup', title: 'Your setup', hint: 'Your details, policies and photo' }] : []),
    { href: '/account/contracts', title: 'Your contracts', hint: `Review and sign documents ${brand || 'your employer'} has issued you` },
    { href: '/account/access-history', title: 'Access history', hint: 'See if anyone has impersonated your account' },
  ]

  return (
    <SettingsPage title="Account" context={`Personal preferences for ${user.email}.`}>
      <div className="space-y-4">
        <AccountForm initialPreference={currentPreference} allowed={allowed} />

        {/* getCurrentUser()'s user object carries USER_PROFILE_COLUMNS
            (email_signature, email_signature_rich included), so both the
            plain column and the MAIL-SIG.1 rich JSONB are already loaded:
            no extra read. */}
        {worksAQueue && (
          <EmailSignatureForm
            initialSignature={user.email_signature || ''}
            initialRich={user.email_signature_rich || null}
          />
        )}

        <PasswordChangeForm email={user.email} />

        <StudioPinSettings
          hasPinSet={Boolean(pinInfo?.pin_hash)}
          pinSetAt={pinInfo?.pin_set_at || null}
          homeScreenPath={pinInfo?.home_screen_path || '/dashboard'}
        />

        <CalendarFeedCard timezone={viewerZoneOf(user)} />
        <ConnectedAppsCard connectorUrl={safeConnectorUrl()} timezone={viewerZoneOf(user)} />
        <WhatsAppTestNumberCard />
      </div>

      <section className="mt-10">
        <h2 className={`mb-3 ${HEADING}`}>More</h2>
        <ul className={ROWS}>
          {more.map((m) => (
            <li key={m.href}>
              <Link href={m.href} className="flex items-center justify-between gap-3 px-2 py-3 hover:bg-un1t-surface">
                <span className="min-w-0">
                  <span className="block text-base font-semibold text-un1t-text">{m.title}</span>
                  <span className="block text-sm text-un1t-subtle">{m.hint}</span>
                </span>
                <ChevronRight size={16} className="shrink-0 text-un1t-muted" aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </SettingsPage>
  )
}

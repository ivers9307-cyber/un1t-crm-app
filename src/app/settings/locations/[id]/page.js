// /settings/locations/[id] — per-location edit page.
//
// One topic at a time (?section=), with a menu beside it. Every part keeps its
// own save. The parts that carry no credential used to share the Details tab;
// they now have topics of their own (messages, attendance, leads).
//
// SETTINGS.1 moved every credential-bearing integration (Xero / Glofox /
// UniFi / Sensibo / BCA Submit / WhatsApp …) into an Integrations tab here.
// INTEGONE.1 retired that tab: each integration is now managed in the
// Integrations hub's Manage drawer (/settings/integrations-hub?manage=<card>
// &location=<id>), and every old URL of the tab (?section=integrations,
// ?tab=<provider>) redirects there. The details topic (LocationForm)
// owns location identity + contractor budget.

import { createServerClient } from '@/lib/supabase'
import { getCurrentUser, assertLocationAccess, guardMasterOrOwner } from '@/lib/auth'
import { redirect, notFound } from 'next/navigation'
import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { PageHeader } from '@/components/ui'
import { isFeatureEnabledAtLocation } from '@shared/permissions'
import { canEditLocationFeatures } from '@/lib/staff-access'
import { logError } from '@/lib/log'
import { toClientLocation } from '@/lib/location-client-shape'
import { HUB_PATH, legacyIntegrationsTabRedirect } from '@/lib/integrations-hub-links'
import FormSection from '@/components/FormSection'
import { TEXT_LINK } from '@/components/field-classes'
import { FormGroup } from '@/components/staff-form/FormMenu'
import StudioMenu, { StudioMenuLink } from '@/components/location-settings/StudioMenu'
import { PAGE } from '@/components/settings/SettingsPage'
import LocationForm from '@/components/LocationForm'
import LocationFeatures from '@/components/LocationFeatures'
import RolePermissions from '@/components/RolePermissions'
import CarDepositSettings from '@/components/CarDepositSettings'
import BrandingSettings from '@/components/BrandingSettings'
import OrgBrandingSettings from '@/components/OrgBrandingSettings'
import { isOrgAdmin } from '@/lib/org-admin'
import NotificationConfigCard from '@/components/settings/NotificationConfigCard'
import EmailMailboxesCard from '@/components/settings/EmailMailboxesCard'
import SignatureLinksCard from '@/components/settings/SignatureLinksCard'
import CommsFrequencyCapCard from '@/components/settings/CommsFrequencyCapCard'
import GeofenceAttendanceCard from '@/components/settings/GeofenceAttendanceCard'
import PayrollLieuCard from '@/components/settings/PayrollLieuCard'
import ProgrammeBoardRulesCard from '@/components/settings/ProgrammeBoardRulesCard'
import TrialProductsCard from '@/components/settings/TrialProductsCard'
import LeadSourcesCard from '@/components/settings/LeadSourcesCard'
import SendQuietHoursCard from '@/components/settings/SendQuietHoursCard'
import EmailCopyCard from '@/components/settings/EmailCopyCard'
import EmailSpamFilterCard from '@/components/settings/EmailSpamFilterCard'
import ReadFailedNote from '@/components/settings/ReadFailedNote'

export const dynamic = 'force-dynamic'

// The parts of a topic long enough to need them, for the menu.
const PARTS = {
  details: [['studio-details', 'Studio details'], ['studio-budget', 'Coaching budget'], ['studio-invoices', 'Invoice forwarding']],
  messages: [['messages-cap', 'Frequency cap'], ['messages-quiet', 'Quiet hours'], ['messages-copy', 'Email copy'], ['messages-spam', 'Spam filter']],
  features: [['feature-bundles', 'Bundles'], ['feature-single', 'Single features']],
  roles: [['role-web', 'Web features'], ['role-approvals', 'Approvals'], ['role-ac', 'AC devices'], ['role-mobile', 'Mobile features'], ['role-notifications', 'Notification defaults']],
}

export default async function EditLocationPage(props) {
  const params = await props.params
  const searchParams = (await props.searchParams) || {}
  const user = await getCurrentUser()
  if (!user) redirect('/')

  // ACCESS is membership, not role. `user.role` is the caller's role at
  // their ACTIVE location, so an owner anywhere was an owner everywhere
  // here,
  // and every read below uses the SERVICE-ROLE client, which bypasses RLS
  // entirely. Nothing else filtered this page: any owner-role caller could
  // open ANY location id — another organisation's included — and have its
  // full row server-rendered. This gate is what makes `params.id` a
  // location the caller actually belongs to, so the reads that key off it
  // (and every card below that takes `location.id`) are scoped by
  // construction. Masters keep access: getCurrentUser gives them every
  // active location.
  //
  // 404, not 403, so a stranger cannot use the response to learn which
  // location ids exist (the house detail-route rule).
  //
  // The comment this replaced claimed "RLS already enforces row
  // visibility". It does not for a service-role read — that belief is how
  // this shipped. Same active-role-vs-target class as #1586/#1589; this is
  // the PAGE half.
  if (assertLocationAccess(user, params.id)) notFound()

  // …and ROLE, judged AT THE TARGET too, which is the other half of the
  // same defect. `user.role` is the caller's ACTIVE-location role, so it
  // used to answer both directions wrongly: an owner at Stillorgan who is
  // plain STAFF at Hatch got this page for Hatch (and every Save on it
  // 403s since #1589), while an owner AT Hatch whose active studio is
  // Stillorgan was bounced from a page that is entirely theirs. Same rule
  // and same helper the routes behind every card now use, so the page and
  // the server can no longer disagree.
  //
  // redirect, not 404: membership already passed, so the caller works
  // here and the id is no secret from them — only the edit rights are.
  if (guardMasterOrOwner(user, params.id)) redirect('/')

  // INTEGONE.1 — the Integrations tab is gone; its URLs open the hub. After
  // both gates (a stranger still gets the 404, a non-owner the bounce) and
  // before any read, since nothing on this page is needed to answer it.
  if (searchParams.section === 'integrations' || searchParams.tab) {
    redirect(legacyIntegrationsTabRedirect(params.id, searchParams))
  }

  const db = createServerClient()
  const { data: locationRow, error: locationErr } = await db.from('locations').select('*').eq('id', params.id).single()

  // REVIEWNITS.1 (D5, from CHANNELREAD.1): a failed read is not "no such
  // location". Say so, with Try again, and render nothing that could act on
  // the unread state. No row at all is still a 404.
  if (locationErr && locationErr.code !== 'PGRST116') {
    logError('settings/locations/[id]', 'location read failed', { locationId: params.id, err: locationErr.message })
    return (
      <div className={`${PAGE} max-w-[1000px]`}>
        <PageHeader title="Studio settings" />
        <ReadFailedNote what="this location" href={`/settings/locations/${params.id}`} />
      </div>
    )
  }
  if (!locationRow) notFound()

  // ACDEVLOC.1 — every component below is a CLIENT component, so whatever
  // `location` holds is serialised into this page's HTML. This PROP no longer
  // carries the Sensibo key or ThinQ PAT, only has_sensibo_key /
  // has_thinq_pat (the AC settings, hosted in the Integrations hub's Manage
  // drawer since INTEGONE.1, save through the masked
  // PUT /api/locations/[id]/integrations/ac).
  //
  // The `user` prop no longer carries them either (SECFIX.3a):
  // getCurrentUser() loads only USER_LOCATION_COLUMNS: the client identity,
  // no `settings` and no credential column (SECFIX.3a, PROFILESPREAD.1).
  // SECFIX.3b: this `location` prop masks every other credential too (the
  // Glofox and UniFi ones in `settings`), keeping presence only. Their
  // settings (in the hub drawer) start their secret inputs blank and save
  // through the masked
  // PUT /api/locations/[id]/integrations/[provider]. bca_config (no
  // credential) crosses as stored; see src/lib/location-client-shape.js.
  const location = toClientLocation(locationRow)

  // This location's OWN organisation (mig 079) — powers the read-only org
  // line in LocationForm and the org-level branding defaults above the
  // per-location ones (mig 317). It used to be every active organisation
  // in the estate, of which this route renders exactly one: the location
  // is fetched first so the read can be keyed. maybeSingle, not single: a
  // location with no org, or one pointing at an inactive org, is a
  // legitimate "no org line", not an error.
  //
  // INTEGONE.1 — the Xero connection, BCA sample car, membership-source state
  // and un1t.online count this page used to read for its Integrations tab are
  // read by the hub drawer's own route now
  // (GET /api/integrations/hub/locations/[id], src/lib/integrations-hub-location.js).
  const { data: org, error: orgErr } = location.organization_id
    ? await db.from('organizations').select('*').eq('id', location.organization_id).maybeSingle()
    : { data: null, error: null }
  if (orgErr) logError('location-settings', 'organization read failed', { locationId: location.id, err: orgErr.message })

  // Build the menu: only the topics this person may open. Features is master-only (per the mig 092
  // audit it's a master knob); Deposits only shows when car_processing is
  // on at this location. Same gates the old stacked layout used.
  const showFeatures = canEditLocationFeatures(user)
  // PERM-AUDIT.2 — role permission templates. Owner-at-this-location
  // or master (mirrors the PUT /role-permissions gate).
  const showRoles = user.role === 'master' || user.profileRole === 'master'
    || user.rolesByLocation?.[location.id] === 'owner'
  const showDeposits = isFeatureEnabledAtLocation(location, 'car_processing')
  // EMAIL-MAILBOX-ADMIN.1 — the mailbox + per-account grant editor. SAME gate
  // as Roles: master, or owner AT THIS LOCATION. That used to differ from the
  // page's own gate, which read the caller's ACTIVE-location role; since the
  // page itself now demands master-or-owner AT THIS LOCATION these are
  // implied, and they are kept because they are the honest statement of what
  // these tabs require — if the page gate is ever loosened (a read-only view
  // for managers, say), the sensitive tabs must not come with it. The API
  // routes enforce the same rule with guardMasterOrOwner and remain the real
  // boundary; this only decides whether the tab is worth rendering.
  const showEmail = showRoles
  const tabs = [
    { key: 'details', label: 'Studio details' },
    { key: 'messages', label: 'Messages' },
    { key: 'attendance', label: 'Attendance and pay' },
    { key: 'leads', label: 'Trials and leads' },
    ...(showFeatures ? [{ key: 'features', label: 'Features' }] : []),
    ...(showRoles ? [{ key: 'roles', label: 'Role permissions' }] : []),
    ...(showEmail ? [{ key: 'email', label: 'Email accounts' }] : []),
    // MAILFIX-BRANDGATE.1 — same master-or-owner-AT-THIS-LOCATION rule the
    // branding routes now enforce; an owner elsewhere used to see a tab whose
    // every save 403s.
    ...(showRoles ? [{ key: 'branding', label: 'Branding' }] : []),
    ...(showDeposits ? [{ key: 'deposits', label: 'Deposits' }] : []),
    { key: 'schedule', label: 'Schedule' },
    { key: 'notifications', label: 'Notifications' },
  ]
  const validKeys = new Set(tabs.map((t) => t.key))
  // The active section (an Integrations URL already redirected to the hub
  // above, INTEGONE.1).
  const requestedSection = searchParams.section
  const active = validKeys.has(requestedSection) ? requestedSection : 'details'

  return (
    <div className={`${PAGE} max-w-[1000px]`}>
      <PageHeader
        title={location.name}
        context={(
          <>
            Studio settings. Integrations are managed in{' '}
            <Link href={HUB_PATH} className={TEXT_LINK}>Settings → Integrations</Link>.
          </>
        )}
      />

      <div className="xl:grid xl:grid-cols-[180px_minmax(0,1fr)] xl:gap-6">
        {/* Server-rendered links, so each topic is a shareable address (a bare
            ?section= replaces the query). */}
        <StudioMenu active={active} parts={PARTS[active]}>
          {tabs.map((t) => (
            <StudioMenuLink key={t.key} href={`?section=${t.key}`} current={active === t.key}>{t.label}</StudioMenuLink>
          ))}
        </StudioMenu>

        <div className="min-w-0 space-y-5">
          {active === 'details' && (
            <LocationForm location={location} organizations={org ? [org] : []} organizationsLoadFailed={!!orgErr} showEmailTab={showEmail} />
          )}

          {/* Everything that decides when and how this studio writes to people.
              None of it carries a credential, so none of it is an integration. */}
          {active === 'messages' && (
            <>
              {/* FREQ-CAP.1 — cross-channel marketing frequency cap (email + WhatsApp). */}
              <FormGroup id="messages-cap" label="Frequency cap"><CommsFrequencyCapCard locationId={location.id} /></FormGroup>
              {/* GAPS-P4 — send-time quiet hours (mig 514). Advisory only. */}
              <FormGroup id="messages-quiet" label="Quiet hours"><SendQuietHoursCard locationId={location.id} /></FormGroup>
              {/* K7 — recipient-facing broadcast copy, operator-editable. */}
              <FormGroup id="messages-copy" label="Email copy"><EmailCopyCard locationId={location.id} /></FormGroup>
              {/* MAIL-SPAM.1 — inbound spam threshold (mig 584). */}
              <FormGroup id="messages-spam" label="Spam filter"><EmailSpamFilterCard locationId={location.id} /></FormGroup>
            </>
          )}

          {active === 'attendance' && (
            <>
              {/* GEO-ATT.5 — mobile geofence attendance config (mig 463).
                  Coordinates + radius + the permission-gate copy staff see
                  in the mobile app. */}
              <GeofenceAttendanceCard locationId={location.id} />
              {/* LIEU.1 — the Sunday time-in-lieu multiplier
                  (locations.settings.payroll.sunday_multiplier, default 4/3). */}
              <PayrollLieuCard locationId={location.id} />
            </>
          )}

          {active === 'leads' && (
            <>
              {/* TRIALPRODUCTS.2 — which products are trials at this studio
                  (locations.settings.trial_products); the sales brief reads it. */}
              <TrialProductsCard locationId={location.id} />
              {/* PIPE3.8 — the Programmes pipeline board's entry rules
                  (locations.settings.pipelines.programmes). Draws itself only at
                  a studio that has that board. */}
              <ProgrammeBoardRulesCard locationId={location.id} />
              {/* WAYSIN.5 — the studio's own lead sources
                  (locations.settings.lead_sources), added to the nine defaults
                  and the values already on its contacts. */}
              <LeadSourcesCard locationId={location.id} />
            </>
          )}

          {/* Features — master only. */}
          {active === 'features' && showFeatures && <LocationFeatures location={location} />}

          {/* Role permission templates (PERM-AUDIT.2) — what each role
              grants at this location. Owner + master. */}
          {active === 'roles' && showRoles && <RolePermissions locationId={location.id} />}

          {/* Email accounts + who may read each (EMAIL-MAILBOX-ADMIN.1, mig 485).
              MAIL-SIG.2 — the studio half of the email signature lives with
              them: same topic, same owner gate. */}
          {active === 'email' && showEmail && (
            <>
              <EmailMailboxesCard locationId={location.id} />
              <SignatureLinksCard locationId={location.id} />
            </>
          )}

          {/* Branding — logo + favicon + company name. Drives buyer-facing
              surfaces (deposit page, BCA download page, etc). */}
          {active === 'branding' && showRoles && (
            <>
              {/* C18 ORGROLE.1 — organisation branding is for organisation admins of
                  this studio's org (the /api/settings/org-branding rule); a studio
                  owner keeps the studio branding below. */}
              {isOrgAdmin(user, location.organization_id) && (
                <OrgBrandingSettings orgId={location.organization_id} orgName={org?.name} />
              )}
              <BrandingSettings user={user} locationId={location.id} />
            </>
          )}

          {/* Car deposit settings — default amount and terms. */}
          {active === 'deposits' && showDeposits && <CarDepositSettings location={location} />}

          {/* Schedule data: shift templates + bank holidays. Both are
              location-scoped (mig 098); the linked pages scope by
              user.activeLocation, so set the active location to this studio
              before clicking or you'll edit a different studio's data. */}
          {active === 'schedule' && (
            <FormSection title="Schedule">
              <ul className="divide-y divide-un1t-border border-t border-un1t-border">
                <ScheduleLink href="/settings/shifts" title="Shift templates">
                  Named shifts (Morning, Afternoon, Evening) used when building the weekly roster at this location.
                </ScheduleLink>
                <ScheduleLink href="/settings/holidays" title="Bank holidays">
                  Public holidays for {location.country || 'IE'} show on the schedule by themselves. Add your own closures here (Good Friday, an early close on Christmas Eve).
                </ScheduleLink>
              </ul>
            </FormSection>
          )}

          {/* Notification config (NOTIF.3) — lead times + booking notify-roles
              for the send-push-reminders cron. */}
          {active === 'notifications' && <NotificationConfigCard locationId={location.id} />}
        </div>
      </div>
    </div>
  )
}

function ScheduleLink({ href, title, children }) {
  return (
    <li>
      <Link href={href} className="group flex min-h-[44px] items-center justify-between gap-3 rounded-lg py-4 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-un1t-accent">
        <span>
          <span className="block font-medium text-un1t-text group-hover:underline green:text-[15px]">{title}</span>
          <span className="mt-0.5 block text-un1t-subtle">{children}</span>
        </span>
        <ChevronRight size={16} className="shrink-0 text-un1t-subtle" aria-hidden="true" />
      </Link>
    </li>
  )
}

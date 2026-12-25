'use client'

// SAAS4-P2/P3 — the tenant provisioning wizard body. See the page
// header for the route map. Each step submits to an existing API
// route, then advances by writing progress into the URL query so the
// flow is refresh-safe and resumable.

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { toSlug } from '@/lib/slug'
import { PLATFORM_TZ } from '@shared/zoned-time'
import TimezoneSelect from '@/components/settings/TimezoneSelect'
import { COUNTRY_OPTIONS, browserZone } from '@/lib/timezone-options'
import { deriveWizardState, WIZARD_STEPS, orgAdminGrantRequest, tenantPlansHref } from '@/lib/tenant-wizard'
import { Check } from 'lucide-react'
import { Button, Field, buttonClasses } from '@/components/ui'
import FormSection from '@/components/FormSection'
import NoteStrip from '@/components/NoteStrip'
import SettingsPage from '@/components/settings/SettingsPage'
import { SwitchRow } from '@/components/staff-form/parts'
import { TEXT_LINK } from '@/components/field-classes'
import { NOT_KNOWN } from '@/components/money/answers'
import { FULL } from './parts'

async function postJson(url, method, body) {
  try {
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    const json = await res.json().catch(() => null)
    return json || { success: false, error: `HTTP ${res.status}` }
  } catch {
    return { success: false, error: NOT_KNOWN }
  }
}

export default function TenantWizard({ initialParams }) {
  const router = useRouter()
  const [params, setParams] = useState(initialParams)
  const { step, orgId, locationId } = deriveWizardState(params)

  // Advance = merge new params + reflect them in the URL (resume state).
  function advance(patch) {
    const next = { ...params, ...patch }
    setParams(next)
    const qs = new URLSearchParams(next).toString()
    router.replace(`/admin/tenants/new?${qs}`)
  }

  const stepIndex = WIZARD_STEPS.findIndex((s) => s.key === step)

  return (
    <SettingsPage title="New tenant" context="Each step saves as you finish it, so you can stop and come back to this address.">
      <ol className="mb-6 flex flex-wrap gap-x-6 gap-y-2 text-sm">
        {WIZARD_STEPS.map((s, i) => (
          <li key={s.key} aria-current={i === stepIndex ? 'step' : undefined} className={`inline-flex items-center gap-1.5 ${i === stepIndex ? 'font-semibold text-un1t-text' : 'text-un1t-subtle'}`}>
            {i < stepIndex ? <Check size={16} aria-label="Done" /> : <span className="tabular-nums">{i + 1}.</span>}
            {s.label}
          </li>
        ))}
      </ol>

      {step === 'org' && <OrgStep onDone={(id) => advance({ org: id })} />}
      {step === 'location' && <LocationStep orgId={orgId} onDone={(id) => advance({ loc: id })} />}
      {step === 'owner' && <OwnerStep orgId={orgId} locationId={locationId} onDone={() => advance({ invited: '1' })} />}
      {step === 'branding' && (
        <BrandingStep orgId={orgId} onDone={() => advance({ branded: '1' })} onSkip={() => advance({ branded: 'skip' })} />
      )}
      {step === 'domain' && (
        <DomainStep orgId={orgId} onDone={() => advance({ domain: '1' })} onSkip={() => advance({ domain: 'skip' })} />
      )}
      {step === 'done' && <DoneStep orgId={orgId} />}
    </SettingsPage>
  )
}

const STEP_LINK = `inline-flex min-h-[44px] items-center md:min-h-0 ${TEXT_LINK}`

/** One text box of a step. */
function Line({ id, label, hint, ...rest }) {
  return <Field id={`tenant-${id}`} label={label} hint={hint}>{(p) => <input type="text" {...p} {...rest} className={FULL} />}</Field>
}

function Buttons({ busy, children, onSkip }) {
  return (
    <div className="flex flex-wrap gap-2">
      <Button type="submit" loading={busy}>{children}</Button>
      {onSkip && <Button type="button" variant="ghost" disabled={busy} onClick={onSkip}>Skip for now</Button>}
    </div>
  )
}

function OrgStep({ onDone }) {
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const json = await postJson('/api/admin/organizations', 'POST', { name: name.trim() })
    if (!json.success) {
      setError(json.error || 'Could not create the organisation.')
      setBusy(false)
      return
    }
    onDone(json.data.id)
  }

  return (
    <FormSection
      title="Create the organisation"
      hint="The company that owns the studios, the branding and the plan."
    >
      <form onSubmit={submit} className="space-y-4">
        {error && <NoteStrip>{error}</NoteStrip>}
        <Line id="company-name" label="Company name" hint={name.trim() ? `Short name: ${toSlug(name) || 'none'}` : undefined} value={name} onChange={(e) => setName(e.target.value)} required placeholder="FitCo Dublin" />
        <Buttons busy={busy}>Create organisation</Buttons>
      </form>
    </FormSection>
  )
}

function LocationStep({ orgId, onDone }) {
  const [name, setName] = useState('')
  const [address, setAddress] = useState('')
  // TZ.2 (D8): the studio's timezone is chosen here, REQUIRED, pre-filled from
  // this browser's zone and shown next to the country (with a warning when the
  // two look mismatched: master usually creates from Dublin).
  const [country, setCountry] = useState('IE')
  const [timezone, setTimezone] = useState(PLATFORM_TZ)
  const timezoneTouched = useRef(false)
  useEffect(() => {
    if (timezoneTouched.current) return
    const zone = browserZone()
    if (zone) setTimezone(zone)
  }, [])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const json = await postJson('/api/locations', 'POST', {
      name: name.trim(),
      organization_id: orgId,
      address: address.trim() || null,
      country,
      timezone,
    })
    if (!json.success) {
      setError(json.error || 'Could not create the location.')
      setBusy(false)
      return
    }
    onDone(json.data.id)
  }

  return (
    <FormSection
      title="Create the first location"
      hint="Its pipeline and settings are made for you. More can be added later in Settings."
    >
      <form onSubmit={submit} className="space-y-4">
        {error && <NoteStrip>{error}</NoteStrip>}
        <Line id="studio-name" label="Studio name" value={name} onChange={(e) => setName(e.target.value)} required placeholder="FitCo Ranelagh" />
        <Line id="address-optional" label="Address (optional)" value={address} onChange={(e) => setAddress(e.target.value)} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="tenant-country" label="Country" hint="Sets the public holidays.">
            {(p) => (
              <select {...p} value={country} onChange={(e) => setCountry(e.target.value)} className={FULL}>
                {COUNTRY_OPTIONS.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
              </select>
            )}
          </Field>
          <TimezoneSelect
            value={timezone}
            country={country}
            onChange={(z) => { timezoneTouched.current = true; setTimezone(z) }}
          />
        </div>
        <Buttons busy={busy}>Create location</Buttons>
      </form>
    </FormSection>
  )
}

function OwnerStep({ orgId, locationId, onDone }) {
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [orgAdmin, setOrgAdmin] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  // W1.E1 — set once POST /api/staff has succeeded. From then on the form
  // only retries the org-admin grant: re-posting the invite would 409 on
  // the email, and the invite email has already gone.
  const [invitedProfileId, setInvitedProfileId] = useState(null)

  // W1.E1 — the grant that makes /settings/email-domain reachable for the
  // new tenant's owner (an org_admin row on profile_organizations). PUT is
  // desired-state and master-only; the wizard is master-only too.
  async function grantOrgAdmin(profileId) {
    const req = orgAdminGrantRequest(profileId, orgId)
    if (!req) return { success: false, error: 'Missing organisation or profile id.' }
    return postJson(req.url, req.method, req.body)
  }

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    let profileId = invitedProfileId
    if (!profileId) {
      const json = await postJson('/api/staff', 'POST', {
        email: email.trim().toLowerCase(),
        full_name: fullName.trim(),
        assignments: [{ location_id: locationId, role: 'owner', is_default: true }],
      })
      if (!json.success) {
        setError(json.error || 'Could not send the invite.')
        setBusy(false)
        return
      }
      profileId = json.data?.id || null
      if (orgAdmin) setInvitedProfileId(profileId)
    }
    if (orgAdmin) {
      const grant = await grantOrgAdmin(profileId)
      if (!grant.success) {
        setError(
          `Invite sent, but the organisation admin grant failed: ${grant.error || 'unknown error'}. ` +
          'Retry here, or grant it later from Settings → Staff → the owner → Organisation admin.'
        )
        setBusy(false)
        return
      }
    }
    onDone()
  }

  return (
    <FormSection
      title="Invite the owner"
      hint="They get an email invite and set their own password. Owners manage their studio's staff, settings and branding themselves."
    >
      <form onSubmit={submit} className="space-y-4">
        {error && <NoteStrip>{error}</NoteStrip>}
        <Line id="full-name" label="Full name" value={fullName} onChange={(e) => setFullName(e.target.value)} required disabled={!!invitedProfileId} />
        <Line id="email" label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required disabled={!!invitedProfileId} />
        <SwitchRow
          label="Organisation admin (billing, email domain, API keys)"
          hint="Owner at every studio of the organisation. Needed to set up the sending domain and API keys."
          checked={orgAdmin}
          onChange={setOrgAdmin}
          disabled={!!invitedProfileId}
        />
        <Buttons busy={busy}>{invitedProfileId ? 'Retry grant' : 'Send invite'}</Buttons>
      </form>
    </FormSection>
  )
}

function BrandingStep({ orgId, onDone, onSkip }) {
  const [companyName, setCompanyName] = useState('')
  const [logoUrl, setLogoUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const json = await postJson('/api/settings/org-branding', 'PUT', {
      organization_id: orgId,
      company_name: companyName.trim() || null,
      logo_url: logoUrl.trim() || null,
    })
    if (!json.success) {
      setError(json.error || 'Could not save branding.')
      setBusy(false)
      return
    }
    onDone()
  }

  return (
    <FormSection
      title="Branding defaults"
      hint="The name and logo every studio uses until it sets its own. The owner can change them later."
    >
      <form onSubmit={submit} className="space-y-4">
        {error && <NoteStrip>{error}</NoteStrip>}
        <Line id="display-name" label="Display name" value={companyName} onChange={(e) => setCompanyName(e.target.value)} placeholder="FitCo" />
        <Line id="logo-url" label="Logo URL" type="url" value={logoUrl} onChange={(e) => setLogoUrl(e.target.value)} placeholder="https://…/logo.png" />
        <Buttons busy={busy} onSkip={onSkip}>Save branding</Buttons>
      </form>
    </FormSection>
  )
}

function DomainStep({ orgId, onDone, onSkip }) {
  const [hostname, setHostname] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const json = await postJson('/api/admin/tenant-domains', 'POST', {
      hostname: hostname.trim().toLowerCase(),
      organization_id: orgId,
    })
    if (!json.success) {
      setError(json.error || 'Could not register the hostname.')
      setBusy(false)
      return
    }
    onDone()
  }

  return (
    <FormSection
      title="Subdomain"
      hint="The web address starts working as soon as the domain also points at this platform."
    >
      <form onSubmit={submit} className="space-y-4">
        {error && <NoteStrip>{error}</NoteStrip>}
        <Line id="hostname" label="Hostname" value={hostname} onChange={(e) => setHostname(e.target.value)} required placeholder="fitco.un1tdublin.com" />
        <Buttons busy={busy} onSkip={onSkip}>Register hostname</Buttons>
      </form>
    </FormSection>
  )
}

function DoneStep({ orgId }) {
  return (
    <FormSection title="Tenant created" hint="What usually comes next, in order:">
      <ul className="space-y-3 text-sm text-un1t-subtle">
        <li>
          <Link href="/settings/integrations-hub" className={STEP_LINK}>Connect integrations</Link>
          <span className="block">Glofox, WhatsApp, Instagram, Xero and Meta ads.</span>
        </li>
        <li>
          {/* W1.E1 — the drill-in PINS plans per location; /admin/plans only edits the catalogue. */}
          <Link href={tenantPlansHref(orgId)} className={STEP_LINK}>Assign a plan</Link>
          <span className="block">A tier and any add-ons for each location. The sending domain comes with a plan that includes email marketing.</span>
        </li>
        <li>
          <Link href="/settings/usage" className={STEP_LINK}>Set usage hard caps</Link>
          <span className="block">Optional monthly limits on AI spend and emails.</span>
        </li>
        <li>
          <Link href="/admin/health" className={STEP_LINK}>Watch tenant health</Link>
          <span className="block">Jobs, connections and spend for each location.</span>
        </li>
      </ul>
      <div className="flex flex-wrap gap-2">
        <Link href="/admin/matrix" className={buttonClasses()}>Open platform admin</Link>
        <Link href="/admin/tenants/new" className={buttonClasses({ variant: 'ghost' })}>Create another tenant</Link>
      </div>
      {orgId && <p className="text-sm text-un1t-subtle">Organisation id: {orgId}</p>}
    </FormSection>
  )
}

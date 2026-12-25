'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { createBrowserClient } from '@/lib/supabase'
import { PLATFORM_TZ } from '@shared/zoned-time'
import { Button, Field } from '@/components/ui'
import FormSection from '@/components/FormSection'
import NoteStrip from '@/components/NoteStrip'
import { INPUT, TEXT_LINK } from '@/components/field-classes'
import { FormGroup } from '@/components/staff-form/FormMenu'
import { FULL, HINT, ON_CARD, SwitchRow, TextField } from '@/components/staff-form/parts'
import { NO_ANSWER } from '@/components/location-settings/save'
import TimezoneSelect from '@/components/settings/TimezoneSelect'
import TimezoneChangeDialog from '@/components/settings/TimezoneChangeDialog'
import { COUNTRY_OPTIONS, browserZone, countryZoneMismatch, zoneOffsetLabel } from '@/lib/timezone-options'

export default function LocationForm({ location, callerRole = 'owner', organizations = [], organizationsLoadFailed = false, showEmailTab = false }) {
  const router = useRouter()
  const isEditing = !!location
  // SETTINGS.1 — Integration configs (UniFi, Sensibo, Glofox) used
  // to live in this form. They moved into per-provider integration tabs,
  // hosted in the Integrations hub's Manage drawer since INTEGONE.1;
  // callerRole is no longer read here.
  // mig 034's DB-side trigger remains the security backstop for any
  // settings.unifi write made from those tabs.
  void callerRole

  const [name, setName] = useState(location?.name || '')
  const [address, setAddress] = useState(location?.address || '')
  const [phone, setPhone] = useState(location?.phone || '')
  const [email, setEmail] = useState(location?.email || '')
  // TZ.2 — creation: the zone is REQUIRED and pre-filled from the creating
  // browser's zone (D8), shown next to the country. Edit: shown read-only;
  // no client may write locations.timezone since mig 719. TZ.3: "Change
  // timezone" opens <TimezoneChangeDialog>, which runs the preflight and
  // saves through PUT /api/locations/[id]/timezone (D2 = A: any time, with
  // the counts shown and the location name typed to confirm).
  const [timezone, setTimezone] = useState(location?.timezone || PLATFORM_TZ)
  const [changingTimezone, setChangingTimezone] = useState(false)
  const [timezoneNotice, setTimezoneNotice] = useState(null)
  const timezoneTouched = useRef(false)
  useEffect(() => {
    if (isEditing || timezoneTouched.current) return
    const zone = browserZone()
    if (zone) setTimezone(zone)
  }, [isEditing])
  const [country, setCountry] = useState(location?.country || 'IE')
  const [active, setActive] = useState(location?.active !== false)
  // Organization (mig 079) — required for new locations. Shown read-only
  // when editing because moving a location between orgs is rare and
  // risky (would change RLS visibility for every member at the
  // destination org). If a real cross-org move is needed, do it via
  // SQL with intent.
  const [organizationId, setOrganizationId] = useState(
    location?.organization_id || (organizations[0]?.id ?? '')
  )

  // Roster v2 phase 4 — monthly contractor labour budget (mig 071).
  // Stored as numeric euros; null = not configured. FTE labour
  // is NOT counted against this — only contractor hours × rate.
  const [contractorBudget, setContractorBudget] = useState(
    location?.monthly_contractor_budget_eur != null ? String(location.monthly_contractor_budget_eur) : ''
  )

  // INVOICES.1 — local part of the per-location invoice forwarding
  // address. Empty = inbound ingest off. DB CHECK enforces the slug
  // regex (`^[a-z0-9][a-z0-9-]{1,40}$`); we mirror it client-side
  // for a nicer error and to keep the input feedback immediate.
  const [invoicesInboundSlug, setInvoicesInboundSlug] = useState(
    location?.invoices_inbound_slug || ''
  )
  const INVOICE_SLUG_RE = /^[a-z0-9][a-z0-9-]{1,40}$/
  const invoiceSlugInvalid = invoicesInboundSlug.length > 0 && !INVOICE_SLUG_RE.test(invoicesInboundSlug)

  // EMAIL-MAILBOX-ADMIN.1 — the "Email Inbox / Reply-To" field that used to
  // live here is GONE. It wrote locations.email_inbox_reply_to, which mig 485
  // deprecated in favour of email_mailboxes: a studio has many accounts now
  // (studio@, accounts@, sales@), each separately permissioned, and a single
  // text input cannot express that. Worse, it still LOOKED authoritative —
  // editing it implied you were changing where mail routes, which it no
  // longer does (the inbound webhook resolves the recipient against
  // email_mailboxes and dead-letters on no match). The replacement is the
  // Email tab on this page (<EmailMailboxesCard>). The column stays on disk,
  // read-only, per the deprecated-column convention.

  // SETTINGS.1 — Glofox / UniFi / Sensibo / AC are their own
  // integration tabs (hosted in the Integrations hub's Manage drawer since
  // INTEGONE.1). Their state + save logic lives in the per-tab components;
  // LocationForm covers only the per-location identity + budget fields.

  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)

  async function handleSubmit(e) {
    e.preventDefault()
    setSaving(true)
    setError(null)

    const db = createBrowserClient()
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')

    // mig 079 — every location must belong to an organization. The
    // dropdown is required for new locations; for edits it's read-only
    // and we fall back to the existing value.
    if (!isEditing && !organizationId) {
      setError('Pick an organisation for this studio.')
      setSaving(false)
      return
    }
    if (invoiceSlugInvalid) {
      setError('The invoice forwarding name must be 2 to 41 characters: lowercase letters, digits and hyphens, starting with a letter or digit.')
      setSaving(false)
      return
    }
    // Shared field normalisation (create + edit).
    // mig 071 — null = not configured (summary panel shows total spend
    // without an over/under chip). 0 IS valid and means "no contractor
    // labour allowed", which the panel treats as "always over budget".
    const contractorBudgetValue = contractorBudget.trim() === ''
      ? null
      : (Number.isFinite(Number(contractorBudget)) ? Number(contractorBudget) : null)
    // INVOICES.1 — null = inbound invoice ingest disabled.
    const invoicesSlugValue = invoicesInboundSlug.trim() === '' ? null : invoicesInboundSlug.trim()

    if (isEditing) {
      // Edits stay browser-side (RLS-checked). SETTINGS.1 —
      // sensibo/glofox/unifi slices are owned by the per-tab
      // Integrations save endpoints; untouched columns are left alone.
      const payload = {
        name,
        slug,
        address: address || null,
        phone: phone || null,
        email: email || null,
        // TZ.2 — timezone is DELIBERATELY absent: mig 719 revoked the client
        // UPDATE on it, and naming it here would fail the WHOLE update (42501).
        country,
        active,
        // SECFIX.3b — organization_id is NOT sent: the org is read-only here,
        // and mig 648 grants no client UPDATE on it (locations_upd would
        // otherwise let an owner re-parent a studio into another org).
        monthly_contractor_budget_eur: contractorBudgetValue,
        invoices_inbound_slug: invoicesSlugValue,
        // email_inbox_reply_to is DELIBERATELY absent — deprecated by mig 485
        // and superseded by email_mailboxes (the Email tab). Omitting the key
        // leaves the existing value untouched rather than nulling it.
        updated_at: new Date().toISOString(),
      }
      // SECFIX.3b — name the returned column: mig 648 column-grants SELECT on
      // locations, and a bare .select() (every column) would fail WHOLE (42501)
      // after the row had already been updated. .single() still turns "0 rows
      // updated" (RLS) into an error.
      const result = await db.from('locations').update(payload).eq('id', location.id).select('id').single()
      if (result.error) {
        // status 0: the browser never got an answer.
        setError(result.status === 0 ? NO_ANSWER : result.error.message)
        setSaving(false)
        return
      }
    } else {
      // SAAS4-W0.1 — creation goes through POST /api/locations so the
      // server seeds the per-location defaults (FUNNEL.1 pipeline
      // stages from the classifier SSOT). The old browser-side insert
      // seeded a stale pre-FUNNEL taxonomy that broke classification
      // for any location created after mig 350.
      let json
      try {
        const res = await fetch('/api/locations', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name,
            organization_id: organizationId,
            address: address || null,
            phone: phone || null,
            email: email || null,
            timezone,
            country,
            active,
            monthly_contractor_budget_eur: contractorBudgetValue,
            invoices_inbound_slug: invoicesSlugValue,
            // No email_inbox_reply_to: a new studio's inbound address is an
            // email_mailboxes row now, added from the Email tab once the
            // location exists.
          }),
        })
        json = await res.json()
      } catch {
        json = { success: false, error: 'No answer came back, so this studio may or may not have been created. Look for it in Settings before you try again. Everything you typed is still here.' }
      }
      if (!json.success) {
        setError(json.error || 'Could not create the studio.')
        setSaving(false)
        return
      }
    }

    router.push('/settings')
    router.refresh()
  }

  function handleTimezoneChanged(data) {
    setChangingTimezone(false)
    if (!data?.changed) return
    setTimezone(data.timezone)
    setTimezoneNotice(timezoneChangeNotice(data))
    router.refresh()
  }

  return (
    <>
    <form onSubmit={handleSubmit} className="space-y-6">
      <FormGroup id="studio-details" label="Studio details">
        <FormSection title="Studio details">
          {/* Organization picker (mig 079). Required when creating; read-only when editing. */}
          {organizationsLoadFailed && (
            <NoteStrip>
              {isEditing
                ? 'Could not load the name of this studio’s organisation. The rest of the form is not affected.'
                : 'Could not load the organisations, and a new studio must belong to one. Reload before adding it.'}
            </NoteStrip>
          )}
          {organizations.length > 0 && (isEditing ? (
            <div>
              <p className="text-sm font-medium text-un1t-text green:text-[15px] green:font-semibold">Organisation</p>
              <p className="mt-1 text-sm text-un1t-text">
                {organizations.find(o => o.id === location?.organization_id)?.name || 'Not set'}
              </p>
              <p className={`mt-0.5 ${HINT}`}>This cannot be changed here. Moving a studio to another organisation is rare and is done by hand.</p>
            </div>
          ) : (
            <Field id="studio-organisation" label="Organisation" required>
              {(control) => (
                <select {...control} required value={organizationId} onChange={e => setOrganizationId(e.target.value)} className={FULL}>
                  <option value="">Pick an organisation…</option>
                  {organizations.map(o => (
                    <option key={o.id} value={o.id}>{o.name}</option>
                  ))}
                </select>
              )}
            </Field>
          ))}

          <TextField id="studio-name" label="Name" required value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Dublin City" />
          <TextField id="studio-address" label="Address" value={address} onChange={e => setAddress(e.target.value)} placeholder="123 Example St, Dublin 2" />

          <div className="grid gap-4 sm:grid-cols-2">
            <TextField id="studio-phone" label="Phone" value={phone} onChange={e => setPhone(e.target.value)} placeholder="+353 1 234 5678" />
            <TextField id="studio-email" label="Email" type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="info@yourgym.com" />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              id="studio-country"
              label="Country"
              hint="Decides the public holidays shown on the schedule. Every country here has its holidays built in through 2030."
            >
              {(control) => (
                <select {...control} value={country} onChange={e => setCountry(e.target.value)} className={FULL}>
                  {COUNTRY_OPTIONS.map(c => <option key={c.code} value={c.code}>{c.label}</option>)}
                </select>
              )}
            </Field>
            {isEditing ? (
              <TimezoneReadOnly
                timezone={timezone}
                country={country}
                notice={timezoneNotice}
                onChangeClick={() => { setTimezoneNotice(null); setChangingTimezone(true) }}
              />
            ) : (
              <TimezoneSelect
                value={timezone}
                country={country}
                onChange={z => { timezoneTouched.current = true; setTimezone(z) }}
              />
            )}
          </div>

          {isEditing && (
            <div className="border-t border-un1t-border pt-2">
              <SwitchRow label="Active" name="Studio is active" checked={active} onChange={setActive} />
            </div>
          )}
        </FormSection>
      </FormGroup>

      {/* Roster v2 phase 4 — Monthly contractor labour budget (mig 071).
          FTE labour is sunk cost and doesn't count; this ceiling
          tracks contractor hours × hourly_rate for the month. */}
      <FormGroup id="studio-budget" label="Coaching budget">
        <FormSection
          title="Coaching budget"
          hint={<>A monthly limit in euro for <strong>contractor</strong> hours at this studio. Full-time coaches do not count against it. Leave it blank if you do not want to track a budget: the schedule summary still shows the total spent.</>}
        >
          <Field
            id="studio-contractor-budget"
            label="Monthly contractor budget (€)"
            hint="A roster that goes over this needs an owner to approve or confirm it before it is published."
          >
            {(control) => (
              <input
                {...control} type="number" min={0} step={50} value={contractorBudget}
                onChange={e => setContractorBudget(e.target.value)} placeholder="e.g. 2500" className={`${INPUT} block w-48`}
              />
            )}
          </Field>
        </FormSection>
      </FormGroup>

      {/* INVOICES.1 — Dext-style inbound invoice ingest. Slug must
          be unique across all locations (partial unique index in
          mig 184). Leave blank to disable inbound ingest for this
          studio — the /invoices inbox still works for direct
          uploads but no forwarded email will route here. */}
      <FormGroup id="studio-invoices" label="Invoice forwarding">
        <FormSection
          title="Invoice forwarding"
          hint={(
            <>
              Forward supplier invoices to <span className="break-all font-mono text-un1t-text">{(invoicesInboundSlug || '<name>')}-invoices@mail.un1tdublin.com</span> and
              they land in <a href="/invoices" className={TEXT_LINK}>Invoices</a>, waiting to be checked. No two studios can share a name. Leave it blank to turn this off.
            </>
          )}
        >
          <Field
            id="studio-invoice-name"
            label="Forwarding name"
            hint="Lowercase letters, digits and hyphens only."
            error={invoiceSlugInvalid ? 'Must be 2 to 41 characters, start with a letter or digit, lowercase only.' : undefined}
          >
            {(control) => (
              <input
                {...control} type="text" value={invoicesInboundSlug}
                onChange={e => setInvoicesInboundSlug(e.target.value.toLowerCase())}
                placeholder="e.g. dublin-city" className={`${INPUT} block w-full max-w-xs`}
              />
            )}
          </Field>
        </FormSection>
      </FormGroup>

      {/* EMAIL-MAILBOX-ADMIN.1 — the single "Email Inbox / Reply-To" field
          that used to sit here is gone; a studio has many accounts now, each
          separately permissioned. Pointer, not a form: the editor lives under
          Email accounts on this page, which is master/owner-gated. */}
      {isEditing && showEmailTab && (
        <p className={HINT}>
          The addresses this studio receives mail at, and who may read each one, are under{' '}
          <a href="?section=email" className={TEXT_LINK}>Email accounts</a>. A studio can have several (studio@, accounts@,
          sales@). The default one is the Reply-To on campaign and marketing sends.
        </p>
      )}

      <div className="sticky bottom-0 z-10 space-y-3 border-t border-un1t-border bg-un1t-bg py-3">
        {error && <NoteStrip>{error}</NoteStrip>}
        <div className="flex flex-wrap gap-3">
          <Button
            type="submit" loading={saving} disabled={!isEditing && organizationsLoadFailed}
            className="max-md:min-h-[44px] max-md:flex-1"
          >
            {isEditing ? 'Update studio' : 'Create studio'}
          </Button>
          <Button type="button" variant="secondary" className="max-md:min-h-[44px]" onClick={() => router.push('/settings')}>
            Cancel
          </Button>
        </div>
      </div>
    </form>
    {/* TZ.3 — outside the <form>: the dialog has its own form, and nested
        forms are invalid. Mounted only while open, so each opening runs a
        fresh preflight. The name to type is the SAVED one (the server checks
        against the row, not an unsaved edit). */}
    {isEditing && changingTimezone && (
      <TimezoneChangeDialog
        location={{ id: location.id, name: location.name, timezone }}
        country={country}
        onClose={() => setChangingTimezone(false)}
        onChanged={handleTimezoneChanged}
      />
    )}
    </>
  )
}

// What to tell the owner after a change (TZ.3). Broadcasts that kept their own
// zone are named; a broadcast follow that failed is said plainly.
function timezoneChangeNotice(data) {
  const parts = [`Timezone changed to ${String(data.timezone).replace(/_/g, ' ')}.`]
  const kept = data.broadcasts?.kept || []
  if (data.warning === 'broadcasts_not_followed') {
    parts.push('Some WhatsApp drip broadcasts could not be moved to the new timezone. Check their send windows.')
  }
  if (kept.length > 0) {
    const who = kept.length === 1 ? 'One broadcast keeps its' : `${kept.length} broadcasts keep their`
    parts.push(`${who} own timezone: ${kept.map((b) => b.name || 'Untitled').join(', ')}.`)
  }
  return parts.join(' ')
}

// TZ.2 — an existing location's zone, read-only here. TZ.3: the button opens
// the change dialog (preflight, typed-name confirm, service-role route), so no
// path saves a zone unvalidated.
function TimezoneReadOnly({ timezone, country, notice, onChangeClick }) {
  const offset = zoneOffsetLabel(timezone)
  const hint = countryZoneMismatch(country, timezone)
  return (
    <div className="space-y-1.5">
      <p className="text-sm font-medium text-un1t-text green:text-[15px] green:font-semibold">Timezone</p>
      <div aria-label="Timezone" className="text-sm text-un1t-text">
        {timezone.replace(/_/g, ' ')}{offset ? ` (${offset})` : ''}
      </div>
      <Button type="button" variant="secondary" size="sm" className={ON_CARD} onClick={onChangeClick}>Change timezone</Button>
      {notice && <p role="status" className={HINT}>{notice}</p>}
      {hint && <p role="status" className="text-sm text-tone-apricot-ink">{hint}</p>}
    </div>
  )
}

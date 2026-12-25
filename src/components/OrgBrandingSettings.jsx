'use client'

import { useState } from 'react'
import { TextField } from './staff-form/parts'
import { SaveRow, SettingSection } from './location-settings/parts'
import { sendSave, useSavedFlash, useStored } from './location-settings/save'

// Organisation-level branding default (mig 317). The company name set here is
// inherited by every location in the org that has not set its own (see
// getLocationBranding). Logo/favicon inheritance is supported by the resolver
// and API, but uploaded per-location for now. Owner-of-org or master only —
// the PUT route is the authority; a non-owner simply gets a 403 on save.
export default function OrgBrandingSettings({ orgId, orgName }) {
  const [companyName, setCompanyName] = useState('')
  // W1.B1 — the short wordmark used in product names (org_settings.short_name).
  const [shortName, setShortName] = useState('')
  // SAAS4-C2 — tenant legal identity for their hosted privacy notice.
  const [legalEntityName, setLegalEntityName] = useState('')
  const [legalTradingName, setLegalTradingName] = useState('')
  const [legalAddress, setLegalAddress] = useState('')
  const [privacyEmail, setPrivacyEmail] = useState('')
  const [saving, setSaving] = useState(false)
  const [saved, flashSaved] = useSavedFlash()
  const [error, setError] = useState(null)

  // One save writes all six, so nothing can be saved until they have been read.
  const [state, reload, reason] = useStored(`/api/settings/org-branding?organization_id=${orgId}`, (data) => {
    if (!data) return
    setCompanyName(data.company_name || '')
    setShortName(data.short_name || '')
    setLegalEntityName(data.legal_entity_name || '')
    setLegalTradingName(data.legal_trading_name || '')
    setLegalAddress(data.legal_address || '')
    setPrivacyEmail(data.privacy_contact_email || '')
  })

  async function handleSave() {
    setSaving(true)
    setError(null)
    const { error: problem } = await sendSave('/api/settings/org-branding', {
      organization_id: orgId,
      company_name: companyName || null,
      short_name: shortName.trim() || null,
      legal_entity_name: legalEntityName.trim() || null,
      legal_trading_name: legalTradingName.trim() || null,
      legal_address: legalAddress.trim() || null,
      privacy_contact_email: privacyEmail.trim().toLowerCase() || null,
    })
    setSaving(false)
    if (problem) { setError(problem); return }
    flashSaved()
  }

  return (
    <SettingSection
      title={orgName ? `Organisation defaults: ${orgName}` : 'Organisation defaults'}
      hint="Used by every studio in this organisation, not only this one."
      state={state} what="the organisation defaults" onRetry={reload} reason={reason}
    >
      <TextField
        id="org-name" label="Organisation name" value={companyName} onChange={e => setCompanyName(e.target.value)} placeholder="Organisation name"
        hint="Every studio that has not set its own name below uses this one. It appears in customer messages (WhatsApp, Mia, win-backs)."
      />
      {/* W1.B1 — the short wordmark product names are built from. The org
          brand above may read "Example Gym Dublin" while the product stays
          "Example Gym Points"; blank = use the brand name. */}
      <TextField
        id="org-short-name" label="Short brand name" value={shortName} maxLength={40} onChange={e => setShortName(e.target.value)} placeholder="Short name"
        hint="Used in product names: the short name followed by “Points” and “HR”. Leave blank to use the organisation name above."
      />

      {/* SAAS4-C2 — tenant legal identity for the privacy notice served on
          this org's own hostname. Entity name + privacy email must BOTH be
          set before the tenant-entity notice renders; until then the
          platform copy is served. */}
      <fieldset className="space-y-4 border-t border-un1t-border pt-4">
        <legend className="sr-only">Legal identity for the privacy notice</legend>
        <div>
          <h3 className="text-sm font-semibold text-un1t-text green:text-base">Legal identity for the privacy notice</h3>
          <p className="mt-0.5 max-w-prose text-sm text-un1t-subtle">
            Shown as the data controller on the privacy policy at this organisation&rsquo;s own domain.
            The notice only switches from the platform default once the registered name and the privacy
            email are both set.
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField id="org-legal-name" label="Registered company name" value={legalEntityName} onChange={e => setLegalEntityName(e.target.value)} placeholder="e.g. FitCo Ltd" />
          <TextField id="org-trading-name" label="Trading name (optional)" value={legalTradingName} onChange={e => setLegalTradingName(e.target.value)} />
          <TextField id="org-legal-address" label="Registered address (optional)" value={legalAddress} onChange={e => setLegalAddress(e.target.value)} />
          <TextField id="org-privacy-email" type="email" label="Privacy email" value={privacyEmail} onChange={e => setPrivacyEmail(e.target.value)} placeholder="privacy@yourgym.ie" />
        </div>
      </fieldset>

      <SaveRow label="Save organisation defaults" error={error} saving={saving} saved={saved} onSave={handleSave} />
    </SettingSection>
  )
}

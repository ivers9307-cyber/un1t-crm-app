'use client'

// INTEG-B3 — the multi-step email-domain wizard on /settings/email-domain.
// Server-per-tenant sending domain. Steps flow off the redacted status
// payload from GET/POST /api/settings/email-domain:
//   1. add-on gate / upsell   — plan doesn't include custom_email_domain
//   2. enter domain            — status 'not_configured'
//   3. DNS records + verify    — status 'pending' / 'verifying' / 'failed'
//   4. live                    — status 'live'
// The server token is NEVER part of the payload — this component only ever
// sees the DNS records + verification booleans.

import { useState } from 'react'
import Link from 'next/link'
import { Check, Copy } from 'lucide-react'
import { Button, Field, Tag } from '@/components/ui'
import FormSection from '@/components/FormSection'
import NoteStrip from '@/components/NoteStrip'
import { TEXT_LINK } from '@/components/field-classes'
import { FULL, HINT, ON_CARD, TextField, WARN_BOX } from '@/components/staff-form/parts'
import { tenantPlansHref } from '@/lib/tenant-wizard'

const STATUS_TAG = {
  live: { label: 'Live', tone: 'mint' },
  verifying: { label: 'Verifying', tone: 'apricot' },
  pending: { label: 'Pending', tone: 'apricot' },
  failed: { label: 'Failed', tone: 'rose' },
  disabled: { label: 'Disabled', tone: 'neutral' },
  not_configured: { label: 'Not set up', tone: 'neutral' },
}

function orgQuery(organizationId) {
  return organizationId ? `?organization_id=${encodeURIComponent(organizationId)}` : ''
}

function CopyButton({ value, what }) {
  const [copied, setCopied] = useState(false)
  return (
    <Button
      type="button"
      variant="secondary"
      size="sm"
      icon={copied ? Check : Copy}
      className={`shrink-0 ${ON_CARD}`}
      aria-label={copied ? `Copied ${what}` : `Copy ${what}`}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value)
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        } catch { /* clipboard unavailable */ }
      }}
    >
      {copied ? 'Copied' : 'Copy'}
    </Button>
  )
}

// W1.E1 — `featurePlans` is the catalogue list the page read
// (plansGrantingFeature(db, 'custom_email_domain')): the plans that carry
// the feature, named on the upsell. Optional; [] when the read failed.
export default function EmailDomainWizard({ initialState, organizationId, featurePlans = [] }) {
  const [state, setState] = useState(initialState)
  const [domain, setDomain] = useState('')
  const [fromLocal, setFromLocal] = useState('hello')
  const [fromName, setFromName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const q = orgQuery(organizationId)

  async function post(path, extraBody) {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...(organizationId ? { organization_id: organizationId } : {}), ...(extraBody || {}) }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) {
        setError(json.error || 'Something went wrong.')
        return false
      }
      setState(json.data)
      return true
    } catch {
      setError('No answer came back, so this may or may not have gone through. Everything you typed is still here. Check your connection and reload the page to see before you try again.')
      return false
    } finally {
      setBusy(false)
    }
  }

  // ── 1. Not configured on this deployment (no account token) ────────
  // W1.E1 — say WHAT is missing and WHO fixes it: the platform-level
  // Postmark account token (env POSTMARK_ACCOUNT_TOKEN, Repset's, never
  // the tenant's). Documented in docs/architecture/INTEGRATIONS.md.
  if (!state.account_configured) {
    return (
      <FormSection title="Not available on this deployment yet">
        <p className={`max-w-prose ${HINT}`}>
          Platform Postmark account token is not configured: ask Repset support to enable tenant sending
          domains on this deployment. Nothing on your side is missing.
        </p>
      </FormSection>
    )
  }

  // ── 2. Plan gate / upsell ──────────────────────────────────────────
  // W1.E1 — the sending domain is a PAID plan feature (decision 1): it
  // comes with the plan that opens email marketing. Name the plan(s) that
  // carry it and who pins one (a plan is pinned per location by master on
  // /admin/tenants/<org>). Master sees the pin link; an org admin asks.
  if (!state.addon_active) {
    const plans = Array.isArray(featurePlans) ? featurePlans : []
    return (
      <FormSection title="Your own sending domain">
        <p className={`max-w-prose ${HINT}`}>
          Send from your own verified domain (e.g. hello@mail.yourgym.com) on a dedicated Postmark
          server, with your own sender reputation, streams and analytics, separate from every other
          tenant.
        </p>
        <p className={`max-w-prose ${HINT}`}>
          Comes with the plan that includes email marketing: ask your account manager to pin it to one
          of your locations. Until then your email sends from the shared platform address.
        </p>
        {plans.length > 0 && (
          <ul className="space-y-2 text-sm">
            {plans.map((p) => (
              <li key={p.id} className="flex items-center gap-2">
                <span className="font-medium text-un1t-text">{p.name}</span>
                <Tag tone="plum">{p.kind === 'addon' ? 'add-on' : 'plan'}</Tag>
              </li>
            ))}
          </ul>
        )}
        {organizationId && (
          <Link href={tenantPlansHref(organizationId)} className={`text-sm ${TEXT_LINK}`}>
            Pin a plan for this organisation
          </Link>
        )}
      </FormSection>
    )
  }

  const status = STATUS_TAG[state.status] || STATUS_TAG.not_configured

  // ── 3. Enter domain (not yet provisioned) ──────────────────────────
  // Also when a server exists but no domain was ever attached (a first
  // attempt that failed after creating the server, e.g. Postmark's "Domain
  // already exists"): without the form there is nothing to verify and no way
  // to retry. POST reuses the server and only attaches the domain.
  const noDomainYet = state.status === 'not_configured' || !state.sending_domain
  if (noDomainYet) {
    return (
      <FormSection
        title="Set up your sending domain"
        hint={<>Enter a subdomain you control, like <code className="text-un1t-text">mail.yourgym.com</code>, so it can&apos;t clash with your website records. We&apos;ll create your dedicated mail server and give you the DNS records to add.</>}
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault()
            await post(`/api/settings/email-domain`, {
              domain: domain.trim(),
              from_local: fromLocal.trim() || 'hello',
              from_name: fromName.trim() || undefined,
            })
          }}
          className="max-w-lg space-y-4"
        >
          <TextField id="domain-name" label="Sending domain" value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="mail.yourgym.com" required />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="domain-from-local" label="From address (the part before the @)">
              {(control) => <input {...control} type="text" value={fromLocal} onChange={(e) => setFromLocal(e.target.value)} placeholder="hello" className={FULL} />}
            </Field>
            <Field id="domain-from-name" label="From name (optional)">
              {(control) => <input {...control} type="text" value={fromName} onChange={(e) => setFromName(e.target.value)} placeholder="Your Gym" className={FULL} />}
            </Field>
          </div>
          {domain.trim() && (
            <p className={`break-words ${HINT}`}>
              Mail will send from{' '}
              <code className="text-un1t-text">{(fromLocal.trim() || 'hello')}@{domain.trim()}</code>.
            </p>
          )}
          {!error && state.status !== 'not_configured' && state.last_error && (
            <NoteStrip>The last attempt did not finish: {state.last_error} Enter the domain again to retry.</NoteStrip>
          )}
          {error && <NoteStrip>{error}</NoteStrip>}
          <Button type="submit" loading={busy} disabled={!domain.trim()} className="max-md:min-h-[44px]">Create sending domain</Button>
        </form>
      </FormSection>
    )
  }

  // ── 4. Live state ──────────────────────────────────────────────────
  const isLive = state.status === 'live'

  return (
    <div className="space-y-5">
      <FormSection title={<span className="break-all">{state.sending_domain}</span>} action={<Tag tone={status.tone}>{status.label}</Tag>}>
        {state.from_email && (
          <p className={`break-words ${HINT}`}>
            From <code className="text-un1t-text">{state.from_name ? `${state.from_name} <${state.from_email}>` : state.from_email}</code>
          </p>
        )}
        {state.last_error && <NoteStrip>{state.last_error}</NoteStrip>}
        {isLive ? (
          <p className="rounded-lg bg-tone-mint px-3 py-2 text-sm text-tone-mint-ink">
            Your domain is verified and live. All of your organisation&apos;s email now sends from
            your own domain on your dedicated mail server.
          </p>
        ) : (
          <p className={WARN_BOX}>
            Add these records to your domain&apos;s DNS at your registrar, then click Verify. DNS changes
            take a few minutes to spread, occasionally up to an hour. Your mail keeps sending from the
            shared domain until this one is verified.
          </p>
        )}
      </FormSection>

      <FormSection title="DNS records">
        <div className="divide-y divide-un1t-border border-t border-un1t-border">
          {(state.records || []).map((rec) => {
            const verified = rec.purpose === 'DKIM' ? state.dkim_verified : state.return_path_verified
            return (
              <div key={rec.purpose} className="space-y-3 py-4 last:pb-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-semibold text-un1t-text">{rec.purpose}</h3>
                  <Tag tone="neutral">{rec.type}</Tag>
                  <span className="ml-auto"><Tag tone={verified ? 'mint' : 'apricot'}>{verified ? 'Verified' : 'Pending'}</Tag></span>
                </div>
                {[['Name / host', rec.name, 'name'], ['Value', rec.value, 'value']].map(([label, value, what]) => (
                  <div key={what} className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className={HINT}>{label}</p>
                      <code className="break-all text-sm text-un1t-text">{value}</code>
                    </div>
                    <CopyButton value={value} what={`the ${rec.purpose} ${what}`} />
                  </div>
                ))}
              </div>
            )
          })}
          {(!state.records || state.records.length === 0) && <p className={`pt-4 ${HINT}`}>No DNS records to show yet.</p>}
        </div>
      </FormSection>

      {error && <NoteStrip>{error}</NoteStrip>}

      <Button type="button" onClick={() => post(`/api/settings/email-domain/verify`)} loading={busy} className="max-md:min-h-[44px]">
        {isLive ? 'Re-check DNS' : 'Verify'}
      </Button>
    </div>
  )
}

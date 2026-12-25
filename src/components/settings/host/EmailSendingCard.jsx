'use client'

// "Email sending" (HOST-EMAIL.2) — provision the host's dedicated Postmark
// sending domain (<label>.mail.un1tdublin.com), show the DKIM/Return-Path
// DNS records to add to the un1tdublin.com zone, re-check verification, and
// (once verified) offer the per-host kill switch. Backed by
// POST /api/hosts/[id]/email-domain (+ /verify) — the provision route is
// idempotent, so a provisioned host's mount-fetch is a plain state read.
import { useState, useEffect, useCallback } from 'react'
import { RefreshCw, Mail } from 'lucide-react'
import { Button, Field, Loading, Tag } from '@/components/ui'
import FormSection from '@/components/FormSection'
import NoteStrip from '@/components/NoteStrip'
import LoadProblem from '@/components/maintenance/LoadProblem'
import { readProblem } from '@/components/money/answers'
import { useAsk } from '@/components/use-ask'
// Pure label sanitizer shared with the provisioning route — no server-only
// imports in that module, so the client bundle can reuse it for the hint.
import { sanitizeDomainLabel } from '@/lib/postmark-domains'
import { send, problem } from './requests'
import { ACTIONS, CardButton, CopyValue, FULL, Note } from './parts'
import CampaignBackfill from './CampaignBackfill'

export default function EmailSendingCard({ hostId, host, canBackfill = false }) {
  const [provisioned, setProvisioned] = useState(!!host?.postmark_domain_id)
  const [state, setState] = useState(null) // { domain, sender_email, sender_name, slug, verified, dkim_verified, return_path_verified, records }
  const [stateLoading, setStateLoading] = useState(!!host?.postmark_domain_id)
  const [stateError, setStateError] = useState(null)
  const [label, setLabel] = useState(sanitizeDomainLabel(host?.name || ''))
  const [senderName, setSenderName] = useState(host?.sender_name || host?.name || '')
  const [provisioning, setProvisioning] = useState(false)
  const [verifying, setVerifying] = useState(false)
  const [disabling, setDisabling] = useState(false)
  const [error, setError] = useState(null)
  const [copiedKey, setCopiedKey] = useState(null)
  const [ask, askDialog] = useAsk()

  // The idempotent provision POST doubles as the state read for an
  // already-provisioned host — one call returns domain + records + flags.
  const fetchState = useCallback(async () => {
    setStateLoading(true)
    setStateError(null)
    setError(null)
    try {
      setState(await send(`/api/hosts/${hostId}/email-domain`))
      setProvisioned(true)
    } catch (e) {
      setStateError(readProblem(e, 'the sending domain'))
    } finally {
      setStateLoading(false)
    }
  }, [hostId])

  useEffect(() => {
    if (host?.postmark_domain_id) fetchState()
    // Keyed on the host row's domain id — runs once per provisioned host.
  }, [host?.postmark_domain_id, fetchState])

  async function provision() {
    if (provisioning) return
    setProvisioning(true)
    setError(null)
    try {
      setState(await send(`/api/hosts/${hostId}/email-domain`, {
        body: {
          ...(label.trim() ? { label: label.trim() } : {}),
          ...(senderName.trim() ? { sender_name: senderName.trim() } : {}),
        },
      }))
      setProvisioned(true)
    } catch (e) {
      setError(problem(e, 'Reload the page to see whether the domain is there before trying again.'))
    } finally {
      setProvisioning(false)
    }
  }

  // verified: false = the kill switch; an empty body = re-check with Postmark.
  const postVerify = (body) => send(`/api/hosts/${hostId}/email-domain/verify`, { body: body || {} })

  async function verify() {
    if (verifying) return
    setVerifying(true)
    setError(null)
    try {
      setState(await postVerify({}))
      setStateError(null)
    } catch (e) {
      setError(problem(e, 'Press Verify again to check.'))
    } finally {
      setVerifying(false)
    }
  }

  async function disableSending() {
    if (disabling) return
    if (!(await ask({
      title: 'Disable sending for this host?',
      body: 'Their campaigns will be blocked until you verify the domain again. DNS records are unaffected.',
      confirmLabel: 'Disable sending',
      danger: true,
    }))) return
    setDisabling(true)
    setError(null)
    try {
      const next = await postVerify({ verified: false })
      // The kill-switch response carries no Postmark record read — keep the
      // records we already have on screen, just flip the flags.
      setState((prev) => ({ ...(prev || {}), ...next, records: prev?.records?.length ? prev.records : next.records }))
    } catch (e) {
      setError(problem(e, 'Reload the page to see whether sending is still on.'))
    } finally {
      setDisabling(false)
    }
  }

  async function copyValue(value) {
    try {
      await navigator.clipboard.writeText(value)
      setCopiedKey(value)
      setTimeout(() => setCopiedKey(null), 2000)
    } catch {
      setError('Could not copy. Select the value and copy it yourself.')
    }
  }

  const verified = !!state?.verified

  return (
    <FormSection title="Email sending">
      {!provisioned ? (
        <>
          <Note>
            Give this host their own sending domain so they can email their
            contact list. The DNS records live in the un1tdublin.com zone:
            you add them after provisioning.
          </Note>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              id="host-email-label"
              label="Subdomain label"
              hint={<span className="break-words">{`Sends from hello@${sanitizeDomainLabel(label) || 'label'}.mail.un1tdublin.com`}</span>}
            >
              {(p) => <input {...p} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="acme-events" className={FULL} />}
            </Field>
            <Field id="host-email-sender-name" label="Sender name" hint="The From name recipients see.">
              {(p) => <input {...p} value={senderName} onChange={(e) => setSenderName(e.target.value)} placeholder={host?.name || 'Acme Events'} className={FULL} />}
            </Field>
          </div>
          <div className={ACTIONS}>
            <Button type="button" icon={Mail} loading={provisioning} onClick={provision}>Provision sending domain</Button>
          </div>
        </>
      ) : stateLoading ? (
        <Loading inline label="Loading sending domain…" />
      ) : (
        <>
          {stateError ? (
            <LoadProblem what="The sending domain could not be read, so it is not known whether sending is on." detail={stateError} onRetry={fetchState} />
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <code className="min-w-0 break-all text-sm text-un1t-text">
                {state?.sender_email || state?.domain || host?.sender_email || host?.sender_domain}
              </code>
              <Tag tone={verified ? 'mint' : 'apricot'}>{verified ? 'Verified, sending enabled' : 'Not verified, sending blocked'}</Tag>
            </div>
          )}

          {(state?.records || []).length > 0 && (
            <div className="space-y-3">
              <Note>Add these records to the un1tdublin.com DNS zone, then press Verify.</Note>
              <div className="divide-y divide-un1t-border border-y border-un1t-border">
                {state.records.map((r) => (
                  <div key={`${r.purpose}-${r.name}`} className="space-y-2 py-3">
                    <p className="text-sm font-medium text-un1t-text">
                      {r.purpose} <span className="font-normal text-un1t-subtle">({r.type})</span>
                    </p>
                    <CopyValue label="Name" value={r.name} copiedKey={copiedKey} onCopy={copyValue} />
                    <CopyValue label="Value" value={r.value} copiedKey={copiedKey} onCopy={copyValue} />
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className={ACTIONS}>
            <CardButton type="button" icon={RefreshCw} loading={verifying} onClick={verify}>Verify</CardButton>
            {verified && (
              <Button type="button" variant="danger" loading={disabling} onClick={disableSending}>Disable sending</Button>
            )}
          </div>
          {state?.slug && <Note>Mailing-list signup page: <code>/h/{state.slug}</code></Note>}
        </>
      )}

      {error && <NoteStrip>{error}</NoteStrip>}

      {/* C18 ORGROLE.1 — the back-fill is an organisation-admin job (its route's
          rule: master or an org_admin grant on the active organisation). It sits
          OUTSIDE the provisioned branch: its precondition is the host's
          campaigns, not a provisioned sending domain (the first host sends from
          an un1tdublin.com address and was never provisioned). */}
      {canBackfill && <CampaignBackfill hostId={hostId} />}
      {askDialog}
    </FormSection>
  )
}

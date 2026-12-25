'use client'

// Whether a host can take payments, and the ways to get them there: Stripe's
// own onboarding, or a link the host opens with no login (EVENTS-HOST.5).
import { useState } from 'react'
import { CreditCard, Check, Minus, RefreshCw, ExternalLink, Link2, Copy, Mail } from 'lucide-react'
import { Button, Tag } from '@/components/ui'
import FormSection from '@/components/FormSection'
import NoteStrip from '@/components/NoteStrip'
import { TEXT_LINK } from '@/components/field-classes'
import { hostCanTakePayments, PROVIDER_STRIPE_CONNECT } from '@/lib/event-hosts'
import { PLATFORM_NAME } from '@/lib/brand-name'
import { send, problem } from './requests'
import { ACTIONS, CardButton, Done, FULL, Note } from './parts'

// One thing Stripe says about the account, in words either way.
function StatusFlag({ ok, yes, no }) {
  return <Tag tone={ok ? 'mint' : 'neutral'} icon={ok ? Check : Minus}>{ok ? yes : no}</Tag>
}

export default function PaymentsCard({ hostId, host, syncHost, syncing, actionError, setActionError }) {
  const [connecting, setConnecting] = useState(false)
  // Self-serve onboarding link the operator sends to the host (EVENTS-HOST.5).
  const [linkLoading, setLinkLoading] = useState(false)
  const [linkUrl, setLinkUrl] = useState(null)
  const [linkError, setLinkError] = useState(null)
  const [copied, setCopied] = useState(false)
  const [sendingLink, setSendingLink] = useState(false)
  const [linkSentTo, setLinkSentTo] = useState(null)

  async function connect() {
    if (connecting) return
    setConnecting(true)
    setActionError(null)
    try {
      const data = await send(`/api/hosts/${hostId}/stripe/connect`)
      if (!data?.url) throw new Error('Stripe gave no address to open. Try again.')
      // Hand the browser to Stripe's hosted onboarding. Stripe returns to
      // /settings/hosts/<id>?stripe=return, which the mount effect syncs.
      window.location.href = data.url
    } catch (err) {
      setActionError(problem(err, 'Reload the page to see whether a Stripe account was made, then try again.'))
      setConnecting(false)
    }
  }

  // Mint the secure self-serve link. The host opens it with no login and
  // connects their own Stripe account; we reveal it for the operator to copy.
  async function getOnboardingLink() {
    if (linkLoading) return
    setLinkLoading(true)
    setLinkError(null)
    setCopied(false)
    try {
      const data = await send(`/api/hosts/${hostId}/onboarding-link`)
      if (!data?.url) throw new Error('No link came back. Try again.')
      setLinkUrl(data.url)
    } catch (err) {
      setLinkError(problem(err, 'Nothing was sent to the host. Press the button again for a link.'))
    } finally {
      setLinkLoading(false)
    }
  }

  async function copyLink() {
    if (!linkUrl) return
    try {
      await navigator.clipboard.writeText(linkUrl)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setLinkError('Could not copy. Select the link and copy it yourself.')
    }
  }

  // Email the onboarding link straight to the host (server mints a fresh token
  // + sends). Only offered when the host has an email on file.
  async function emailOnboardingLink() {
    if (sendingLink) return
    setSendingLink(true)
    setLinkError(null)
    setLinkSentTo(null)
    try {
      const data = await send(`/api/hosts/${hostId}/onboarding-link/send`)
      setLinkSentTo(data?.sentTo || host?.email || 'the host')
      setTimeout(() => setLinkSentTo(null), 4000)
    } catch (err) {
      setLinkError(problem(err, 'Ask the host whether the email came before sending it again.'))
    } finally {
      setSendingLink(false)
    }
  }

  const isStripe = host.payment_provider === PROVIDER_STRIPE_CONNECT
  const ready = hostCanTakePayments(host)
  const hasAccount = !!host.stripe_connected_account_id

  if (!isStripe) {
    return (
      <FormSection title="Payments">
        <Note>This host settles via Revolut (an internal {PLATFORM_NAME} payout route), so no Stripe onboarding is needed.</Note>
      </FormSection>
    )
  }

  return (
    <FormSection title="Payments">
      <div className={`rounded-lg p-3 text-sm ${ready ? 'bg-tone-mint text-tone-mint-ink' : 'bg-tone-apricot text-tone-apricot-ink'}`}>
        <p className="font-semibold">{ready ? 'This host can take payments' : 'Finish Stripe onboarding'}</p>
        <p className="mt-0.5">
          {ready
            ? 'Stripe onboarding is complete. Their events will settle to their connected account, with the booking fee kept per ticket.'
            : hasAccount
              ? 'Stripe still needs more details before this host can take payments. Continue where they left off.'
              : 'Connect this host to Stripe so their event tickets settle to their own account.'}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <StatusFlag ok={!!host.charges_enabled} yes="Charges enabled" no="Charges not enabled" />
        <StatusFlag ok={!!host.payouts_enabled} yes="Payouts enabled" no="Payouts not enabled" />
        <StatusFlag ok={!!host.details_submitted} yes="Details submitted" no="Details not submitted" />
        {hasAccount && (
          <a
            href={`https://dashboard.stripe.com/connect/accounts/${host.stripe_connected_account_id}`}
            target="_blank"
            rel="noopener noreferrer"
            className={`inline-flex items-center gap-1 text-sm max-md:min-h-[44px] ${TEXT_LINK}`}
          >
            View in Stripe <ExternalLink size={14} aria-hidden="true" />
          </a>
        )}
      </div>

      {actionError && <NoteStrip>{actionError}</NoteStrip>}

      {(!ready || hasAccount) && (
        <div className={ACTIONS}>
          {!ready && (
            <Button icon={CreditCard} loading={connecting} onClick={connect}>
              {hasAccount ? 'Continue Stripe onboarding' : 'Connect with Stripe'}
              {!connecting && <ExternalLink size={14} aria-hidden="true" />}
            </Button>
          )}
          {!ready && (
            <CardButton icon={Link2} loading={linkLoading} onClick={getOnboardingLink}>
              Get onboarding link for the host
            </CardButton>
          )}
          {!ready && host?.email && (
            <CardButton icon={Mail} loading={sendingLink} onClick={emailOnboardingLink}>
              Email link to host
            </CardButton>
          )}
          {hasAccount && (
            <CardButton icon={RefreshCw} loading={syncing} onClick={() => syncHost()}>
              Refresh status
            </CardButton>
          )}
        </div>
      )}

      {linkSentTo && <Done>Onboarding link emailed to {linkSentTo}.</Done>}
      {linkError && <NoteStrip>{linkError}</NoteStrip>}

      {linkUrl && (
        <div className="space-y-2 border-t border-un1t-border pt-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <input
              readOnly
              value={linkUrl}
              onFocus={(e) => e.target.select()}
              aria-label="Host onboarding link"
              className={FULL}
            />
            <CardButton icon={copied ? Check : Copy} onClick={copyLink} className="shrink-0">
              {copied ? 'Copied!' : 'Copy'}
            </CardButton>
          </div>
          <Note>Send this to the host. They open it and connect their own Stripe account, with no login needed.</Note>
        </div>
      )}
    </FormSection>
  )
}

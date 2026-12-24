'use client'

// MCP.1 — the browser half of /oauth/consent. Supabase's OAuth server owns the
// authorization request; this talks to it with the signed-in person's session
// (supabase.auth.oauth.*), then sends the browser back to the MCP client with
// the redirect_url Supabase returns.

import { useEffect, useState } from 'react'
import { Check } from 'lucide-react'
import { Button, Loading } from '@/components/ui'
import { SignInHeading, SignInNotice } from '@/components/signin/SignInFrame'
import { createBrowserClient } from '@/lib/supabase'

// Fixed by the MCP.1 brief; shown verbatim next to a disabled Approve.
const REFUSALS = {
  mcp_disabled: 'MCP access is not switched on for your organisation. Ask an organisation admin.',
  mcp_access_permission: 'Ask an admin to switch on Connect an Agent for you.',
}

const CAPABILITIES = [
  'Read your studios’ rota, members and classes',
  'Create shifts, contacts and activities, only where your role allows',
  'Act as you: it sees and does no more than you can',
]

// Dynamic client registration lets anyone register a client called "Claude"
// with their own redirect URI, so the name alone proves nothing: show where
// the browser will be sent. A missing or unparseable URI shows the name alone.
function redirectHost(uri) {
  try {
    return new URL(uri).host || null
  } catch {
    return null
  }
}

/**
 * @param {object} props
 * @param {string} props.authorizationId
 * @param {{ ok: boolean, reason: null | 'mcp_disabled' | 'mcp_access_permission' }} props.eligibility
 * @param {string} [props.personName]
 */
export default function OAuthConsentForm({ authorizationId, eligibility, personName }) {
  // 'loading' | 'ready' | 'redirecting' | 'error'
  const [phase, setPhase] = useState('loading')
  const [details, setDetails] = useState(null)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(null) // null | 'approve' | 'deny'

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const supabase = createBrowserClient()
        const { data, error: err } = await supabase.auth.oauth.getAuthorizationDetails(authorizationId)
        if (cancelled) return
        if (err || !data) {
          setError(err?.message || 'This connection request could not be read. Start again from the app.')
          setPhase('error')
          return
        }
        // No authorization_id in the reply: this client is already approved,
        // and the reply is the way back to it.
        if (!data.authorization_id) {
          if (!data.redirect_url) {
            setError('This connection request could not be read. Start again from the app.')
            setPhase('error')
            return
          }
          setPhase('redirecting')
          window.location.assign(data.redirect_url)
          return
        }
        setDetails(data)
        setPhase('ready')
      } catch (e) {
        if (cancelled) return
        setError(e?.message || 'This connection request could not be read. Start again from the app.')
        setPhase('error')
      }
    })()
    return () => { cancelled = true }
  }, [authorizationId])

  async function decide(kind) {
    setBusy(kind)
    setError(null)
    try {
      const supabase = createBrowserClient()
      const oauth = supabase.auth.oauth
      const call = kind === 'approve' ? oauth.approveAuthorization : oauth.denyAuthorization
      // skipBrowserRedirect: navigate ourselves, so a missing redirect_url is
      // an error on screen rather than a silent stall.
      const { data, error: err } = await call.call(oauth, authorizationId, { skipBrowserRedirect: true })
      if (err || !data?.redirect_url) {
        setError(err?.message || 'Something went wrong. Try again.')
        setBusy(null)
        return
      }
      setPhase('redirecting')
      window.location.assign(data.redirect_url)
    } catch (e) {
      setError(e?.message || 'Something went wrong. Try again.')
      setBusy(null)
    }
  }

  if (phase === 'loading' || phase === 'redirecting') {
    return (
      <Loading inline label={phase === 'loading' ? 'Loading connection request…' : 'Taking you back to the app…'} />
    )
  }

  if (phase === 'error') {
    return (
      <>
        <SignInHeading>Connect an app</SignInHeading>
        <SignInNotice>{error}</SignInNotice>
      </>
    )
  }

  const refusal = eligibility?.ok ? null : REFUSALS[eligibility?.reason] || REFUSALS.mcp_disabled
  const host = redirectHost(details.redirect_uri)

  return (
    <>
      <SignInHeading lead={<>It will be able to use the CRM as you{personName ? <>, {personName}</> : null}.</>}>
        Connect <span>{details.client?.name || 'an app'}</span>?
      </SignInHeading>
      <ul>
        {CAPABILITIES.map((line) => (
          <li key={line} className="flex gap-3.5 border-t border-un1t-border py-[13px]">
            <Check size={20} strokeWidth={1.75} className="mt-0.5 shrink-0 text-un1t-accent" aria-hidden="true" />
            <span>{line}</span>
          </li>
        ))}
      </ul>
      <p className="border-t border-un1t-border pb-[22px] pt-3.5 text-un1t-subtle">
        {host && <>You’ll be sent to <b className="font-semibold text-un1t-text [overflow-wrap:anywhere]">{host}</b>. </>}
        You can disconnect it at any time from your Account page.
      </p>

      {refusal && (
        <SignInNotice tone="apricot" role="note" className="mb-[18px]">{refusal}</SignInNotice>
      )}
      {error && <SignInNotice className="mb-[18px]">{error}</SignInNotice>}

      <div className="flex gap-2.5">
        <Button
          size="lg"
          className="flex-1 !min-h-[50px]"
          disabled={!eligibility?.ok || busy !== null}
          loading={busy === 'approve'}
          onClick={() => decide('approve')}
        >
          Connect
        </Button>
        <Button
          size="lg"
          variant="secondary"
          className="flex-1 !min-h-[50px]"
          disabled={busy !== null}
          loading={busy === 'deny'}
          onClick={() => decide('deny')}
        >
          Don’t connect
        </Button>
      </div>
    </>
  )
}

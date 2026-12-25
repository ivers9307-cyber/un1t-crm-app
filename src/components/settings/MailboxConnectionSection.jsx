'use client'

// MAILBOX-CONNECT.6 — connecting ONE email account to its own mailbox login.
//
// WHERE THIS LIVES AND WHY IT IS ITS OWN FILE
// It renders inside each account's row in EmailMailboxesCard, under "Who can
// read this". EmailMailboxesCard was already 614 lines before this arrived and
// the connect flow is a form, a live check, three states and a disclosure —
// putting it inline would have doubled a file that is already the longest on
// the settings surface. The card renders <MailboxConnectionSection/> and knows
// nothing about IMAP. What it draws and the provider defaults live in
// components/location-settings/ (MailboxConnectionParts, mailbox-connection).
//
// WHAT AN OPERATOR IS ACTUALLY DOING HERE
// Until now a studio could only receive mail on a domain whose MX we control.
// `un1t.com` is the franchisor's, so `stillorgan@un1t.com` sits in the account
// list looking live while every reply to it lands in a Google mailbox the
// platform cannot see. Supplying the mailbox's own login is what makes the
// account's claim true. See docs/superpowers/specs/2026-08-26-imap-mailbox-
// connector-design.md.
//
// ONE DISCLOSURE IS SHOWN BEFORE THE CONNECT BUTTON, AND IT IS REQUIRED:
//   Mail pulled in here is PERMANENT. GDPR contact erasure deliberately skips
//   the email tables, so deleting a contact does not delete their
//   correspondence. That is a knowing trade (spec §6) and the operator is the
//   one who has to live with it — they get told before they opt in, not after
//   a subject-access request.
//
// THERE WAS A SECOND ONE AND PHASE 8 RETRACTED IT (MAILBOX-COEXIST.1). It
// warned that replies sent from their own mail client would not appear in the
// CRM, because the receive-only release polled INBOX only and a reply typed in
// Gmail goes to Sent (spec §5 — the one divergence that was customer-facing
// rather than cosmetic). Phase 8 polls the Sent folder, so the warning became
// FALSE the moment it shipped, and a false warning on this screen is worse
// than none: it would have a team routing every reply through the CRM to avoid
// a problem that no longer exists, and give them no reason to trust the panel
// that is still true. Deleted, not softened — see PermanenceDisclosure.
//
// THE PASSWORD FIELD IS WRITE-ONLY, IN BOTH DIRECTIONS. The server never sends
// a stored credential — not even a masked tail, which would leak the last four
// characters of a live app password to every owner-shaped session — so the
// field renders blank on an already-connected account and a blank save keeps
// what is stored.

import { useCallback, useEffect, useState } from 'react'
import { CheckCircle2, ChevronDown, LogIn } from 'lucide-react'
import { Button, Field, Loading, Tag, buttonClasses } from '@/components/ui'
import NoteStrip from '../NoteStrip'
import { useAsk } from '../use-ask'
import { FULL, HINT, NOTE_BOX, ON_CARD, TOUCH } from '../staff-form/parts'
import { LoadFailed } from '../location-settings/parts'
import { NO_ANSWER } from '../location-settings/save'
import { PROVIDER_PRESETS, connectionStatus, providerNote } from '../location-settings/mailbox-connection'
import {
  ConnectionFacts, GmailHelp, MicrosoftSignIn, PasswordFields, PermanenceDisclosure, ProviderSelect,
} from '../location-settings/MailboxConnectionParts'

export { PROVIDER_PRESETS, connectionStatus, providerNote }

/**
 * @param {{ locationId: string, mailbox: object, onChanged?: Function }} props
 *   `mailbox` is a row from the mailbox-admin list — it carries `ingress`,
 *   which is why MAILBOX_COLUMNS was widened: the chip renders from the list
 *   the card already holds, so opening the Email settings page does not fire
 *   one request per account.
 */
export default function MailboxConnectionSection({ locationId, mailbox, reachability, onChanged }) {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [state, setState] = useState(null)
  const [error, setError] = useState(null)
  // The stored connection could not be read: no form and no buttons, because
  // connecting again could replace a login that is working.
  const [loadFailed, setLoadFailed] = useState(null) // null, or { reason }
  const [ask, askDialog] = useAsk()
  const [note, setNote] = useState(null)
  const [saving, setSaving] = useState(false)
  const [editing, setEditing] = useState(false)

  // MAILBOX-OAUTH.6 — what the server says about provider sign-ins. Held rather
  // than hard-coded so Google's refusal (app verification + a CASA assessment)
  // has exactly one author. Null until the panel is opened and the state loads,
  // which is why providerNote() answers null rather than guessing.
  const [providers, setProviders] = useState(null)

  // The outcome of a consent round trip, read once off the URL the callback
  // redirected to. A returning operator lands on a page with one collapsed row
  // per account, so this both OPENS the right panel and says what happened.
  const [oauthOutcome, setOauthOutcome] = useState(null)

  const [form, setForm] = useState(() => ({
    provider: 'gmail',
    username: mailbox.address || '',
    password: '',
    ...PROVIDER_PRESETS.gmail,
  }))

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/locations/${locationId}/email/mailboxes/${mailbox.id}/connection`)
      const j = await res.json()
      if (!res.ok || !j.success) {
        // Said out loud rather than rendered as "Not connected": a failed read
        // on a live connection would invite an owner to re-paste a credential
        // that is working perfectly.
        setLoadFailed({ reason: j.error || null })
        setState(null)
        return null
      } else {
        setLoadFailed(null)
        setState(j.data)
        if (Array.isArray(j.data.oauth_providers)) setProviders(j.data.oauth_providers)
        if (j.data.connection) {
          setForm(f => ({
            ...f,
            provider: j.data.connection.provider || 'custom',
            username: j.data.connection.username || '',
            password: '',
            imap_host: j.data.connection.imap_host || '',
            imap_port: j.data.connection.imap_port ?? 993,
            imap_secure: j.data.connection.imap_secure !== false,
            smtp_host: j.data.connection.smtp_host || '',
            smtp_port: j.data.connection.smtp_port ?? 465,
            smtp_secure: j.data.connection.smtp_secure !== false,
            sent_folder: j.data.connection.sent_folder || '',
          }))
        }
        // Handed back as well as set: `setState` does not land before the
        // caller's next line, and save() has to JUDGE what the reload said
        // before it decides what to claim. Reading `state` there would read
        // the pre-save render.
        return j.data
      }
    } catch {
      setLoadFailed({ reason: null })
      setState(null)
    } finally {
      setLoading(false)
    }
    return null
  }, [locationId, mailbox.id])

  // Lazily — a studio with six accounts must not fire six health requests just
  // because someone opened the Email settings page.
  useEffect(() => { if (open) load() }, [open, load])

  // MAILBOX-OAUTH.6 — the return leg of a consent flow.
  //
  // Read from window.location rather than useSearchParams() deliberately: this
  // component renders inside a card inside a server page, and pulling in the
  // navigation hook would put every mailbox row in a Suspense boundary for a
  // value that is read once, on mount, in a browser. It runs in an effect so
  // there is no window access during render.
  //
  // The params are CLEARED from the URL afterwards. A "connected" banner that
  // survives a refresh — or a bookmark, or a shared link — is a claim about a
  // check that ran minutes ago, and the chip below is the live answer. Removing
  // them with replaceState also keeps a mailbox id out of anything the operator
  // pastes to a colleague.
  useEffect(() => {
    if (typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    if (params.get('email_oauth_mailbox') !== mailbox.id) return
    const connected = params.get('email_oauth_connected')
    const failed = params.get('email_oauth_error')
    if (!connected && !failed) return

    setOauthOutcome(connected ? { ok: true, message: connected } : { ok: false, message: failed })
    // Opening the panel triggers the load() effect above, so the chip beside
    // this message is the freshly-read state and not a stale render.
    setOpen(true)

    params.delete('email_oauth_mailbox')
    params.delete('email_oauth_connected')
    params.delete('email_oauth_error')
    const query = params.toString()
    window.history.replaceState(
      null, '', `${window.location.pathname}${query ? `?${query}` : ''}`
    )
  }, [mailbox.id])

  const applyPreset = (provider) => {
    const preset = PROVIDER_PRESETS[provider] || PROVIDER_PRESETS.custom
    setForm(f => ({
      ...f,
      provider,
      // 'custom' carries empty defaults, so switching to it keeps whatever the
      // operator has already typed rather than wiping the row they were part
      // way through.
      imap_host: preset.imap_host || f.imap_host,
      imap_port: preset.imap_port,
      imap_secure: preset.imap_secure,
      smtp_host: preset.smtp_host || f.smtp_host,
      smtp_port: preset.smtp_port,
      smtp_secure: preset.smtp_secure,
      sent_folder: preset.sent_folder || f.sent_folder,
    }))
  }

  async function save(e) {
    e.preventDefault()
    setSaving(true)
    setError(null)
    setNote(null)
    try {
      const res = await fetch(`/api/locations/${locationId}/email/mailboxes/${mailbox.id}/connection`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: form.provider,
          username: form.username,
          password: form.password,
          imap_host: form.imap_host,
          imap_port: Number(form.imap_port) || 993,
          imap_secure: !!form.imap_secure,
          smtp_host: form.smtp_host || null,
          smtp_port: form.smtp_port ? Number(form.smtp_port) : null,
          smtp_secure: !!form.smtp_secure,
          sent_folder: form.sent_folder || null,
        }),
      })
      const j = await res.json().catch(() => ({ success: false, error: `HTTP ${res.status}` }))
      if (!j.success) { setError(j.error || 'Could not connect that account.'); return }
      // Never keep the typed password in component state after a save — there
      // is no reason for it to survive the request that consumed it.
      setForm(f => ({ ...f, password: '' }))
      setEditing(false)

      // 🔴 THE NOTE IS WRITTEN AFTER THE RELOAD, AND ONLY IF THE RELOAD AGREES
      // WITH IT. MAILBOX-CONNECT.8: this panel used to print "Connected. The
      // login was checked against the mail server before it was saved."
      // unconditionally, next to a chip reading "Paused" and the stale error
      // from the password that had just been replaced — two confident,
      // contradictory statements about the same mailbox, one of them wrong.
      // The route now clears that state on a verified save, so the ordinary
      // case simply resolves; this is the half that does not depend on the
      // server getting it right. When the panel's own re-read still says
      // paused or failing, the chip below wins and the note stops asserting
      // that everything is fine.
      const fresh = await load()
      const after = fresh
        ? connectionStatus({ ingress: fresh.ingress, connection: fresh.connection, folders: fresh.folders, reachability })
        : null
      setNote(after && (after.tone === 'paused' || after.tone === 'failing')
        ? 'Saved. The login was checked against the mail server before it was stored. This account is ' +
          'still reporting the problem shown below; if that has not cleared by the next check, disconnect ' +
          'it and connect it again.'
        : 'Connected. The login was checked against the mail server before it was saved.')
      if (onChanged) await onChanged()
    } catch {
      setError(NO_ANSWER)
    } finally {
      setSaving(false)
    }
  }

  async function disconnect() {
    if (!(await ask({
      title: `Stop pulling mail into ${mailbox.label}?`,
      body: (
        <>
          The stored password for <span className="break-all">{mailbox.address}</span> is deleted. Conversations that already
          arrived are kept, and mail sent to this address goes back to the standard route.
        </>
      ),
      confirmLabel: 'Disconnect',
      danger: true,
    }))) return

    setSaving(true)
    setError(null)
    setNote(null)
    try {
      const res = await fetch(`/api/locations/${locationId}/email/mailboxes/${mailbox.id}/connection`, {
        method: 'DELETE',
      })
      const j = await res.json().catch(() => ({ success: false, error: `HTTP ${res.status}` }))
      if (!j.success) { setError(j.error || 'Could not disconnect that account.'); return }
      setNote('Disconnected. The stored password has been deleted.')
      await load()
      if (onChanged) await onChanged()
    } catch {
      setError('No answer came back, so this account may or may not be disconnected. Check your connection and reload the page to see.')
    } finally {
      setSaving(false)
    }
  }

  // The collapsed chip reads off the mailbox row the card already holds, so it
  // is correct before anything is fetched.
  const status = connectionStatus(
    state
      ? { ingress: state.ingress, connection: state.connection, folders: state.folders, reachability }
      : { ingress: mailbox.ingress, connection: mailbox.ingress === 'imap' ? {} : null, folders: [], reachability }
  )
  const connected = !!state?.connection
  const inbox = (state?.folders || []).find(f => f.folder === 'inbox') || null
  const showForm = !!state && (!connected || editing)
  const preset = PROVIDER_PRESETS[form.provider] || PROVIDER_PRESETS.custom
  // MAILBOX-OAUTH.6 — this provider signs in rather than takes a password, so
  // the host/port/password fields are not merely optional here, they are
  // meaningless: every one of those values is ours to supply and none of them is
  // the operator's to guess. The form is REPLACED, not disabled.
  const isOAuthProvider = preset.auth === 'oauth'
  // Google's sentence when gmail is selected; null when there is nothing true
  // to say. Never a fallback string — see providerNote(). Named for what it IS
  // rather than `note`, which this component already uses for the transient
  // banner a save writes.
  const providerRefusal = providerNote(preset, providers)
  // Whether the STORED connection is a provider sign-in, which is a different
  // question from which provider is selected in the form above.
  const connectedViaOAuth = state?.connection?.auth_type === 'oauth'
  const oauthStartHref =
    `/api/locations/${locationId}/email/mailboxes/${mailbox.id}/oauth/start?provider=${encodeURIComponent(preset.oauthKey || '')}`

  return (
    <div className="border-t border-un1t-border">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
        className="flex min-h-[44px] w-full items-center gap-2 py-2 text-left text-sm font-medium text-un1t-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-un1t-accent"
      >
        <span>Mailbox connection</span>
        <Tag tone={status.chip}>{status.label}</Tag>
        <ChevronDown size={16} className={`ml-auto shrink-0 text-un1t-subtle transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>

      {open && (
        <div className="space-y-4 pb-4 pt-1">
          {loading && <Loading inline size="sm" label="Reading the connection…" className="text-un1t-subtle" />}

          {/* MAILBOX-OAUTH.6 — what came back from the provider. Rendered ABOVE
              the tag's own detail so the two read in the order they happened:
              what you just did, then where the account stands now. It never
              contradicts the tag, because it says what the callback observed
              and the tag says what the panel just re-read. */}
          {oauthOutcome && (oauthOutcome.ok ? (
            <p role="status" className="flex items-start gap-2 rounded-lg bg-tone-mint p-3 text-sm text-tone-mint-ink">
              <CheckCircle2 size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
              <span className="min-w-0 break-words">{oauthOutcome.message}</span>
            </p>
          ) : <NoteStrip>{oauthOutcome.message}</NoteStrip>)}

          {error && <NoteStrip>{error}</NoteStrip>}
          {note && <p role="status" className={NOTE_BOX}>{note}</p>}

          {loadFailed && !loading && <LoadFailed what="this mailbox connection" onRetry={load} reason={loadFailed.reason} />}

          {status.detail && state && !loading && <p className={`${HINT} break-words`}>{status.detail}</p>}

          {connected && !loading && (
            <div className="space-y-3">
              <ConnectionFacts connection={state.connection} inbox={inbox} />

              {/* Neither credential is ever shown, not even as a masked tail —
                  there is nothing here to reveal. The two sentences differ
                  because the two REMEDIES differ: a password is retyped, a
                  provider sign-in is redone at the provider, and telling an
                  operator to "type a new password" for a Microsoft account
                  would send them looking for something that does not exist. */}
              <p className={HINT}>
                {connectedViaOAuth
                  ? 'This account is connected with a provider sign-in. Nothing is stored that anyone ' +
                    'can read or reuse, and access renews itself. If the provider ever withdraws it, ' +
                    'sign in again here.'
                  : 'The password is stored encrypted and is never shown again. Replacing it means typing ' +
                    'a new one.'}
              </p>

              <div className="flex flex-wrap items-center gap-2">
                {!editing && !connectedViaOAuth && (
                  <Button type="button" size="sm" variant="secondary" className={ON_CARD} onClick={() => setEditing(true)}>
                    Change settings or password
                  </Button>
                )}
                {connectedViaOAuth && (
                  // A plain link, not a fetch: the provider's consent screen is
                  // a full page navigation and there is nothing to POST. It
                  // re-runs the same flow, which is what "sign in again" means
                  // after a grant is withdrawn.
                  <a
                    href={`/api/locations/${locationId}/email/mailboxes/${mailbox.id}/oauth/start?provider=${encodeURIComponent(state.connection.provider || '')}`}
                    className={buttonClasses({ variant: 'secondary', size: 'sm', className: ON_CARD })}
                  >
                    <LogIn className="h-4 w-4" aria-hidden="true" />
                    Sign in again
                  </a>
                )}
                <Button type="button" size="sm" variant="danger" className={TOUCH} loading={saving} onClick={disconnect}>
                  Disconnect
                </Button>
              </div>
            </div>
          )}

          {showForm && !loading && (
            <form onSubmit={save} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <ProviderSelect mailbox={mailbox} value={form.provider} onChange={applyPreset} />
                {/* An OAuth provider authenticates AS the address — Microsoft's
                    XOAUTH2 exchange takes it verbatim, and for a shared mailbox
                    it is deliberately the shared address rather than whoever
                    signed in. There is nothing here for an operator to choose,
                    so the field is not shown rather than shown and ignored. */}
                {!isOAuthProvider && (
                  <Field
                    id={`username-${mailbox.id}`}
                    label="Sign in as"
                    hint="Usually the address itself. Some hosts use a separate account name."
                  >
                    {(control) => (
                      <input
                        {...control}
                        type="text"
                        value={form.username}
                        onChange={(e) => setForm(f => ({ ...f, username: e.target.value }))}
                        placeholder={mailbox.address}
                        className={FULL}
                      />
                    )}
                  </Field>
                )}
              </div>

              {/* MAILBOX-OAUTH.6 — the provider's own sentence about why its
                  sign-in is unavailable, served by the API so there is one copy
                  of it. Today that is Google: app verification plus an annual
                  CASA Tier 2 assessment. Shown on the GMAIL row, where it is
                  useful — beside the app-password walkthrough that DOES work —
                  rather than as a separate dead option in the list. */}
              {providerRefusal && <p className={NOTE_BOX}>{providerRefusal}</p>}

              {form.provider === 'gmail' && <GmailHelp />}

              {isOAuthProvider ? (
                <MicrosoftSignIn mailbox={mailbox} connected={connected} href={oauthStartHref} />
              ) : (
                <>
                  <PasswordFields mailbox={mailbox} connected={connected} form={form} setForm={setForm} />
                  {!connected && <PermanenceDisclosure />}
                  <p className={HINT}>The login is tried against the mail server before anything is stored.</p>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button type="submit" className={TOUCH} loading={saving}>
                      {connected ? 'Check and save' : 'Check and connect'}
                    </Button>
                    {connected && (
                      <Button type="button" variant="secondary" className={ON_CARD} onClick={() => { setEditing(false); setError(null) }}>
                        Cancel
                      </Button>
                    )}
                  </div>
                </>
              )}
            </form>
          )}
        </div>
      )}
      {askDialog}
    </div>
  )
}

// MAILBOX-CONNECT.6 — what the mailbox connection panel draws. The reads and
// saves stay in settings/MailboxConnectionSection.jsx.
import { LogIn, ShieldAlert } from 'lucide-react'
import { Field, buttonClasses } from '@/components/ui'
import { FULL, HINT, NOTE_BOX, TOUCH } from '../staff-form/parts'
import { PROVIDER_PRESETS, when } from './mailbox-connection'

/**
 * The Gmail app-password walkthrough, inline.
 *
 * Written out rather than linked because this is the step every operator gets
 * stuck on: an app password is NOT the Google account password, it is only
 * offered once 2-Step Verification is on, and the 16 characters are shown
 * once. A link alone produces a support ticket per connection.
 */
export function GmailHelp() {
  return (
    <div className="space-y-2 rounded-lg bg-un1t-control px-4 py-3 text-sm text-un1t-subtle">
      <p className="font-semibold text-un1t-text">Getting a Gmail app password</p>
      <ol className="list-decimal space-y-1 pl-5">
        <li>Sign in to the Google account for this address (not your own, unless they are the same).</li>
        <li>
          Turn on 2-Step Verification at{' '}
          <span className="break-all font-mono">myaccount.google.com/security</span>. Google only offers app
          passwords once it is on.
        </li>
        <li>
          Go to <span className="break-all font-mono">myaccount.google.com/apppasswords</span>, name it
          something like &ldquo;CRM&rdquo;, and create it.
        </li>
        <li>
          Copy the 16 characters it shows and paste them below. Google shows them <strong>once</strong>;
          spaces do not matter.
        </li>
      </ol>
      <p>
        Use the app password, never the account password: the account password will be rejected.
        On a Workspace account an administrator may have to allow app passwords first.
      </p>
    </div>
  )
}

/**
 * The one thing an operator must know before mail starts being pulled in.
 * Rendered above the connect button, not behind a link.
 *
 * IT USED TO BE TWO, AND THE SECOND ONE WAS RETRACTED BY PHASE 8
 * (MAILBOX-COEXIST.1). It said replies sent from Gmail or Outlook would not
 * show up here, and told the operator to reply from the CRM while that was the
 * case. Phase 8 polls the Sent folder, so that is no longer true — a reply
 * typed in a mail client is filed on the ticket and clears "needs reply".
 *
 * A retired warning is DELETED, not softened. Left standing it is worse than
 * never having been shown: it tells a team to work around a limitation that no
 * longer exists, and the operator has no way to know which of the two panels
 * on this screen still holds. Softening it to "replies may take a few minutes
 * to appear" would have been a different claim about polling latency, invented
 * here rather than measured, on a screen whose whole job is to be believed.
 *
 * The permanence disclosure below is untouched and still true: GDPR contact
 * erasure deliberately skips the email tables (spec §6).
 */
export function PermanenceDisclosure() {
  return (
    <div className="flex items-start gap-2 rounded-lg bg-tone-apricot p-3 text-sm text-tone-apricot-ink">
      <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span>
        <strong>Mail pulled in here is kept permanently.</strong> Deleting a contact under a
        data-erasure request removes their contact record, but it does <strong>not</strong> remove
        email that arrived at this account: correspondence is kept as a business record. Connect
        an account only if you are comfortable with that.
      </span>
    </div>
  )
}

function Fact({ label, mono = false, children }) {
  return (
    <div className="min-w-0">
      <dt className="text-un1t-subtle">{label}</dt>
      <dd className={`break-all text-un1t-text ${mono ? 'font-mono' : ''}`}>{children}</dd>
    </div>
  )
}

/** Who signs in, where it reads from and when it last worked. */
export function ConnectionFacts({ connection, inbox }) {
  return (
    <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
      <Fact label="Signs in as" mono>{connection.username}</Fact>
      <Fact label="Reading from" mono>{connection.imap_host}:{connection.imap_port}</Fact>
      {inbox?.last_ok_at && <Fact label="Last successful check">{when(inbox.last_ok_at)}</Fact>}
      {inbox?.paused_until && <Fact label="Paused until">{when(inbox.paused_until)}</Fact>}
    </dl>
  )
}

export function ProviderSelect({ mailbox, value, onChange }) {
  return (
    <Field id={`provider-${mailbox.id}`} label="Mail provider">
      {(control) => (
        <select {...control} value={value} onChange={(e) => onChange(e.target.value)} className={FULL}>
          {Object.entries(PROVIDER_PRESETS).map(([key, p]) => (
            <option key={key} value={key} disabled={!p.supported}>
              {p.label}
              {p.supported ? (p.auth === 'oauth' ? ' (sign in)' : '') : ' (not supported yet)'}
            </option>
          ))}
        </select>
      )}
    </Field>
  )
}

/** The Microsoft path: a sign-in link in place of every field. */
export function MicrosoftSignIn({ mailbox, connected, href }) {
  return (
    <div className="space-y-3">
      <div className={NOTE_BOX}>
        <p>
          Microsoft 365 and Outlook accounts sign in at Microsoft. There is no password to
          type, and Exchange Online will not accept one over IMAP in any case. You will be
          asked to sign in as <span className="break-all font-mono">{mailbox.address}</span> and to
          allow this CRM to read that mailbox and send as it. Server settings are filled in
          for you and the sign-in is checked against the real mailbox before anything is saved.
        </p>
      </div>
      {!connected && <PermanenceDisclosure />}
      <a href={href} className={buttonClasses({ variant: 'primary', className: TOUCH })}>
        <LogIn className="h-4 w-4" aria-hidden="true" />
        Sign in with Microsoft
      </a>
      <p className={HINT}>
        If Microsoft refuses, an administrator on that tenant may need to allow this app
        and switch IMAP on for the mailbox.
      </p>
    </div>
  )
}

/** A server and its port, side by side. */
function ServerRow({ mailbox, kind, label, hint, form, setForm }) {
  const set = (key) => (e) => setForm(f => ({ ...f, [key]: e.target.value }))
  return (
    <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_7rem]">
      <Field id={`${kind}-host-${mailbox.id}`} label={label} hint={hint}>
        {(control) => (
          <input {...control} type="text" value={form[`${kind}_host`]} onChange={set(`${kind}_host`)} placeholder={`${kind}.example.com`} className={FULL} />
        )}
      </Field>
      <Field id={`${kind}-port-${mailbox.id}`} label="Port">
        {(control) => (
          <input {...control} type="number" value={form[`${kind}_port`]} onChange={set(`${kind}_port`)} className={FULL} />
        )}
      </Field>
    </div>
  )
}

/** The password and the two servers, for a provider that takes a password. */
export function PasswordFields({ mailbox, connected, form, setForm }) {
  return (
    <>
      <Field id={`password-${mailbox.id}`} label={form.provider === 'gmail' ? 'App password' : 'Password'}>
        {(control) => (
          <input
            {...control}
            type="password"
            autoComplete="new-password"
            value={form.password}
            onChange={(e) => setForm(f => ({ ...f, password: e.target.value }))}
            placeholder={connected ? 'Leave blank to keep the current password' : ''}
            className={FULL}
          />
        )}
      </Field>
      <ServerRow mailbox={mailbox} kind="imap" label="Incoming (IMAP) server" form={form} setForm={setForm} />
      <ServerRow
        mailbox={mailbox} kind="smtp" label="Outgoing (SMTP) server, optional" form={form} setForm={setForm}
        hint="Checked now if you enter one. Replies still leave through the standard mail route until sending from this account is switched on. Leave it blank to connect for receiving only."
      />
    </>
  )
}

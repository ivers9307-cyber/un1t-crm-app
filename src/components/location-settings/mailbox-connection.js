// MAILBOX-CONNECT.6 — what the mailbox connection panel knows without drawing
// anything: the provider defaults, the state in words, a short time stamp.

/**
 * Host/port/TLS/sent-folder defaults per provider.
 *
 * These exist because the single biggest support burden of any mailbox
 * connector is an operator guessing a hostname, and the second biggest is the
 * TLS pair: 465 is implicit TLS (secure true), 587 is STARTTLS (secure FALSE),
 * and pairing 587 with true fails as an opaque connect timeout rather than as
 * a TLS error. Presets set the pair together so that combination is never
 * typed by hand.
 *
 * Exported so the section's tests assert the values rather than the markup —
 * a wrong port here is a support ticket, not a rendering bug.
 */
export const PROVIDER_PRESETS = {
  gmail: {
    label: 'Gmail / Google Workspace',
    imap_host: 'imap.gmail.com',
    imap_port: 993,
    imap_secure: true,
    smtp_host: 'smtp.gmail.com',
    smtp_port: 465,
    smtp_secure: true,
    sent_folder: '[Gmail]/Sent Mail',
    // How this provider authenticates on this screen. 'password' renders the
    // host/port form; 'oauth' replaces it with a single sign-in button and no
    // fields at all, because for an OAuth provider every one of those fields is
    // ours to know and none of them is the operator's to guess.
    auth: 'password',
    supported: true,
    // MAILBOX-OAUTH.6 — the key in the server's oauth_providers catalogue whose
    // refusal belongs on THIS row. Gmail connects with an app password today,
    // and 'Sign in with Google' is the thing that does not exist; the reason
    // comes from the server so there is exactly one copy of it.
    oauthKey: 'google',
  },
  microsoft: {
    label: 'Microsoft 365 / Outlook',
    imap_host: 'outlook.office365.com',
    imap_port: 993,
    imap_secure: true,
    smtp_host: 'smtp.office365.com',
    smtp_port: 587,
    smtp_secure: false,
    sent_folder: 'Sent Items',
    // 🔴 MAILBOX-OAUTH.6 — THIS ROW USED TO SAY `supported: false`, AND THE
    // REASON IT GAVE HAS STOPPED BEING TRUE. Exchange Online still refuses a
    // mailbox password over IMAP — that half stands, and is exactly why this
    // provider is OAuth-only rather than OAuth-as-an-option. What changed is
    // that the Microsoft sign-in now exists (…/oauth/start), so the disabled
    // option and its 'not supported yet' note would now be a false statement
    // rendered next to the button that contradicts it.
    //
    // A retracted limitation is REWRITTEN, not softened — the same call
    // MAILBOX-COEXIST.1 made when Phase 8 falsified its own warning about
    // replies sent from a mail client.
    auth: 'oauth',
    supported: true,
    oauthKey: 'microsoft',
  },
  custom: {
    label: 'Other IMAP host',
    imap_host: '',
    imap_port: 993,
    imap_secure: true,
    smtp_host: '',
    smtp_port: 465,
    smtp_secure: true,
    sent_folder: '',
    auth: 'password',
    supported: true,
    oauthKey: null,
  },
}

/**
 * The provider sign-in note for a preset, taken from the SERVER's catalogue.
 *
 * Returns null when there is nothing to say — the provider is available, or the
 * catalogue has not loaded, or this preset has no OAuth counterpart. Never
 * invents a sentence: an unavailable provider whose reason we do not have is
 * shown as nothing rather than as a guess, because the whole value of this
 * paragraph is that it names the real blocker (Google's app verification and
 * CASA assessment) rather than 'not supported'.
 *
 * Pure and exported so the states are tested directly rather than through the
 * markup.
 */
export function providerNote(preset, catalogue) {
  if (!preset?.oauthKey || !Array.isArray(catalogue)) return null
  const entry = catalogue.find(p => p && p.key === preset.oauthKey)
  if (!entry || entry.status === 'available') return null
  return entry.unavailableReason || null
}

/**
 * Turn the route's state into the one tag an operator reads at a glance.
 * `chip` is the tag's tone.
 *
 * PURE, and exported, so the states are tested directly. "Connected" and
 * "failing" being indistinguishable is the failure this whole panel exists to
 * prevent — a connector that cannot say whether it is working is precisely the
 * standing audit finding this feature was built to retire.
 *
 * `folders: null` means the health read itself failed. That is NOT reported as
 * a fault with the mailbox: the connection may be perfectly fine and blaming
 * it would send an operator hunting for a new app password.
 *
 * 🔴 MAILBOX-UNREACHABLE.1 REWROTE THE 'NOT CONNECTED' BRANCH, because it was
 * the single sentence this feature's founding bug is made of. It read "Mail
 * reaches this account through the standard route" — an unconditional claim,
 * printed underneath `stillorgan@un1t.com`, where the standard route is
 * Postmark's inbound webhook and `un1t.com`'s MX points at Google and always
 * will. Not connected is the RIGHT label for that account; "and mail reaches
 * it anyway" was the lie. The verdict (src/lib/mail/mailbox-reachability.js)
 * is passed in rather than computed here — that module imports node:dns and a
 * client component cannot touch it.
 *
 * @param {{ingress?: string, connection?: object|null, folders?: Array|null, reachability?: object|null, now?: number}} state
 */
export function connectionStatus({ ingress, connection, folders, reachability, now = Date.now() } = {}) {
  if (!connection || ingress !== 'imap') {
    const state = reachability?.state
    return {
      tone: state === 'unreachable' ? 'unreachable' : 'idle',
      label: 'Not connected',
      chip: state === 'unreachable'
        ? 'rose'
        : 'neutral',
      detail: state === 'unreachable'
        // Deliberately NOT the full banner text — that is already on the row
        // above, always visible; this panel collapses, and a truth folded
        // behind a toggle is not a truth anybody was told. This is the
        // one-line version plus the thing this panel is for.
        ? 'Mail sent to this address does not reach the platform at all: see the warning above. ' +
          'Connecting its mailbox login here is what fixes that.'
        : state === 'indirect'
          ? 'Mail reaches this account through a forward set up at the mail host, not through ' +
            'anything the platform controls. Connect its mailbox login to remove that dependency.'
          : 'Mail reaches this account through the standard route. Connect its mailbox login to pull mail in directly.',
    }
  }

  const inbox = (folders || []).find(f => f.folder === 'inbox') || null

  if (folders === null) {
    return {
      tone: 'ok',
      label: 'Connected',
      chip: 'mint',
      detail: 'Recent check history could not be read just now. The connection itself is unaffected.',
    }
  }

  const pausedUntil = inbox?.paused_until ? Date.parse(inbox.paused_until) : NaN
  if (Number.isFinite(pausedUntil) && pausedUntil > now) {
    // A pause must be LOUD. Pausing quietly is how a mailbox stops receiving
    // for a week and nobody finds out.
    return {
      tone: 'paused',
      label: 'Paused',
      chip: 'apricot',
      detail: `Checking has been paused after repeated failures. ${inbox.last_error || ''}`.trim(),
    }
  }

  if (inbox?.last_error) {
    return {
      tone: 'failing',
      label: 'Connection failing',
      chip: 'rose',
      detail: inbox.last_error,
    }
  }

  if (!inbox || !inbox.last_ok_at) {
    return {
      tone: 'pending',
      label: 'Waiting for the first check',
      chip: 'apricot',
      detail: 'The login worked. Mail that arrives from now on will appear here within a few minutes.',
    }
  }

  return {
    tone: 'ok',
    label: 'Connected',
    chip: 'mint',
    detail: null,
  }
}

/** Dublin-friendly short stamp; an unparseable value renders as nothing. */
export function when(value) {
  if (!value) return null
  const ms = Date.parse(value)
  if (!Number.isFinite(ms)) return null
  return new Date(ms).toLocaleString('en-IE', { dateStyle: 'medium', timeStyle: 'short' })
}

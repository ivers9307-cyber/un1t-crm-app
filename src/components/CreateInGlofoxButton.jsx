'use client'

// GLOFOX3.4 — manual "Create in Glofox" button. Rendered inside the
// GlofoxProfileCard empty state for unlinked contacts. Disabled
// with an explanatory tooltip when first_name / last_name / email
// are missing (Glofox /2.0/register insists on all three).
//
// Clicking fires POST /api/contacts/[id]/push-to-glofox; result
// is rendered inline so the operator sees what happened without
// hopping to the Review tab unless they need to.
//
// On success (linked / created), the component triggers a soft
// route refresh so the freshly-synced Glofox card re-renders
// alongside the rest of the contact data.
//
// PASSCODEREAD.1 — that refresh switches the card to its linked branch,
// which unmounts this button. The result (and the one-time password it may
// carry, stored nowhere: mig 651) therefore lives in
// CreateInGlofoxResultScope, which GlofoxProfileCard renders ABOVE its
// linked/unlinked switch, and stays on screen until the staff member presses
// Dismiss. Outside a scope the button keeps and shows the result itself.

import { createContext, useContext, useState } from 'react'
import { useRouter } from 'next/navigation'
import { UserPlus, X } from 'lucide-react'
import { Button } from '@/components/ui'
import { Notice, TOUCH } from '@/components/contact/profile-ui'

const ResultContext = createContext(null)

export function CreateInGlofoxResultScope({ children }) {
  const [result, setResult] = useState(null)
  return (
    <ResultContext.Provider value={{ result, setResult }}>
      {children}
    </ResultContext.Provider>
  )
}

// Rendered by GlofoxProfileCard above the linked switch, so it survives the
// refresh that links the contact.
export function CreateInGlofoxResultSlot() {
  const scope = useContext(ResultContext)
  if (!scope) return null
  return <CreateInGlofoxResult result={scope.result} onDismiss={() => scope.setResult(null)} />
}

// PASSCODEREAD.1 — the only time this password is ever shown. It is not
// stored anywhere (mig 651) and no message carries it.
function passwordNote(passcode) {
  return passcode
    ? ` First-login password: ${passcode}. Give it to the member now: it is not saved and nothing emails it. They can also use Forgot password? in the Glofox app.`
    : ''
}

// GLOFOXWRITEJUDGE.1 — Glofox refused a new account because the email already
// has one, and the push could not link it: nothing was created, so this is not
// a "partial success". Staff-facing; the details are on the Review tab row.
// BOOKCHATCOPY.1 (C111) — the phone dup-check (glofox-push.js step 2.5) is the
// same shape: it blocks the mint and never links (a shared number may be a
// partner's), so nothing was created. It carries its code in `error`, not
// `reason`, and used to print "Partial success, operator review required.
// phone_match_no_link".
const EMAIL_IN_USE_TEXT = {
  email_in_use_not_linked: 'Not created: this email already has a Glofox account we could not match. Check the Review tab.',
  email_in_use_link_failed: 'Not created: this email already has a Glofox account, but saving the link to it failed. Check the Review tab.',
  phone_match_no_link: 'Not created: this mobile number is already on a Glofox account. Nothing was created or linked, because a shared number may belong to someone else. Review it on the Review tab.',
}

function CreateInGlofoxResult({ result, onDismiss }) {
  if (!result) return null
  const emailInUse = result.status === 'needs_review'
    ? EMAIL_IN_USE_TEXT[result.reason] || (result.error === 'phone_match_no_link' ? EMAIL_IN_USE_TEXT.phone_match_no_link : null)
    : null
  const meta = emailInUse ? { tone: 'apricot', text: emailInUse } : {
    linked:        { tone: 'mint', text: 'Linked to an existing Glofox account.' },
    created:       { tone: 'mint', text: `Created in Glofox.${passwordNote(result.passcode)}` },
    needs_review:  { tone: 'apricot', text: `Partial success, operator review required. ${result.error || ''}`.trim() + passwordNote(result.passcode) },
    skipped:       { tone: 'neutral', text: 'Skipped (no matching Glofox account and create-if-missing was off).' },
    failed:        { tone: 'rose', text: `Failed: ${result.error || 'unknown error'}` },
  }[result.status]
  if (!meta) return null
  return (
    <Notice tone={meta.tone} className="flex items-start gap-2">
      <span className="min-w-0 flex-1 break-words">{meta.text}</span>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss"
        title="Dismiss"
        className="-mr-1 grid h-6 w-6 shrink-0 place-items-center rounded hover:text-un1t-text max-md:h-11 max-md:w-11"
      >
        <X size={16} aria-hidden="true" />
      </button>
    </Notice>
  )
}

export default function CreateInGlofoxButton({ contact }) {
  const router = useRouter()
  const scope = useContext(ResultContext)
  const [ownResult, setOwnResult] = useState(null)
  const setResult = scope ? scope.setResult : setOwnResult
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const missing = []
  if (!contact.first_name) missing.push('first name')
  if (!contact.last_name) missing.push('last name')
  if (!contact.email) missing.push('email')
  const disabled = missing.length > 0 || busy

  const tooltip = missing.length > 0
    ? `Fill in ${missing.join(', ')} first — Glofox requires all three.`
    : 'Create this contact in Glofox now (search-and-link if they already exist).'

  async function handleClick() {
    setBusy(true)
    setResult(null)
    setError(null)
    try {
      const r = await fetch(`/api/contacts/${contact.id}/push-to-glofox`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      })
      const j = await r.json()
      if (!r.ok || j.success === false) {
        setError(j.message || j.error || `Push failed (${r.status})`)
        return
      }
      setResult(j.result)
      // Refresh the page so the linked Glofox card renders. The result is
      // held above the card's linked switch, so it outlives this button.
      router.refresh()
    } catch (e) {
      setError(e?.message || 'Network error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-2 pt-1">
      <Button
        type="button"
        variant="secondary"
        icon={UserPlus}
        loading={busy}
        onClick={handleClick}
        disabled={disabled}
        title={tooltip}
        className={`w-full ${TOUCH}`}
      >
        {busy ? 'Creating in Glofox…' : 'Create in Glofox'}
      </Button>

      {missing.length > 0 && (
        <p className="text-sm text-tone-apricot-ink">
          Missing {missing.join(', ')} — Glofox requires all three to register a member.
        </p>
      )}

      {error && (
        <p className="text-sm text-un1t-danger">{error}</p>
      )}

      {!scope && <CreateInGlofoxResult result={ownResult} onDismiss={() => setOwnResult(null)} />}
    </div>
  )
}

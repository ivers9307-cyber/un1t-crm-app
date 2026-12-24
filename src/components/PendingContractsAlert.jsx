'use client'

// Two-stage alert for unsigned contracts:
//   1. On first authenticated page-load each session, fetch the
//      caller's pending contracts. If any, show a centred modal
//      with a list + "Sign now" / "Remind me later".
//   2. If the user dismisses the modal (X or Remind me later),
//      it's gone for the rest of the session — replaced by a
//      compact banner pinned at the top of every page
//      until they actually sign one. Banner persists across
//      navigations because the parent AppShell re-mounts this
//      component on every page.
//
// We don't show this on /login or other public paths — AppShell
// short-circuits for `publicPaths` so this is only ever mounted
// for an authenticated session.
//
// "Dismissed" state lives in sessionStorage (per-tab, per-browser-
// session). Rationale: a hard refresh shouldn't re-show the modal,
// but closing and re-opening the browser should — the contract is
// important, the nag is intentional.
//
// We hide the alert entirely on /account/contracts and any
// /account/contracts/* page — the user is already there, the
// banner would just shout at them about something they're
// looking at.

import { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import Link from 'next/link'
import { FileSignature, ChevronRight } from 'lucide-react'
import { Button, Modal } from '@/components/ui'

const DISMISS_KEY = 'un1t_contracts_modal_dismissed_v1'

function shouldHideOn(pathname) {
  if (!pathname) return false
  return pathname.startsWith('/account/contracts')
}

export default function PendingContractsAlert() {
  const pathname = usePathname()
  const [pending, setPending] = useState([])
  const [loaded, setLoaded] = useState(false)
  const [modalOpen, setModalOpen] = useState(false)

  // Read sessionStorage during render so the modal doesn't flash
  // open then immediately close on remount.
  const wasDismissed = typeof window !== 'undefined' && window.sessionStorage?.getItem(DISMISS_KEY) === '1'

  useEffect(() => {
    let alive = true
    fetch('/api/account/pending-contracts')
      .then(r => r.json())
      .then(json => {
        if (!alive) return
        const list = json?.data || []
        setPending(list)
        setLoaded(true)
        if (list.length > 0 && !wasDismissed) {
          setModalOpen(true)
        }
      })
      .catch(() => {
        if (alive) setLoaded(true)
      })
    return () => { alive = false }
    // We deliberately re-run on pathname change so signing a
    // contract (which navigates) refetches and clears the alert.
  }, [pathname, wasDismissed])

  function dismiss() {
    try {
      window.sessionStorage.setItem(DISMISS_KEY, '1')
    } catch {
      // Some private-browsing modes block storage — banner still
      // works visually because we control state in React; the only
      // downside is the modal might reappear on refresh in those
      // modes. Acceptable.
    }
    setModalOpen(false)
  }

  if (!loaded) return null
  if (pending.length === 0) return null
  if (shouldHideOn(pathname)) return null

  // Most recent pending contract — the modal CTA + banner CTA both
  // jump straight to it. Saves a click vs. landing on the list.
  const top = pending[0]
  const signHref = `/account/contracts/${top.id}`
  const count = pending.length
  // W1.S2 — name the issuer frozen on the document(s); when the pending set
  // spans more than one entity, say "your employer" rather than pick one.
  const issuers = [...new Set(pending.map((p) => p.issuer).filter(Boolean))]
  const issuer = issuers.length === 1 ? issuers[0] : 'Your employer'

  return (
    <>
      <Modal
        open={modalOpen}
        onClose={dismiss}
        dismissOnBackdrop={false}
        title={count === 1
          ? 'You have a contract awaiting signature'
          : `You have ${count} contracts awaiting signature`}
        footer={(
          <>
            <Button variant="secondary" onClick={dismiss}>Remind me later</Button>
            <Button as={Link} icon={FileSignature} href={signHref} onClick={() => setModalOpen(false)} className="max-md:min-h-[44px]">
              Sign now
            </Button>
          </>
        )}
      >
        <p className="text-sm text-un1t-subtle green:text-base">
          {count === 1
            ? `${issuer} needs your signature on this document.`
            : `${issuer} needs your signature on these documents.`}
        </p>
        <ul className="mt-3 divide-y divide-un1t-border border-y border-un1t-border">
          {pending.slice(0, 5).map(c => (
            <li key={c.id} className="flex items-center justify-between gap-3">
              <span className="min-w-0 truncate text-sm text-un1t-text green:text-[15px]">{c.template_name}</span>
              <Link
                href={`/account/contracts/${c.id}`}
                onClick={() => setModalOpen(false)}
                aria-label={`Open ${c.template_name}`}
                className="inline-flex min-h-[44px] shrink-0 items-center gap-0.5 text-sm font-semibold text-un1t-accent hover:underline"
              >
                Open <ChevronRight size={14} aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
        {count > 5 && (
          <p className="mt-2 text-sm text-un1t-subtle">+{count - 5} more in your account.</p>
        )}
      </Modal>

      {/* Banner — only when modal is closed (either dismissed this
          session OR clicked-through and bounced back). Pinned at
          the top of the main content area, full width, dismissible
          per-pageload but reappears on next nav since pending is
          still > 0. */}
      {!modalOpen && (
        <div className="flex items-center gap-3 bg-tone-apricot px-4 py-2 text-sm font-medium text-tone-apricot-ink">
          <FileSignature size={16} className="shrink-0" aria-hidden="true" />
          <span className="flex-1 min-w-0">
            {count === 1
              ? 'You have a contract awaiting your signature.'
              : `You have ${count} contracts awaiting your signature.`}
          </span>
          <Button as={Link} size="sm" href={signHref} className="shrink-0 max-md:min-h-[44px]">Sign now</Button>
        </div>
      )}
    </>
  )
}

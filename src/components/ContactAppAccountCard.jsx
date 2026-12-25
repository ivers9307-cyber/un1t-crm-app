'use client'

// REPSET-P5 — "App account" card on the contact command-centre page.
//
// The admin mechanism behind Richard's locked decision (17 Aug 2026):
// staff never self-link their member contact — the merged Repset app
// hard-disables self-linking when has_ever_been_staff is set, and a
// master/owner does the link HERE instead.
//
// The page only renders this card for master/owner (admin.canLinkAccount),
// and the route re-enforces that server-side — this component just drives
// /api/contacts/[id]/link-account:
//   - linked   → masked email (server-masked; the raw address never
//                reaches the browser) + staff chip for the dual case
//                + Unlink behind a confirm dialog
//   - unlinked → "Link app account" dialog: exact-email find (server-side
//                equality search, no fuzzy listing) → masked match →
//                explicit confirm → POST { userId, confirm: true }
//
// Deliberately absent: auth-user creation (that's Invite to App) and any
// one-click relink — an already-linked contact must be unlinked first
// (the route 409s, and we surface that verbatim).

import { useCallback, useEffect, useState } from 'react'
import { Search, Link2, Unlink } from 'lucide-react'
import { Modal, Button, Card, Loading, Tag } from '@/components/ui'
import { FIELD, Notice, TOUCH } from '@/components/contact/profile-ui'

function StaffChip() {
  return (
    <Tag tone="plum" title="This auth user also has a staff profile — the dual staff+member case">Staff account</Tag>
  )
}

export default function ContactAppAccountCard({ contactId, contactName }) {
  const [state, setState] = useState(null)   // { linked, account } | null while loading
  const [loadError, setLoadError] = useState(null)

  // Dialog state — one dialog at a time: 'link' | 'unlink' | null.
  const [dialog, setDialog] = useState(null)
  const [email, setEmail] = useState('')
  const [search, setSearch] = useState(null) // null | { found, userId?, maskedEmail?, staff? }
  const [busy, setBusy] = useState(false)
  const [dialogError, setDialogError] = useState(null)

  const load = useCallback(async () => {
    setLoadError(null)
    try {
      const res = await fetch(`/api/contacts/${contactId}/link-account`)
      const j = await res.json()
      if (!res.ok || !j.success) {
        setLoadError(j.error || 'Could not load app-account state')
        return
      }
      setState(j.data)
    } catch (e) {
      setLoadError(e?.message || 'Could not load app-account state')
    }
  }, [contactId])

  useEffect(() => { load() }, [load])

  function closeDialog() {
    setDialog(null)
    setEmail('')
    setSearch(null)
    setDialogError(null)
    setBusy(false)
  }

  async function find() {
    setBusy(true)
    setDialogError(null)
    setSearch(null)
    try {
      const res = await fetch(
        `/api/contacts/${contactId}/link-account?email=${encodeURIComponent(email.trim())}`
      )
      const j = await res.json()
      if (!res.ok || !j.success) {
        setDialogError(j.error || 'Search failed')
        return
      }
      setSearch(j.data.search || { found: false })
    } catch (e) {
      setDialogError(e?.message || 'Search failed')
    } finally {
      setBusy(false)
    }
  }

  async function confirmLink() {
    if (!search?.found) return
    setBusy(true)
    setDialogError(null)
    try {
      const res = await fetch(`/api/contacts/${contactId}/link-account`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ userId: search.userId, confirm: true }),
      })
      const j = await res.json()
      if (!res.ok || !j.success) {
        setDialogError(j.error || 'Link failed')
        return
      }
      closeDialog()
      await load()
    } catch (e) {
      setDialogError(e?.message || 'Link failed')
    } finally {
      setBusy(false)
    }
  }

  async function confirmUnlink() {
    setBusy(true)
    setDialogError(null)
    try {
      const res = await fetch(`/api/contacts/${contactId}/link-account`, {
        method: 'DELETE',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ confirm: true }),
      })
      const j = await res.json()
      if (!res.ok || !j.success) {
        setDialogError(j.error || 'Unlink failed')
        return
      }
      closeDialog()
      await load()
    } catch (e) {
      setDialogError(e?.message || 'Unlink failed')
    } finally {
      setBusy(false)
    }
  }

  const account = state?.account || null

  return (
    <Card title="App account">
      {loadError && (
        <Notice className="mb-2">{loadError}</Notice>
      )}

      {!state && !loadError && (
        <Loading size="sm" inline />
      )}

      {state && state.linked && (
        <div className="flex flex-wrap items-center gap-2">
          <Tag tone={account?.maskedEmail ? 'mint' : 'apricot'}>{account?.maskedEmail || 'Linked (auth user missing)'}</Tag>
          {account?.staff && <StaffChip />}
          <Button variant="ghost" size="sm" className={TOUCH} icon={Unlink} onClick={() => setDialog('unlink')}>
            Unlink
          </Button>
        </div>
      )}

      {state && !state.linked && (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm text-un1t-subtle">No app account linked.</p>
          <Button variant="secondary" size="sm" className={TOUCH} icon={Link2} onClick={() => setDialog('link')}>
            Link app account
          </Button>
        </div>
      )}

      {/* ——— Link dialog ——— */}
      <Modal
        open={dialog === 'link'}
        onClose={closeDialog}
        title={`Link app account — ${contactName || 'contact'}`}
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={closeDialog} disabled={busy}>Cancel</Button>
            {search?.found && (
              <Button variant="primary" loading={busy} onClick={confirmLink}>
                Confirm link
              </Button>
            )}
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-sm text-un1t-subtle">
            Enter the exact email of an existing app sign-in. This links the
            account — it never creates one (use “Invite to App” for that).
          </p>
          <form
            className="flex gap-2"
            onSubmit={(e) => { e.preventDefault(); if (email.trim() && !busy) find() }}
          >
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="email@example.com"
              aria-label="Email of the app sign-in"
              className={FIELD}
              autoFocus
            />
            <Button type="submit" variant="secondary" icon={Search} loading={busy} disabled={!email.trim()}>
              Find
            </Button>
          </form>

          {search && search.found && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg bg-un1t-surface p-3">
              <Tag tone="mint">{search.maskedEmail}</Tag>
              {search.staff && <StaffChip />}
            </div>
          )}
          {search && !search.found && (
            <p className="text-sm text-un1t-subtle">
              No app account with that email. This tool never creates accounts —
              send an app invite instead.
            </p>
          )}
          {dialogError && (
            <Notice role="alert">{dialogError}</Notice>
          )}
        </div>
      </Modal>

      {/* ——— Unlink dialog ——— */}
      <Modal
        open={dialog === 'unlink'}
        onClose={closeDialog}
        title={`Unlink app account — ${contactName || 'contact'}`}
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={closeDialog} disabled={busy}>Cancel</Button>
            <Button variant="danger" loading={busy} onClick={confirmUnlink}>
              Unlink account
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-sm text-un1t-subtle">
            The member keeps their sign-in, but it will no longer be attached to
            this contact. Their app shows no member data until an admin relinks.
          </p>
          {account?.maskedEmail && (
            <div className="flex flex-wrap items-center gap-2">
              <Tag tone="mint">{account.maskedEmail}</Tag>
              {account?.staff && <StaffChip />}
            </div>
          )}
          {dialogError && (
            <Notice role="alert">{dialogError}</Notice>
          )}
        </div>
      </Modal>
    </Card>
  )
}

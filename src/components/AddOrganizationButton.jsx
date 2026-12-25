'use client'

// AddOrganizationButton — small button + modal at the top of
// /admin/matrix. Master-only (page is already gated). On success,
// refreshes the matrix so the new org appears in both sections
// immediately.
//
// Slug is auto-suggested from name as the user types, but editable
// — operators may want a shorter or different slug. Validation
// matches what the API enforces (lowercase kebab-case).

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Plus } from 'lucide-react'
import { Button, Field, Modal } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import { FULL } from '@/components/admin/parts'
import { changeProblem } from '@/components/money/answers'
import { toSlug } from '@/lib/slug'

export default function AddOrganizationButton() {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  // True until the user manually edits slug — then we stop tracking
  // name changes so we don't clobber their custom slug.
  const [slugAuto, setSlugAuto] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  function reset() {
    setName(''); setSlug(''); setSlugAuto(true); setError(null); setBusy(false)
  }
  function close() {
    if (busy) return
    setOpen(false)
    reset()
  }

  function onNameChange(v) {
    setName(v)
    if (slugAuto) setSlug(toSlug(v))
  }
  function onSlugChange(v) {
    setSlug(v)
    setSlugAuto(false)
  }

  async function handleCreate(e) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const r = await fetch('/api/admin/organizations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), slug: slug.trim() || undefined }),
      })
      const body = await r.json()
      if (!r.ok || body.success === false) {
        throw new Error(body.error || `Create failed (${r.status})`)
      }
      // Close + refresh the server-rendered matrix so the new org shows up.
      setOpen(false)
      reset()
      router.refresh()
    } catch (err) {
      setError(changeProblem(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Button type="button" variant="secondary" icon={Plus} onClick={() => setOpen(true)}>Add organisation</Button>
      <Modal
        open={open}
        onClose={close}
        title="Add an organisation"
        size="sm"
        dismissable={!busy}
        dismissOnBackdrop={false}
        footer={(
          <>
            <Button type="button" variant="secondary" onClick={close} disabled={busy}>Cancel</Button>
            <Button type="submit" form="add-organisation" loading={busy} disabled={!name.trim() || !slug.trim()}>Create organisation</Button>
          </>
        )}
      >
        <form id="add-organisation" onSubmit={handleCreate} className="space-y-4">
          <p className="text-sm text-un1t-subtle">
            Add its first location next, in Settings, Locations. People are then given a role at a location.
          </p>
          {error && <NoteStrip>{error}</NoteStrip>}
          <Field id="add-org-name" label="Name">
            {(p) => <input {...p} type="text" required value={name} onChange={(e) => onNameChange(e.target.value)} disabled={busy} placeholder="Organisation name" className={FULL} />}
          </Field>
          <Field id="add-org-slug" label="Short name" hint={`Small letters, numbers and hyphens.${slugAuto ? ' Made from the name until you change it.' : ''}`}>
            {(p) => <input {...p} type="text" value={slug} onChange={(e) => onSlugChange(e.target.value.toLowerCase())} disabled={busy} placeholder="un1t-group" pattern="^[a-z0-9]+(-[a-z0-9]+)*$" className={FULL} />}
          </Field>
        </form>
      </Modal>
    </>
  )
}

'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Projector, Play, Copy, Check } from 'lucide-react'
import { Button, EmptyState, Field, Loading, Modal, PageHeader } from '@/components/ui'
import { INPUT } from '@/components/field-classes'
import NoteStrip from '@/components/NoteStrip'
import { LIST, ROW } from '@/components/requests/row-styles'

export default function PresentationsClient({ locationId, appUrl }) {
  const [decks, setDecks] = useState([])
  const [loading, setLoading] = useState(true)
  const [creating, setCreating] = useState(false)
  const [title, setTitle] = useState('')
  const [error, setError] = useState(null)
  const [loadError, setLoadError] = useState(null)
  const [saving, setSaving] = useState(false)
  const [copied, setCopied] = useState(null)

  async function load() {
    setLoadError(null)
    try {
      const r = await fetch(`/api/presentations?location_id=${locationId}`, { cache: 'no-store' })
      const j = await r.json()
      if (j.success) setDecks(j.presentations || [])
      else setLoadError(j.error || `Failed (${r.status})`)
    } catch (e) {
      setLoadError(e.message || 'Network error')
    } finally { setLoading(false) }
  }
  useEffect(() => {
    if (locationId) load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locationId])

  async function create(e) {
    e.preventDefault()
    if (!title.trim()) return
    setError(null)
    setSaving(true)
    try {
      const r = await fetch('/api/presentations', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ location_id: locationId, title: title.trim() }),
      })
      const j = await r.json()
      if (!j.success) { setError(j.error || 'Could not create'); return }
      setTitle(''); setCreating(false); load()
    } catch (err) {
      setError(err.message || 'Network error')
    } finally { setSaving(false) }
  }
  function closeCreate() { setCreating(false); setTitle(''); setError(null) }
  function viewerUrl(token) { return `${appUrl || ''}/present/${token}` }
  async function copy(token) {
    try { await navigator.clipboard.writeText(viewerUrl(token)); setCopied(token); setTimeout(() => setCopied(null), 1500) } catch { /* ignore */ }
  }

  return (
    <div className="max-w-6xl px-4 py-5 md:px-8">
      <PageHeader
        title="Presentations"
        context="Run a slide deck across multiple screens from your laptop."
        action={<Button className="max-md:h-11" onClick={() => setCreating(true)}>New presentation</Button>}
      />

      {loading ? (
        <Loading label="Loading the presentations" />
      ) : loadError ? (
        <NoteStrip>
          <p>We couldn&rsquo;t load the presentations. {loadError}</p>
          <Button variant="secondary" size="sm" className="mt-2 max-md:h-11" onClick={load}>Try again</Button>
        </NoteStrip>
      ) : decks.length === 0 ? (
        <EmptyState icon={<Projector className="h-6 w-6" />} title="No decks yet" description="Create one, then upload your exported slide images." />
      ) : (
        <ul className={LIST}>
          {decks.map((d) => (
            <li key={d.id} className={`${ROW} md:items-center`}>
              <div className="min-w-0 flex-[1_1_260px]">
                <p className="break-words text-base font-semibold text-un1t-text">{d.title}</p>
                <p className="text-sm text-un1t-subtle">{d.slide_count} slide{d.slide_count === 1 ? '' : 's'}</p>
              </div>
              <div className="flex shrink-0 flex-wrap gap-2 max-md:w-full max-md:[&>*]:h-11 max-md:[&>*]:flex-auto">
                <Button
                  variant="ghost"
                  onClick={() => copy(d.view_token)}
                  title="Copy viewer link"
                  icon={copied === d.view_token ? Check : Copy}
                >
                  {copied === d.view_token ? 'Copied' : 'Viewer link'}
                </Button>
                <Button as={Link} variant="secondary" href={`/presentations/${d.id}`}>Edit</Button>
                <Button as={Link} variant="secondary" href={`/presentations/${d.id}/present`} icon={Play}>Present</Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <Modal
        open={creating}
        onClose={closeCreate}
        title="New presentation"
        size="sm"
        footer={
          <>
            <Button variant="secondary" className="max-md:h-11" onClick={closeCreate}>Cancel</Button>
            <Button type="submit" form="new-deck" className="max-md:h-11" loading={saving}>Create</Button>
          </>
        }
      >
        <form id="new-deck" onSubmit={create} className="space-y-4">
          <Field id="deck-title" label="Title">
            {(props) => (
              <input {...props} autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Workshop title" className={`${INPUT} w-full`} />
            )}
          </Field>
          {error && <NoteStrip>{error}</NoteStrip>}
        </form>
      </Modal>
    </div>
  )
}

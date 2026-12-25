'use client'
// PRESENT — author a deck: upload slide images, reorder, delete, copy viewer link.
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Upload, Trash2, ArrowUp, ArrowDown, Copy, Check, Play, Images } from 'lucide-react'
import { Button, EmptyState, Loading, PageHeader } from '@/components/ui'
import { TEXT_LINK } from '@/components/field-classes'
import NoteStrip from '@/components/NoteStrip'
import { useAsk } from '@/components/use-ask'

export default function PresentationEditor({ id, title, viewToken, appUrl }) {
  const [slides, setSlides] = useState([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [loadError, setLoadError] = useState(null)
  const [uploading, setUploading] = useState(false)
  const [ask, askDialog] = useAsk()
  const [copied, setCopied] = useState(false)
  const fileRef = useRef(null)

  async function load() {
    setLoadError(null)
    try {
      const r = await fetch(`/api/presentations/${id}`, { cache: 'no-store' })
      const j = await r.json()
      if (j.success) setSlides(j.presentation.slides || [])
      else setLoadError(j.error || `Failed (${r.status})`)
    } catch (e) {
      setLoadError(e.message || 'Network error')
    } finally { setLoading(false) }
  }
  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  async function onFiles(e) {
    const files = Array.from(e.target.files || [])
    if (!files.length) return
    setBusy(true); setUploading(true); setError(null)
    const fd = new FormData()
    for (const f of files) fd.append('files', f)
    try {
      const r = await fetch(`/api/presentations/${id}/slides`, { method: 'POST', body: fd })
      const j = await r.json()
      if (!j.success) { setError(j.error || 'Upload failed'); return }
      load()
    } catch (err) {
      setError(err.message || 'Upload failed')
    } finally {
      setBusy(false); setUploading(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  // Send one change. When it fails, say so and show the slides as they are saved.
  async function change(path, init, failed) {
    setBusy(true); setError(null)
    try {
      const r = await fetch(`/api/presentations/${id}/slides/${path}`, init)
      const j = await r.json()
      if (j.success === false || r.ok === false) { setError(`${failed} ${j.error || ''}`.trim()); return false }
      return true
    } catch (err) {
      setError(`${failed} ${err.message || ''}`.trim())
      return false
    } finally { setBusy(false) }
  }

  async function remove(slideId) {
    if (!(await ask({ title: 'Delete this slide?', confirmLabel: 'Delete it', danger: true }))) return
    await change(slideId, { method: 'DELETE' }, 'We couldn’t delete that slide.')
    load()
  }

  async function move(i, dir) {
    const j = i + dir
    if (j < 0 || j >= slides.length) return
    const order = slides.map((s) => s.id)
    ;[order[i], order[j]] = [order[j], order[i]]
    setSlides((prev) => { const c = [...prev]; [c[i], c[j]] = [c[j], c[i]]; return c }) // optimistic
    const saved = await change('reorder', {
      method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ order }),
    }, 'We couldn’t save the new order.')
    if (!saved) load()
  }

  const viewerUrl = `${appUrl || ''}/present/${viewToken}`
  async function copy() { try { await navigator.clipboard.writeText(viewerUrl); setCopied(true); setTimeout(() => setCopied(false), 1500) } catch { /* ignore */ } }

  const icon = 'h-4 w-4'
  return (
    <div className="max-w-4xl px-4 py-5 md:px-8">
      <Link href="/presentations" className={`mb-2 inline-flex items-center text-sm max-md:min-h-[44px] ${TEXT_LINK}`}>All presentations</Link>
      <PageHeader
        title={title}
        action={<Button as={Link} className="max-md:h-11" href={`/presentations/${id}/present`} icon={Play}>Present</Button>}
      />

      <div className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-2 border-y border-un1t-border py-3">
        <div className="min-w-0 flex-[1_1_240px]">
          <p className="text-sm font-medium text-un1t-text">Viewer link (open this on each screen)</p>
          <p className="break-all text-sm text-un1t-subtle">{viewerUrl}</p>
        </div>
        <Button variant="secondary" className="max-md:h-11" onClick={copy} icon={copied ? Check : Copy}>
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-un1t-text green:text-lg green:font-bold">Slides</h2>
        <input ref={fileRef} type="file" accept="image/*" multiple onChange={onFiles} className="hidden" />
        <Button variant="secondary" className="max-md:h-11" disabled={busy} loading={uploading} onClick={() => fileRef.current?.click()} icon={Upload}>
          {uploading ? 'Uploading' : 'Upload slides'}
        </Button>
      </div>
      <p className="mb-4 max-w-prose text-sm text-un1t-subtle">In PowerPoint: Export → JPEG/PNG → “All Slides”, then select them all here. They sort by filename (Slide1, Slide2, …).</p>
      {error && <NoteStrip className="mb-4">{error}</NoteStrip>}
      {loadError && !loading && (
        <NoteStrip className="mb-4">
          <p>We couldn&rsquo;t load the slides. {loadError}</p>
          <Button variant="secondary" size="sm" className="mt-2 max-md:h-11" onClick={load}>Try again</Button>
        </NoteStrip>
      )}

      {loading ? <Loading label="Loading the slides" /> : slides.length > 0 ? (
        <ul className="divide-y divide-un1t-border border-y border-un1t-border">
          {slides.map((s, i) => (
            <li key={s.id} className="flex items-center gap-3 py-2.5">
              <span className="w-6 text-center text-sm tabular-nums text-un1t-subtle">{i + 1}</span>
              <img src={s.url} alt={`Slide ${i + 1}`} className="h-16 w-28 rounded-lg bg-black object-contain" />
              <div className="ml-auto flex items-center gap-1 max-md:[&>button]:h-11 max-md:[&>button]:w-11">
                <Button variant="ghost" size="icon" disabled={busy || i === 0} onClick={() => move(i, -1)} aria-label={`Move slide ${i + 1} up`}><ArrowUp className={icon} aria-hidden="true" /></Button>
                <Button variant="ghost" size="icon" disabled={busy || i === slides.length - 1} onClick={() => move(i, 1)} aria-label={`Move slide ${i + 1} down`}><ArrowDown className={icon} aria-hidden="true" /></Button>
                <Button variant="ghost" size="icon" disabled={busy} onClick={() => remove(s.id)} aria-label={`Delete slide ${i + 1}`}><Trash2 className={icon} aria-hidden="true" /></Button>
              </div>
            </li>
          ))}
        </ul>
      ) : !loadError && (
        <EmptyState icon={<Images className="h-6 w-6" />} title="No slides yet" description="Upload your exported images above." />
      )}
      {askDialog}
    </div>
  )
}

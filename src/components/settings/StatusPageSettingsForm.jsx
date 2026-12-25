'use client'

// STATUS-PAGE.2 — operator editor for the public status page copy. Self-fetches
// /api/settings/status-page, edits the locations.settings.status_page override
// shape, and saves it back. Every field's placeholder is the shipped default,
// so a blank field means "use the default" — nothing has to be filled in.

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Button, Loading } from '@/components/ui'
import { INPUT as CONTROL, TEXT_LINK } from '@/components/field-classes'
import FormSection from '@/components/FormSection'
import NoteStrip from '@/components/NoteStrip'
import { ExternalLink } from 'lucide-react'
import {
  OVERRIDE_SERVICE_KEYS,
  OVERRIDE_VERDICT_KEYS,
} from '@/lib/status-page'
import ReadFailedNote from './ReadFailedNote'

const VERDICT_TITLE = {
  operational: 'When everything is operational',
  degraded: 'When something is degraded',
  down: 'When a service is down',
}

function emptyForm() {
  const services = {}
  for (const k of OVERRIDE_SERVICE_KEYS) services[k] = { label: '', ok: '', bad: '' }
  const verdict = {}
  for (const k of OVERRIDE_VERDICT_KEYS) verdict[k] = { tag: '', headline: '', subline: '' }
  return { brand: '', services, verdict }
}

// Merge saved (partial) overrides onto the empty shape so every input is controlled.
function hydrate(overrides) {
  const f = emptyForm()
  const o = overrides || {}
  if (typeof o.brand === 'string') f.brand = o.brand
  for (const k of OVERRIDE_SERVICE_KEYS) {
    Object.assign(f.services[k], o.services?.[k] || {})
  }
  for (const k of OVERRIDE_VERDICT_KEYS) {
    Object.assign(f.verdict[k], o.verdict?.[k] || {})
  }
  return f
}

export default function StatusPageSettingsForm() {
  const [form, setForm] = useState(emptyForm())
  const [defaults, setDefaults] = useState(null)
  const [publicPath, setPublicPath] = useState(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState(null)
  const [loadFailed, setLoadFailed] = useState(false)

  // SETTINGSWIPE.1 — a failed read shows nothing that saves (the empty form
  // + Save used to drop the saved copy).
  async function load(isCancelled = () => false) {
    try {
      const res = await fetch('/api/settings/status-page')
      const data = await res.json().catch(() => ({}))
      if (isCancelled()) return
      if (res.ok && data.success) {
        setForm(hydrate(data.overrides))
        setDefaults(data.defaults || null)
        setPublicPath(data.publicPath || null)
        setLoadFailed(false)
      } else {
        setLoadFailed(true)
      }
    } catch {
      if (!isCancelled()) setLoadFailed(true)
    } finally {
      if (!isCancelled()) setLoading(false)
    }
  }

  useEffect(() => {
    let cancelled = false
    load(() => cancelled)
    return () => { cancelled = true }
    // load only sets state; run once on mount.
  }, [])

  function setSvc(key, field, value) {
    setSaved(false)
    setForm((f) => ({ ...f, services: { ...f.services, [key]: { ...f.services[key], [field]: value } } }))
  }
  function setVerdict(key, field, value) {
    setSaved(false)
    setForm((f) => ({ ...f, verdict: { ...f.verdict, [key]: { ...f.verdict[key], [field]: value } } }))
  }

  async function save(next) {
    const payload = next || form
    setSaving(true)
    setError(null)
    try {
      const res = await fetch('/api/settings/status-page', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok && data.success) { setSaved(true); setForm(hydrate(data.overrides)) }
      else setError(data.error || 'Could not save')
    } catch {
      setError('Could not save')
    } finally {
      setSaving(false)
    }
  }

  // The fields go blank with the answer: a reset that fails keeps them.
  function resetToDefaults() {
    save(emptyForm())
  }

  if (loading) return <Loading />
  if (loadFailed) return <ReadFailedNote what="the status page copy" onRetry={() => load()} />

  const d = defaults || {}

  return (
    <div className="space-y-4">
      {publicPath ? (
        <Link
          href={`/welcome/${publicPath}/status`}
          target="_blank"
          className={`${TEXT_LINK} inline-flex min-h-[44px] items-center gap-1.5 text-sm`}
        >
          View the live status page <ExternalLink size={16} aria-hidden="true" />
        </Link>
      ) : (
        <p className="text-sm text-un1t-subtle">This location has no public page path yet, so the status page isn’t reachable publicly.</p>
      )}

      <FormSection title="Brand name">
        <input
          type="text"
          aria-label="Brand name"
          value={form.brand}
          onChange={(e) => { setSaved(false); setForm((f) => ({ ...f, brand: e.target.value })) }}
          placeholder={d.brand || 'Brand shown on the status page'}
          className={INPUT}
        />
      </FormSection>

      <h2 className="pt-4 text-lg font-bold text-un1t-text">Overall status message</h2>
      {OVERRIDE_VERDICT_KEYS.map((k) => (
        <FormSection key={k} title={VERDICT_TITLE[k]}>
          <Labeled label="Badge">
            <input type="text" value={form.verdict[k].tag} placeholder={d.verdict?.[k]?.tag || ''}
              onChange={(e) => setVerdict(k, 'tag', e.target.value)} className={INPUT} />
          </Labeled>
          <Labeled label="Headline">
            <input type="text" value={form.verdict[k].headline} placeholder={d.verdict?.[k]?.headline || ''}
              onChange={(e) => setVerdict(k, 'headline', e.target.value)} className={INPUT} />
          </Labeled>
          <Labeled label="Message">
            <textarea rows={2} value={form.verdict[k].subline} placeholder={d.verdict?.[k]?.subline || ''}
              onChange={(e) => setVerdict(k, 'subline', e.target.value)} className={INPUT} />
          </Labeled>
        </FormSection>
      ))}

      <h2 className="pt-4 text-lg font-bold text-un1t-text">Services</h2>
      {OVERRIDE_SERVICE_KEYS.map((k) => (
        <FormSection key={k} title={d.services?.[k]?.label || k}>
          <Labeled label="Service name">
            <input type="text" value={form.services[k].label} placeholder={d.services?.[k]?.label || ''}
              onChange={(e) => setSvc(k, 'label', e.target.value)} className={INPUT} />
          </Labeled>
          <Labeled label="When operational">
            <input type="text" value={form.services[k].ok} placeholder={d.services?.[k]?.ok || ''}
              onChange={(e) => setSvc(k, 'ok', e.target.value)} className={INPUT} />
          </Labeled>
          <Labeled label="When there’s a problem">
            <input type="text" value={form.services[k].bad} placeholder={d.services?.[k]?.bad || ''}
              onChange={(e) => setSvc(k, 'bad', e.target.value)} className={INPUT} />
          </Labeled>
        </FormSection>
      ))}

      {error ? <NoteStrip>{error}</NoteStrip> : null}

      <div className="flex flex-wrap items-center gap-3 max-md:[&>button]:h-11">
        <Button onClick={() => save()} loading={saving} variant="primary">Save</Button>
        <Button onClick={resetToDefaults} variant="secondary" disabled={saving}>Reset to defaults</Button>
        <span role="status" className="text-sm font-medium text-tone-mint-ink">{saved ? 'Saved' : ''}</span>
      </div>
    </div>
  )
}

const INPUT = `${CONTROL} w-full`

function Labeled({ label, children }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium text-un1t-text green:mb-1.5 green:font-semibold">{label}</span>
      {children}
    </label>
  )
}

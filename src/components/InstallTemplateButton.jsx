'use client'

// InstallTemplateButton — small client-side button used on the
// Automation recipes gallery (/automations/templates).
// Posts to the existing /api/sequences/from-template endpoint and
// redirects into the editor for the freshly-cloned draft. Same
// endpoint the older SequenceTemplatePicker modal uses; this is
// just the per-card affordance on the gallery page.

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowRight } from 'lucide-react'
import { Button } from '@/components/ui'

export default function InstallTemplateButton({ templateId, templateName }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  async function install() {
    setBusy(true)
    setError(null)
    try {
      const r = await fetch('/api/sequences/from-template', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ template_id: templateId }),
      })
      const j = await r.json()
      if (!r.ok || j.success === false) throw new Error(j.error || `Install failed (${r.status})`)
      router.push(`/automations/${j.data.sequence_id}`)
    } catch (e) {
      setError(e.message || 'Install failed')
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col items-start gap-1 md:items-end">
      <Button variant="secondary" size="sm" icon={ArrowRight} onClick={install} loading={busy} aria-label={`Install ${templateName}`} className="max-md:h-11">
        {busy ? 'Installing…' : 'Install'}
      </Button>
      {error && <p role="alert" className="text-sm text-tone-rose-ink">{error}</p>}
    </div>
  )
}

'use client'

// SequenceTemplatePicker — modal that lists every sequence
// recipe. COMMS-IA.4: the operator-facing word is RECIPE (content
// templates keep the plain word); the component name, the API and
// SEQUENCE_TEMPLATES are deliberately unchanged.
// recipe in src/lib/sequence-templates.js + clones the picked one
// into a fresh draft sequence (Tier 3B).
//
// Lives next to the "New automation" button on
// /automations. Opens a modal, fetches the template
// list lazily, and on click POSTs to /api/sequences/from-template
// then redirects the operator into the editor for the new draft.

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { LayoutTemplate, Loader2 } from 'lucide-react'
import { Button, Loading, Modal } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'

export default function SequenceTemplatePicker() {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [templates, setTemplates] = useState(null)
  const [loadError, setLoadError] = useState(null)
  const [busyId, setBusyId] = useState(null)
  const [createError, setCreateError] = useState(null)

  async function openPicker() {
    setOpen(true)
    if (templates !== null) return
    setLoadError(null)
    try {
      const r = await fetch('/api/sequences/from-template', { cache: 'no-store' })
      const j = await r.json()
      if (!j?.success) {
        setLoadError(j?.error || 'Could not load recipes')
      } else {
        setTemplates(j.data || [])
      }
    } catch (e) {
      setLoadError(e.message || 'Network error')
    }
  }

  async function pick(id) {
    setBusyId(id)
    setCreateError(null)
    try {
      const r = await fetch('/api/sequences/from-template', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ template_id: id }),
      })
      const j = await r.json()
      if (!r.ok || j.success === false) {
        setCreateError(j.error || `Create failed (${r.status})`)
        setBusyId(null)
        return
      }
      router.push(`/automations/${j.data.sequence_id}`)
    } catch (e) {
      setCreateError(e.message || 'Network error')
      setBusyId(null)
    }
  }

  // Group by category for nicer scanning.
  const grouped = templates
    ? templates.reduce((acc, t) => {
        const k = t.category || 'Other'
        if (!acc[k]) acc[k] = []
        acc[k].push(t)
        return acc
      }, {})
    : null

  return (
    <>
      <Button variant="secondary" icon={LayoutTemplate} onClick={openPicker} className="max-md:h-11">Use a recipe</Button>

      <Modal open={open} onClose={() => setOpen(false)} title="Pick a recipe" size="xl">
        <div className="space-y-5">
          <p className="text-sm text-un1t-subtle">Copied into a fresh draft you can rename, edit and turn on.</p>
          {createError && <NoteStrip>{createError}</NoteStrip>}
          {loadError && <NoteStrip>{loadError}</NoteStrip>}
          {!templates && !loadError && <Loading />}
          {templates && templates.length === 0 && <p className="text-sm text-un1t-subtle">No recipes to pick from.</p>}

          {grouped && Object.keys(grouped).map((category) => (
            <section key={category}>
              <h3 className="mb-1 text-base font-semibold text-un1t-text">{category}</h3>
              <ul className="divide-y divide-un1t-border border-y border-un1t-border">
                {grouped[category].map((t) => (
                  <li key={t.id}>
                    <button
                      type="button"
                      onClick={() => pick(t.id)}
                      disabled={busyId !== null}
                      className="w-full space-y-1 py-3 text-left hover:bg-un1t-control disabled:opacity-50 md:px-2"
                    >
                      <span className="flex items-center gap-2 text-sm font-semibold text-un1t-text">
                        {t.name}
                        {busyId === t.id && <Loader2 size={14} className="animate-spin" aria-label="Installing" />}
                      </span>
                      <span className="block text-sm text-un1t-subtle">{t.description}</span>
                      <span className="block text-sm text-un1t-subtle">
                        Starts on: {t.trigger_type.replaceAll('_', ' ')} · {t.step_count} step{t.step_count === 1 ? '' : 's'}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </Modal>
    </>
  )
}

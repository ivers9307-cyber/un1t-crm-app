'use client'

// RADAR-OUTREACH.1 — one-click WhatsApp utility-template outreach.
//
// A small button that drops down the active location's approved
// WhatsApp UTILITY templates; picking one calls onSelect(templateName).
// The parent radar's runAction owns the POST + flash + reload, so this
// component is purely the picker UI.
//
// The template list is fetched once and memoised module-side, so
// dropping this button onto every radar row costs a single request.

import { useState, useRef, useEffect, useCallback, createContext, useContext } from 'react'
import { X } from 'lucide-react'
import { Button, Loading } from '@/components/ui'

// UN1TRADAR.3 — whether the studio has a WhatsApp number switched on (the
// radar GETs' `outreachAvailable`). A radar page provides it once; a row's
// button reads it unless given the prop.
export const RadarOutreachAvailable = createContext(true)
export const NO_NUMBER_NOTE = 'No WhatsApp number at this studio yet'

let templatesCache = null
let templatesInflight = null

async function fetchTemplatesOnce() {
  if (templatesCache) return templatesCache
  if (!templatesInflight) {
    templatesInflight = fetch('/api/radar-outreach/templates', { cache: 'no-store' })
      .then((r) => r.json())
      .then((j) => {
        if (!j?.success) throw new Error(j?.error || 'Failed to load templates')
        templatesCache = Array.isArray(j.data?.templates) ? j.data.templates : []
        return templatesCache
      })
      .finally(() => { templatesInflight = null })
  }
  return templatesInflight
}

export default function RadarOutreachButton({ outreachAvailable, ...props }) {
  const fromPage = useContext(RadarOutreachAvailable)
  if ((outreachAvailable ?? fromPage) === false) {
    return <span className="order-last px-3 py-1 text-sm text-un1t-subtle">{NO_NUMBER_NOTE}</span>
  }
  return <OutreachPicker {...props} />
}

function OutreachPicker({ contactName, disabled, busy, onSelect }) {
  const [open, setOpen] = useState(false)
  const [templates, setTemplates] = useState(templatesCache)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const ref = useRef(null)

  // Lazy-load the template list the first time the picker is opened.
  useEffect(() => {
    if (!open || templates !== null) return
    setLoading(true)
    setError(null)
    fetchTemplatesOnce()
      .then((list) => setTemplates(list))
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false))
  }, [open, templates])

  // Close on outside click / Escape.
  useEffect(() => {
    if (!open) return
    function onDoc(e) { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
    function onKey(e) { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const pick = useCallback((name) => {
    setOpen(false)
    onSelect(name)
  }, [onSelect])

  const sendable = (templates || []).filter((t) => t.sendable)

  return (
    <div className="relative inline-block" ref={ref}>
      <Button type="button" size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen((v) => !v)} disabled={disabled} className="max-md:min-h-[44px]">
        WhatsApp
      </Button>

      {open && (
        <div className="absolute left-0 z-20 mt-1 w-72 rounded-xl border border-un1t-border bg-un1t-bg p-2 shadow-xl max-md:fixed max-md:inset-x-4 max-md:bottom-24 max-md:w-auto">
          <div className="flex items-center justify-between gap-2 pl-2">
            <p className="text-sm font-semibold text-un1t-text">
              Send a WhatsApp to {contactName || 'this contact'}
            </p>
            <Button type="button" size="icon" variant="ghost" icon={X} onClick={() => setOpen(false)} aria-label="Close" className="shrink-0 max-md:h-11 max-md:w-11" />
          </div>

          {loading && <Loading label="Loading templates…" size="sm" />}
          {error && <p role="alert" className="px-2 py-3 text-sm text-un1t-danger">{error}</p>}

          {!loading && !error && sendable.length === 0 && (
            <p className="px-2 py-3 text-sm text-un1t-subtle">
              No approved utility templates yet. Create one under WhatsApp &rarr; Templates
              (category: Utility) and sync.
            </p>
          )}

          {!loading && !error && sendable.length > 0 && (
            <ul className="max-h-64 divide-y divide-un1t-border overflow-y-auto">
              {sendable.map((t) => (
                <li key={t.name}>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => pick(t.name)}
                    className="min-h-[44px] w-full rounded-md px-2 py-2 text-left text-sm hover:bg-un1t-control disabled:opacity-50"
                  >
                    <span className="block font-semibold text-un1t-text">{t.name}</span>
                    {t.bodyText && <span className="mt-0.5 block text-un1t-subtle">{t.bodyText}</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}

          <p className="mt-1 border-t border-un1t-border px-2 pt-2 text-xs text-un1t-subtle">
            Utility message: a one-off, not marketing.
          </p>
        </div>
      )}
    </div>
  )
}

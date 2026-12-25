'use client'
// Looks the buyer up in the studio's Xero as you type (two letters or more,
// 300ms after the last one). Picking someone fills the four buyer fields in one
// save. Typing the details by hand still works.
import { useEffect, useId, useState } from 'react'
import { Search } from 'lucide-react'
import { Button } from '@/components/ui'
import { INPUT } from '@/components/field-classes'
import { readProblem } from '@/components/money/answers'
import { HINT, ON_CARD } from './parts'

export function useXeroSearch({ carId, onPick }) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const id = useId()
  const q = query.trim()

  useEffect(() => {
    if (!open) return
    if (q.length < 2) { setResults([]); setError(null); return }
    let stale = false
    const timer = setTimeout(async () => {
      setLoading(true); setError(null)
      try {
        const res = await fetch(`/api/cars/${carId}/xero-contact-search?q=${encodeURIComponent(q)}`)
        const j = await res.json()
        if (stale) return
        if (j.success) setResults(j.contacts || [])
        else setError(j.error || 'The search failed.')
      } catch (e) {
        if (!stale) setError(readProblem(e, 'the Xero contacts'))
      } finally {
        if (!stale) setLoading(false)
      }
    }, 300)
    return () => { stale = true; clearTimeout(timer); setLoading(false) }
  }, [q, open, carId])

  function pick(c) {
    onPick({ buyer_name: c.name || null, buyer_email: c.email || null, buyer_phone: c.phone || null, buyer_address: c.address || null })
    setOpen(false); setQuery(''); setResults([])
  }

  const button = (
    <Button variant="secondary" size="sm" icon={Search} className={ON_CARD} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
      Look up in Xero
    </Button>
  )
  const panel = open && (
    <div className="rounded-lg border border-un1t-border bg-un1t-bg p-3">
      <label htmlFor={id} className="mb-1 block text-sm text-un1t-subtle">Name or email in Xero</label>
      <input id={id} autoFocus type="search" value={query} onChange={(e) => setQuery(e.target.value)} className={`${INPUT} w-full`} />
      <div role="status" className={`mt-2 ${HINT}`}>
        {loading ? 'Searching Xero…'
          : error ? <span className="text-un1t-danger">{error}</span>
            : q.length < 2 ? 'Type at least two letters.'
              : results.length === 0 ? 'Nobody found. Type the buyer’s details below and they are added to Xero when you issue the invoice.' : null}
      </div>
      {results.length > 0 && (
        <ul className="mt-1 max-h-72 divide-y divide-un1t-border overflow-y-auto">
          {results.map((c) => (
            <li key={c.id}>
              <button type="button" onClick={() => pick(c)} className="block min-h-[44px] w-full rounded-lg px-2 py-2 text-left text-sm hover:bg-un1t-surface">
                <span className="block font-medium text-un1t-text">{c.name}</span>
                <span className="block break-words text-un1t-subtle">{[c.email || 'No email', c.phone, c.address].filter(Boolean).join(', ')}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
  return { button, panel }
}

'use client'
// STAFFARCH.1 — "Studio" above the team list and the archive. One studio is no choice.
import { INPUT } from '../field-classes'

export default function StudioFilter({ studios, value, onChange }) {
  if (studios.length < 2) return null
  return (
    <select aria-label="Studio" value={value} onChange={(e) => onChange(e.target.value)} className={`max-md:w-full ${INPUT}`}>
      <option value="">All studios</option>
      {studios.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
    </select>
  )
}

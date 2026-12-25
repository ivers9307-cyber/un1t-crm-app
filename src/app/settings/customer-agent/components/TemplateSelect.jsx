'use client'
// A pick from this studio's approved WhatsApp templates. A stored template
// that is not in the list (renamed, paused, or the list did not load) is
// shown by name: it is still what is saved, so it never reads as "none".
import { FULL } from './look'

export default function TemplateSelect({ value, onChange, templates, noneLabel, ...rest }) {
  const listed = !value || templates.some((t) => t.name === value)
  return (
    <select {...rest} className={FULL} value={value || ''} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">{noneLabel}</option>
      {!listed && <option value={value}>{value} (saved, but not in the approved list here)</option>}
      {templates.map((t) => (
        <option key={`${t.name}:${t.language}`} value={t.name}>{t.name} ({t.language})</option>
      ))}
    </select>
  )
}

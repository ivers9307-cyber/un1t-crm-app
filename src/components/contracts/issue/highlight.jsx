// Splits the text into runs and marks any literal {{...}}, so the issuer sees
// where an unfilled value would appear in the final document.
export function highlightPlaceholders(text) {
  if (!text) return text
  const re = /\{\{\s*[a-zA-Z0-9_]+\s*\}\}/g
  const parts = []
  let last = 0
  let m
  let i = 0
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) parts.push(text.slice(last, m.index))
    parts.push(<mark key={`m${i++}`} className="rounded bg-tone-apricot px-0.5 text-tone-apricot-ink">{m[0]}</mark>)
    last = m.index + m[0].length
  }
  if (last < text.length) parts.push(text.slice(last))
  return parts
}
